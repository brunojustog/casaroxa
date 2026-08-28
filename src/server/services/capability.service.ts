/**
 * PAY-09 / PAY-09.1 — capability de acesso guest a um recurso (Sale/OrderRequest).
 *
 * REGRA CENTRAL: `resourceId` NUNCA constitui autorização. O guest só acessa/age
 * mediante capability válida. Tokens:
 *   - opacos, CSPRNG, >= 256 bits (randomBytes(32));
 *   - NÃO derivados do resourceId nem de PII;
 *   - persistidos SOMENTE como hash SHA-256 (nunca em claro, nunca logados);
 *   - vinculados ao recurso; com expiração / revogação / escopo.
 *
 * Dois tipos:
 *   - CAPABILITY: longa duração; NUNCA vai em link. Transporte via cookie de
 *     sessão guest (server-side) ou Authorization: Bearer (API).
 *   - BOOTSTRAP TOKEN: curta duração + USO ÚNICO; é o único que pode viajar em
 *     link, e só serve para ser trocado por uma capability em cookie.
 */
import crypto from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export type CapabilityResourceType = "SALE" | "ORDER_REQUEST";
export type CapabilityScope = "full" | "read" | "payment" | "reorder";
export type CapabilityAction = "read" | "payment" | "reorder";
type Db = Prisma.TransactionClient | typeof prisma;

const TOKEN_BYTES = 32; // 256 bits
const DEFAULT_TTL_DAYS = Math.max(1, Number(process.env.GUEST_CAPABILITY_TTL_DAYS ?? 60));
const BOOTSTRAP_TTL_MIN = Math.max(1, Number(process.env.GUEST_BOOTSTRAP_TTL_MINUTES ?? 20));

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}
const newToken = () => crypto.randomBytes(TOKEN_BYTES).toString("base64url");

/** Um escopo cobre a ação pedida? `full` cobre tudo; `read` é implícito em todos. */
export function scopeCovers(scope: string, action: CapabilityAction): boolean {
  if (scope === "full") return true;
  if (action === "read") return scope === "read" || scope === "payment" || scope === "reorder";
  return scope === action; // payment→payment, reorder→reorder
}

// ---------- Capabilities (longa duração) ----------
export async function issueCapability(
  db: Db,
  resourceType: CapabilityResourceType,
  resourceId: string,
  opts?: { ttlDays?: number | null; scope?: CapabilityScope; guestSessionId?: string | null },
): Promise<{ id: string; token: string; expiresAt: Date | null }> {
  const token = newToken();
  const ttlDays = opts?.ttlDays === null ? null : opts?.ttlDays ?? DEFAULT_TTL_DAYS;
  const expiresAt = ttlDays == null ? null : new Date(Date.now() + ttlDays * 86_400_000);
  const row = await db.guestCapability.create({
    data: {
      resourceType,
      resourceId,
      tokenHash: hashToken(token),
      scope: opts?.scope ?? "full",
      expiresAt,
      guestSessionId: opts?.guestSessionId ?? null,
    },
    select: { id: true },
  });
  return { id: row.id, token, expiresAt };
}

/** Verifica um token de capability (transporte Bearer) contra recurso + ação. */
export async function verifyCapability(
  resourceType: CapabilityResourceType,
  resourceId: string,
  token: string | null | undefined,
  action: CapabilityAction = "read",
): Promise<boolean> {
  if (!token) return false;
  const cap = await prisma.guestCapability.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, resourceType: true, resourceId: true, revokedAt: true, expiresAt: true, scope: true },
  });
  if (!isCapUsable(cap, resourceType, resourceId, action)) return false;
  void prisma.guestCapability.update({ where: { id: cap!.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
  return true;
}

type CapRow = { id: string; resourceType: string; resourceId: string; revokedAt: Date | null; expiresAt: Date | null; scope: string } | null;
function isCapUsable(cap: CapRow, rt: string, rid: string, action: CapabilityAction): cap is NonNullable<CapRow> {
  if (!cap) return false;
  if (cap.resourceType !== rt || cap.resourceId !== rid) return false;
  if (cap.revokedAt) return false;
  if (cap.expiresAt && cap.expiresAt.getTime() < Date.now()) return false;
  return scopeCovers(cap.scope, action);
}

/** Uma sessão guest tem capability válida (recurso+ação)? Transporte cookie. */
export async function sessionHasCapability(
  guestSessionId: string,
  resourceType: CapabilityResourceType,
  resourceId: string,
  action: CapabilityAction,
): Promise<boolean> {
  const caps = await prisma.guestCapability.findMany({
    where: { guestSessionId, resourceType, resourceId, revokedAt: null },
    select: { id: true, resourceType: true, resourceId: true, revokedAt: true, expiresAt: true, scope: true },
  });
  const hit = caps.find((c) => isCapUsable(c, resourceType, resourceId, action));
  if (hit) void prisma.guestCapability.update({ where: { id: hit.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
  return !!hit;
}

export async function revokeCapabilitiesForResource(
  resourceType: CapabilityResourceType,
  resourceId: string,
): Promise<{ revoked: number }> {
  const r = await prisma.guestCapability.updateMany({
    where: { resourceType, resourceId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return { revoked: r.count };
}

// ---------- Bootstrap tokens (curta duração, uso único) ----------
export async function issueBootstrapToken(
  db: Db,
  resourceType: CapabilityResourceType,
  resourceId: string,
  scope: CapabilityScope = "full",
): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken();
  const expiresAt = new Date(Date.now() + BOOTSTRAP_TTL_MIN * 60_000);
  await db.guestBootstrapToken.create({ data: { tokenHash: hashToken(token), resourceType, resourceId, scope, expiresAt } });
  return { token, expiresAt };
}

/**
 * Consome um bootstrap token ATOMICAMENTE (uso único, à prova de corrida): só o
 * primeiro `updateMany consumedAt=null → now` vence. Retorna o recurso/escopo se
 * venceu; null caso contrário (inválido/expirado/já consumido/replay).
 */
export async function consumeBootstrapToken(
  token: string | null | undefined,
): Promise<{ resourceType: CapabilityResourceType; resourceId: string; scope: CapabilityScope } | null> {
  if (!token) return null;
  const row = await prisma.guestBootstrapToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, resourceType: true, resourceId: true, scope: true, expiresAt: true, consumedAt: true },
  });
  if (!row || row.consumedAt || row.expiresAt.getTime() < Date.now()) return null;
  const claim = await prisma.guestBootstrapToken.updateMany({
    where: { id: row.id, consumedAt: null, expiresAt: { gt: new Date() } },
    data: { consumedAt: new Date() },
  });
  if (claim.count !== 1) return null; // perdeu a corrida / replay
  return { resourceType: row.resourceType as CapabilityResourceType, resourceId: row.resourceId, scope: row.scope as CapabilityScope };
}
