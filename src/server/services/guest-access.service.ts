/**
 * PAY-09 / PAY-09.1 — política CENTRAL de autorização guest. Ponto único de
 * decisão, reutilizado por TODOS os endpoints públicos de venda/pedido/pagamento.
 *
 * Política: `dono autenticado legítimo` OU `capability válida (com escopo)`.
 * Capability chega por (a) cookie de SESSÃO guest (server-side) ou (b)
 * Authorization: Bearer (API). NUNCA há ramo em que guest sem capability autorize.
 * Negação = 404 indistinguível (429 se rate-limited). Tentativas inválidas são
 * rate-limited por IP (nunca por recurso — pra não permitir DoS da vítima).
 */
import { BusinessError } from "@/server/auth-helpers";
import { prisma } from "@/lib/prisma";
import { getAuthedCustomer } from "@/server/services/customer-session.service";
import {
  verifyCapability,
  sessionHasCapability,
  type CapabilityResourceType,
  type CapabilityAction,
} from "@/server/services/capability.service";
import { resolveGuestSessionId } from "@/server/services/guest-session.service";
import { checkRateLimit, ipFromRequest } from "@/server/services/rate-limit.service";

export class GuestAccessDeniedError extends BusinessError {
  rateLimited: boolean;
  constructor(rateLimited = false) {
    super("Recurso não encontrado.");
    this.name = "GuestAccessDeniedError";
    this.rateLimited = rateLimited;
  }
}

/** CSRF: mutação guest cross-site → bloqueada. */
export class GuestCsrfError extends BusinessError {
  constructor() {
    super("Origem não permitida.");
    this.name = "GuestCsrfError";
  }
}

const CAP_VERIFY_LIMIT = Math.max(1, Number(process.env.GUEST_CAP_VERIFY_LIMIT ?? 30));
const CAP_VERIFY_WINDOW = Math.max(1, Number(process.env.GUEST_CAP_VERIFY_WINDOW_SECONDS ?? 60));

/** Bearer capability (transporte de API). */
function bearerToken(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (auth && /^Bearer\s+/i.test(auth)) {
    const t = auth.replace(/^Bearer\s+/i, "").trim();
    if (t) return t;
  }
  return null;
}

async function authorize(
  req: Request,
  resourceType: CapabilityResourceType,
  resourceId: string,
  ownerCustomerId: string | null,
  action: CapabilityAction,
): Promise<void> {
  // (a) dono autenticado legítimo → autoridade total sobre o próprio recurso
  const me = await getAuthedCustomer();
  if (me && ownerCustomerId && me.id === ownerCustomerId) return;

  // (b) Bearer capability válida (API), com escopo suficiente
  const bt = bearerToken(req);
  if (bt && (await verifyCapability(resourceType, resourceId, bt, action))) return;

  // (c) cookie de sessão guest → capability server-side (com escopo)
  const sessionId = await resolveGuestSessionId(req);
  if (sessionId && (await sessionHasCapability(sessionId, resourceType, resourceId, action))) return;

  // (d) negação — rate-limit por IP (não por recurso)
  const rl = await checkRateLimit({ scope: "guest-cap-verify", key: ipFromRequest(req), limit: CAP_VERIFY_LIMIT, windowSeconds: CAP_VERIFY_WINDOW });
  throw new GuestAccessDeniedError(!rl.allowed);
}

/**
 * PAY-09 (Opção A) — SÓ verifica se há uma capability válida (Bearer ou sessão
 * guest) para o recurso/ação. Sem checagem de dono, sem rate-limit. Usado para
 * decidir se oferecemos login de recuperação SEM revelar a existência do recurso.
 */
export async function hasValidCapability(req: Request, resourceType: CapabilityResourceType, resourceId: string, action: CapabilityAction = "read"): Promise<boolean> {
  const bt = bearerToken(req);
  if (bt && (await verifyCapability(resourceType, resourceId, bt, action))) return true;
  const sessionId = await resolveGuestSessionId(req);
  if (sessionId && (await sessionHasCapability(sessionId, resourceType, resourceId, action))) return true;
  return false;
}

export async function requireSaleAccess(req: Request, saleId: string, action: CapabilityAction = "read"): Promise<{ id: string; customerId: string | null }> {
  const sale = await prisma.sale.findUnique({ where: { id: saleId }, select: { id: true, customerId: true } });
  await authorize(req, "SALE", saleId, sale?.customerId ?? null, action);
  if (!sale) throw new GuestAccessDeniedError(false);
  return sale;
}

export async function requireOrderRequestAccess(req: Request, orderRequestId: string, action: CapabilityAction = "read"): Promise<{ id: string; customerId: string | null }> {
  const or = await prisma.orderRequest.findUnique({ where: { id: orderRequestId }, select: { id: true, customerId: true } });
  await authorize(req, "ORDER_REQUEST", orderRequestId, or?.customerId ?? null, action);
  if (!or) throw new GuestAccessDeniedError(false);
  return or;
}

// ---------- CSRF (Origin/Referer) para mutações guest ----------
function allowedHosts(): string[] {
  const env = process.env.GUEST_ALLOWED_ORIGINS;
  if (env) return env.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return ["casaroxa.com.br", "www.casaroxa.com.br", "gestao.casaroxa.com.br", "localhost", "127.0.0.1"];
}
function hostOf(v: string | null): string | null {
  if (!v) return null;
  try {
    return new URL(v).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * CSRF: para mutações guest autorizadas por cookie, valida Origin/Referer da
 * própria Casa Roxa e rejeita cross-site. Requests sem Origin nem Referer (não
 * navegador / API) são permitidas — o Bearer não é enviável cross-site por um
 * site atacante. Lança GuestCsrfError (403) em cross-site.
 */
export function assertSameOrigin(req: Request): void {
  const origin = hostOf(req.headers.get("origin"));
  const referer = hostOf(req.headers.get("referer"));
  const host = origin ?? referer;
  if (host === null) return; // sem cabeçalho de navegador → não é ataque cross-site via cookie
  const allow = allowedHosts();
  if (!allow.includes(host)) throw new GuestCsrfError();
}

export function guestAccessDeniedStatus(e: unknown): number {
  if (e instanceof GuestCsrfError) return 403;
  return e instanceof GuestAccessDeniedError && e.rateLimited ? 429 : 404;
}
