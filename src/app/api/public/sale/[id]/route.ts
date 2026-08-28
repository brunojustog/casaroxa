/**
 * GET /api/public/sale/[id]
 *
 * Endpoint público (sem auth) usado pela página /pedido/[id] de tracking.
 * Retorna apenas dados seguros: progresso, items, total — sem custo, telefone
 * ou endereço (que ficam só nas notes internas da Sale).
 */
import { NextResponse } from "next/server";
import { getPublicSaleTracking } from "@/server/services/sales.service";
import { requireSaleAccess, guestAccessDeniedStatus } from "@/server/services/guest-access.service";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  // PAY-09: autorização ANTES de qualquer leitura. Dono autenticado OU capability
  // válida; guest sem capability é negado (404 indistinguível). resourceId sozinho
  // NÃO autoriza.
  try {
    await requireSaleAccess(req, id);
  } catch (e) {
    return NextResponse.json({ ok: false, error: "Pedido não encontrado." }, { status: guestAccessDeniedStatus(e) });
  }

  const sale = await getPublicSaleTracking(id);
  if (!sale) {
    return NextResponse.json(
      { ok: false, error: "Pedido não encontrado." },
      { status: 404 },
    );
  }

  return NextResponse.json({
    ok: true,
    sale: {
      id: sale.id,
      number: sale.number,
      occurredAt: sale.occurredAt.toISOString(),
      // customerName removido (PAY-04 data minimization). customerId não é exposto.
      status: sale.status,
      progress: sale.progress,
      progressUpdatedAt: sale.progressUpdatedAt?.toISOString() ?? null,
      progressEstimateMinutes: sale.progressEstimateMinutes,
      total: Number(sale.totalRevenue),
      cancelledAt: sale.cancelledAt?.toISOString() ?? null,
      cancelReason: sale.cancelReason,
      items: sale.items.map((it) => ({
        id: it.id,
        name: it.product?.name ?? it.combo?.name ?? "—",
        quantity: Number(it.quantity),
        unitPrice: Number(it.unitPrice),
        totalPrice: Number(it.totalPrice),
      })),
    },
  });
}
