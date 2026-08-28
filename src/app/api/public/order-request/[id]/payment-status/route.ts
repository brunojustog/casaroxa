/**
 * GET /api/public/order-request/[id]/payment-status
 *
 * Polling público pra UI da tracking saber se o sinal foi pago.
 * Sem auth — só retorna campos visíveis ao cliente.
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireOrderRequestAccess, guestAccessDeniedStatus } from "@/server/services/guest-access.service";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  // PAY-09: autoriza antes de expor status do sinal.
  try {
    await requireOrderRequestAccess(request, id);
  } catch (e) {
    return NextResponse.json({ ok: false, error: "Encomenda não encontrada." }, { status: guestAccessDeniedStatus(e) });
  }

  const req = await prisma.orderRequest.findUnique({
    where: { id },
    select: {
      depositPaidAt: true,
      depositPayment: { select: { status: true } },
    },
  });
  if (!req) {
    return NextResponse.json(
      { ok: false, error: "Encomenda não encontrada." },
      { status: 404 },
    );
  }
  return NextResponse.json({
    ok: true,
    paid: !!req.depositPaidAt,
    paymentStatus: req.depositPayment?.status ?? null,
  });
}
