/**
 * GET /api/public/capability/bootstrap?t=<bootstrapToken>
 *
 * PAY-09.1 — troca do BOOTSTRAP TOKEN (curto TTL, USO ÚNICO) por uma capability
 * real em cookie de sessão guest. O bootstrap token é o ÚNICO que pode viajar em
 * link; ele NÃO é a capability permanente. Fluxo:
 *   link(?t) → consome atômico (uso único) → emite/binda capability na sessão →
 *   Set-Cookie httpOnly → redirect 303 para URL LIMPA (sem ?t).
 */
import { NextResponse } from "next/server";
import { consumeBootstrapToken, type CapabilityResourceType } from "@/server/services/capability.service";
import { establishAccess, GUEST_SESSION_COOKIE, guestSessionCookieOptions } from "@/server/services/guest-session.service";

const CLEAN_PATH: Record<CapabilityResourceType, (id: string) => string> = {
  SALE: (id) => `/pedido/${id}`,
  ORDER_REQUEST: (id) => `/encomenda/${id}`,
};

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("t");
  const fail = () => {
    const r = NextResponse.redirect(new URL("/", url), 303);
    r.headers.set("Referrer-Policy", "no-referrer");
    return r;
  };

  // Consumo ATÔMICO uso-único: replay/expirado/inválido → null → não revela recurso.
  const claimed = await consumeBootstrapToken(token);
  if (!claimed) return fail();

  const { sessionToken } = await establishAccess(req, claimed.resourceType, claimed.resourceId, claimed.scope);

  const res = NextResponse.redirect(new URL(CLEAN_PATH[claimed.resourceType](claimed.resourceId), url), 303);
  res.headers.set("Referrer-Policy", "no-referrer");
  if (sessionToken) res.cookies.set(GUEST_SESSION_COOKIE, sessionToken, guestSessionCookieOptions());
  return res;
}
