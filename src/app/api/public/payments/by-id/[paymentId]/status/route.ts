import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  requireSaleAccess,
  requireOrderRequestAccess,
  guestAccessDeniedStatus,
  GuestAccessDeniedError,
} from "@/server/services/guest-access.service";
import { isStalePayableCharge, computeBasePayable } from "@/domain/payable";
import { NON_TERMINAL_OPERATION_STATES } from "@/domain/payment-operation";

/**
 * Polling de status — versão polimórfica (paymentId direto).
 *   - Sale: status da Sale (CONCLUIDA = pago)
 *   - Rifa: ao menos uma entry confirmed = pagamento entrou
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ paymentId: string }> },
) {
  const { paymentId } = await ctx.params;

  // PAY-09: resolve o pagamento ao recurso e autoriza pela capability DO RECURSO
  // (sale/order). Rifa não tem tracking guest por aqui → negado.
  try {
    const owner = await prisma.onlinePayment.findUnique({
      where: { id: paymentId },
      select: { saleId: true, orderRequestId: true },
    });
    if (!owner) throw new GuestAccessDeniedError(false);
    if (owner.saleId) await requireSaleAccess(req, owner.saleId);
    else if (owner.orderRequestId) await requireOrderRequestAccess(req, owner.orderRequestId);
    else throw new GuestAccessDeniedError(false);
  } catch (e) {
    return NextResponse.json({ ok: false, error: "Pagamento não encontrado." }, { status: guestAccessDeniedStatus(e) });
  }

  const payment = await prisma.onlinePayment.findUnique({
    where: { id: paymentId },
    include: {
      sale: { select: { status: true, number: true, totalRevenue: true, couponDiscount: true } },
      raffleEntries: { select: { confirmed: true } },
      // PAY-13b1 (doc 172 §36): só a existência de operação não-terminal (booleano). Nunca id/erro/detalhe do provedor.
      operations: { where: { state: { in: [...NON_TERMINAL_OPERATION_STATES] } }, select: { id: true } },
    },
  });
  if (!payment) {
    return NextResponse.json(
      { ok: false, error: "Pagamento não encontrado." },
      { status: 404 },
    );
  }
  const raffleConfirmed =
    payment.raffleEntries.length > 0 &&
    payment.raffleEntries.every((e) => e.confirmed);
  // PAY-13 (doc 149): pagamento recebido mas a Sale segue ABERTA = valor divergente (webhook não concluiu) →
  // "em conferência". Derivado do estado (OnlinePayment recebido ∧ Sale não terminal), sem coluna nova.
  const received = payment.status === "RECEIVED" || payment.status === "CONFIRMED";
  const underReview = received && payment.sale?.status === "ABERTA";
  // PAY-13b1a (doc 168): cobrança obsoleta ainda pagável (PENDING/OVERDUE, value ≠ payable ATUAL) — o poller sinaliza
  // stale para que um QR já em tela seja retirado (o pedido foi editado depois de gerada). O QR/payload NUNCA é
  // devolvido por esta rota; `stale` só instrui o cliente a não pagar por ele.
  const stale = payment.sale
    ? isStalePayableCharge({
        initiationState: payment.initiationState,
        providerStatus: payment.status,
        value: payment.value,
        currentPayable: computeBasePayable({
          totalRevenue: payment.sale.totalRevenue,
          couponDiscount: payment.sale.couponDiscount,
        }),
      })
    : false;
  // PAY-13b1 (doc 172 §11/§37): operação externa não-terminal ⇒ cobrança em atualização; o poller retira o QR em tela.
  const updating = payment.operations.length > 0;
  return NextResponse.json({
    ok: true,
    status: payment.status,
    underReview,
    stale,
    updating,
    saleStatus: payment.sale?.status ?? null,
    saleNumber: payment.sale?.number ?? null,
    raffleConfirmed: payment.raffleEntries.length > 0 ? raffleConfirmed : null,
    paidAt: payment.paidAt?.toISOString() ?? null,
  });
}
