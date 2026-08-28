/**
 * PAY-09.1 — sessão guest única. UM cookie httpOnly (`casaroxa_guest`) referencia
 * N capabilities server-side, evitando crescimento indefinido de cookies quando o
 * cliente tem vários pedidos. Token opaco (256 bits), hash-only. Sem `next/headers`
 * aqui (lê o cookie direto da Request) — o SET do cookie é feito no NextResponse de
 * cada route via `guestSessionCookieOptions()`.
 */
import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import {
  issueCapability,
  type CapabilityResourceType,
  type CapabilityScope,
} from "@/server/services/capability.service";

export const GUEST_SESSION_COOKIE = "casaroxa_guest";
const SESSION_TTL_DAYS = Math.max(1, Number(process.env.GUEST_CAPABILITY_TTL_DAYS ?? 60));

/**
 * Opções do cookie de sessão guest (aplicadas no NextResponse.cookies de cada
 * route). HttpOnly + Secure (prod) + SameSite=Lax + Path=/ (sem Domain amplo) +
 * Max-Age alinhado ao TTL da capability/sessão.
 */
export function guestSessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_TTL_DAYS * 86_400,
  };
}

const hash = (t: string) => crypto.createHash("sha256").update(t, "utf8").digest("hex");

export function readGuestSessionToken(req: Request): string | null {
  const cookie = req.headers.get("cookie") ?? "";
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${GUEST_SESSION_COOKIE}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}

/** Resolve a sessão guest válida do cookie (não revogada, não expirada). */
export async function resolveGuestSessionId(req: Request): Promise<string | null> {
  const token = readGuestSessionToken(req);
  if (!token) return null;
  const s = await prisma.guestSession.findUnique({
    where: { tokenHash: hash(token) },
    select: { id: true, revokedAt: true, expiresAt: true },
  });
  if (!s || s.revokedAt || s.expiresAt.getTime() < Date.now()) return null;
  return s.id;
}

async function createGuestSession(): Promise<{ id: string; token: string }> {
  const token = crypto.randomBytes(32).toString("base64url");
  const s = await prisma.guestSession.create({
    data: { tokenHash: hash(token), expiresAt: new Date(Date.now() + SESSION_TTL_DAYS * 86_400_000) },
    select: { id: true },
  });
  return { id: s.id, token };
}

/** Garante uma sessão guest para a Request; retorna o token novo se criou (o route
 *  seta o cookie), ou null se reaproveitou a sessão existente do cookie. */
async function ensureSession(req: Request): Promise<{ sessionId: string; newToken: string | null }> {
  const existing = await resolveGuestSessionId(req);
  if (existing) return { sessionId: existing, newToken: null };
  const s = await createGuestSession();
  return { sessionId: s.id, newToken: s.token };
}

/** Emite uma capability nova para o recurso, vinculada à sessão guest da Request. */
export async function establishAccess(
  req: Request,
  resourceType: CapabilityResourceType,
  resourceId: string,
  scope: CapabilityScope = "full",
): Promise<{ sessionToken: string | null }> {
  const { sessionId, newToken } = await ensureSession(req);
  await issueCapability(prisma, resourceType, resourceId, { scope, guestSessionId: sessionId });
  return { sessionToken: newToken };
}

/** Vincula uma capability JÁ criada (ex.: emitida atomicamente no checkout) à
 *  sessão guest da Request. Retorna o token novo se criou a sessão. */
export async function attachCapabilityToSession(req: Request, capabilityId: string): Promise<{ sessionToken: string | null }> {
  const { sessionId, newToken } = await ensureSession(req);
  await prisma.guestCapability.update({ where: { id: capabilityId }, data: { guestSessionId: sessionId } });
  return { sessionToken: newToken };
}
