import { NextResponse } from "next/server";
import {
  initiateOnlinePayment,
  NeedCpfError,
  StaleChargeError,
  PaymentUnderReviewError,
  ChargeCreatingError,
  ChargeReconcileError,
  InitiationDisabledError,
} from "@/server/services/payment.service";
import { BusinessError } from "@/server/auth-helpers";
import { getAuthedCustomer } from "@/server/services/customer-session.service";
import { requireSaleAccess, guestAccessDeniedStatus, assertSameOrigin } from "@/server/services/guest-access.service";
import { z } from "zod";

/** Endpoint pra pagamento online de Sale (pedido). Rifa tem endpoint próprio. */
const bodySchema = z.object({
  saleId: z.string().min(1),
  billingType: z.enum(["PIX", "CREDIT_CARD"]),
  cpfCnpj: z.string().optional(),
});

import { isValidCpfOrCnpj } from "@/lib/cpf-cnpj";

function sanitizeCpfCnpj(raw: string | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 11 && digits.length !== 14) return null;
  if (!isValidCpfOrCnpj(digits)) return null;
  return digits;
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.errors[0]?.message ?? "Dados inválidos." },
      { status: 400 },
    );
  }

  let cpfCnpj: string | undefined;
  if (parsed.data.cpfCnpj) {
    const clean = sanitizeCpfCnpj(parsed.data.cpfCnpj);
    if (!clean) {
      return NextResponse.json(
        { ok: false, error: "CPF/CNPJ inválido. Use só os dígitos." },
        { status: 400 },
      );
    }
    cpfCnpj = clean;
  }

  // PAY-09/09.1: CSRF (Origin/Referer) + autorização com escopo PAYMENT, ANTES de
  // criar/recuperar cobrança ou chamar Asaas.
  try {
    assertSameOrigin(req);
    await requireSaleAccess(req, parsed.data.saleId, "payment");
  } catch (e) {
    return NextResponse.json({ ok: false, error: "Pedido não encontrado." }, { status: guestAccessDeniedStatus(e) });
  }

  try {
    // PAY-03: posse — se houver sessão de cliente, o serviço exige que seja o dono.
    const actingCustomer = await getAuthedCustomer();
    const result = await initiateOnlinePayment({
      kind: "sale",
      saleId: parsed.data.saleId,
      billingType: parsed.data.billingType,
      cpfCnpj,
      actingCustomerId: actingCustomer?.id ?? null,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    if (e instanceof NeedCpfError) {
      return NextResponse.json(
        { ok: false, code: "NEED_CPF", error: e.message },
        { status: 400 },
      );
    }
    // PAY-13 (doc 149): estados deriváveis para a UI — cobrança obsoleta (não reutilizável) e pagamento em conferência.
    // PAY-13a (doc 155): claim em voo / ausência não conclusiva (CHARGE_CREATING → cliente repete) e reconciliação
    // pendente (CHARGE_RECONCILE → cliente não paga de novo). Nenhum dos dois gera POST ao provedor.
    if (
      e instanceof StaleChargeError ||
      e instanceof PaymentUnderReviewError ||
      e instanceof ChargeCreatingError ||
      e instanceof ChargeReconcileError ||
      e instanceof InitiationDisabledError
    ) {
      return NextResponse.json(
        { ok: false, code: e.code, error: e.message },
        { status: 409 },
      );
    }
    if (e instanceof BusinessError) {
      return NextResponse.json(
        { ok: false, error: e.message },
        { status: 400 },
      );
    }
    console.error("[payments/initiate]", e);
    return NextResponse.json(
      { ok: false, error: "Erro inesperado. Tente de novo." },
      { status: 500 },
    );
  }
}
