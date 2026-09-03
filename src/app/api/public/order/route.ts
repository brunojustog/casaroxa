/**
 * POST /api/public/order
 *
 * Endpoint público (sem auth) que recebe pedidos do checkout do cardápio
 * online e cria uma Sale ABERTA com source SITE no sistema interno.
 * Retorna o ID, número da venda e link WhatsApp pré-montado.
 */
import { NextResponse } from "next/server";
import { publicOrderSchema } from "@/schemas/public-order.schema";
import {
  capiContextFromRequest,
  sendMetaEvent,
} from "@/server/services/meta-capi.service";
import {
  createPublicOrder,
  PublicOrderError,
} from "@/server/services/public-order.service";
import { SubmissionConflictError } from "@/server/services/submission-idempotency";
import { attachCapabilityToSession, GUEST_SESSION_COOKIE, guestSessionCookieOptions } from "@/server/services/guest-session.service";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "JSON inválido." },
      { status: 400 },
    );
  }

  const parsed = publicOrderSchema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.errors[0];
    return NextResponse.json(
      { ok: false, error: first?.message ?? "Dados inválidos." },
      { status: 400 },
    );
  }

  try {
    const result = await createPublicOrder(parsed.data);

    // PAY-09.1: vincula a capability do dono à sessão guest (cookie httpOnly setado
    // na resposta abaixo). Nenhum token em claro no JSON/URL.
    let guestSessionToken: string | null = null;
    if (result.capabilityId) {
      guestSessionToken = (await attachCapabilityToSession(request, result.capabilityId)).sessionToken;
    }

    // CAPI: Purchase servidor→Meta, deduplicado com o Pixel do navegador
    // (página de sucesso dispara o mesmo event_id purchase-<saleId>).
    // Replay (mesma submissionId) NÃO redispara (side-effect não duplica — ponto 21).
    if (!result.replayed) {
      sendMetaEvent({
        eventName: "Purchase",
        eventId: `purchase-${result.saleId}`,
        value: result.total,
        context: capiContextFromRequest(request),
      });
    }

    const res = NextResponse.json({
      ok: true,
      saleId: result.saleId,
      saleNumber: result.saleNumber,
      subtotal: result.subtotal,
      couponCode: result.couponCode,
      couponDiscount: result.couponDiscount,
      total: result.total,
      whatsappLink: result.whatsappLink,
      trackingUrl: result.trackingUrl,
    });
    if (guestSessionToken) res.cookies.set(GUEST_SESSION_COOKIE, guestSessionToken, guestSessionCookieOptions());
    return res;
  } catch (e) {
    if (e instanceof SubmissionConflictError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: 409 });
    }
    if (e instanceof PublicOrderError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: 400 });
    }
    console.error("[api/public/order]", e);
    return NextResponse.json(
      { ok: false, error: "Erro inesperado. Tente novamente em instantes." },
      { status: 500 },
    );
  }
}
