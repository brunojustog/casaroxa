import { NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { getKdsOrders } from "@/server/services/sales.service";
import { projectKdsRow, type KdsRole } from "@/domain/kds";
import { calcularEntregaPrevista } from "@/domain/entrega-prevista";
import { ACTION_LABEL } from "@/lib/operational-action-labels";

/**
 * Endpoint do KDS — usado pelo polling do client.
 * Elegibilidade (UX-KDS-01, H2A) em `getKdsOrders`. Coluna/ação por card (UX-KDS-02b) em `projectKdsRow`:
 * venda pura → coluna = progress, ação = próxima etapa (setSaleProgressAction); vinculada → coluna/ação
 * derivadas do OperationalOrder (OrderRequest.status é a fonte), ação executada pelo orchestrator.
 */
export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ ok: false, error: "Não autenticado." }, { status: 401 });
  }
  try {
    // O papel vai CRU para a projecao.
    //
    // Antes daqui saia so ADMIN ou OPERADOR: qualquer papel que nao fosse ADMIN era
    // reescrito como OPERADOR. Isso achatava a COZINHA e fazia o painel da bancada
    // oferecer etapas que o server action recusa ("saiu para entrega", "entregue").
    // O recorte por papel agora mora em `projectKdsRow`, com a mesma lista do action.
    const role: KdsRole = session.user.role;
    const orders = await getKdsOrders();
    const rows = orders.map((o) => {
      const p = projectKdsRow(
        {
          id: o.id,
          status: o.status,
          progress: o.progress,
          openedInPdv: o.openedInPdv,
          onlinePaymentStatus: o.onlinePayment?.status ?? null,
          orderRequest: o.orderRequest
            ? { id: o.orderRequest.id, status: o.orderRequest.status, deliveryMode: o.orderRequest.deliveryMode }
            : null,
        },
        role,
      );
      // Hora de entrega calculada NO SERVIDOR, com a fonte junto (agendada/estimada/padrao).
      // No cliente ela dependeria do relogio do tablet, que ninguem garante estar certo —
      // e um tablet atrasado 10 min reordenaria a fila da cozinha sozinho.
      const entrega = calcularEntregaPrevista({
        requestedFor: o.orderRequest?.requestedFor ?? null,
        occurredAt: o.occurredAt,
        progressEstimateMinutes: o.progressEstimateMinutes,
      });
      return {
        id: o.id,
        number: o.number,
        entregaEm: entrega.quando.toISOString(),
        entregaFonte: entrega.fonte,
        progress: o.progress,
        column: p.column,
        linked: p.linked,
        canonicalId: p.canonicalId,
        action: p.action,
        actionLabel: p.action ? ACTION_LABEL[p.action] : null,
        nextProgress: p.nextProgress,
        review: p.consistency === "DIVERGENT" ? (p.divergence?.message ?? "Registro em revisão.") : null,
        progressUpdatedAt: o.progressUpdatedAt?.toISOString() ?? null,
        progressEstimateMinutes: o.progressEstimateMinutes,
        occurredAt: o.occurredAt.toISOString(),
        customerName: o.customer?.name ?? o.customerName ?? "Cliente",
        notes: o.notes,
        paid:
          o.onlinePayment?.status === "RECEIVED" ||
          o.onlinePayment?.status === "CONFIRMED" ||
          o.status === "CONCLUIDA",
        items: o.items.map((i) => ({
          id: i.id,
          name: i.product?.name ?? i.combo?.name ?? "Item",
          quantity: Number(i.quantity),
          notes: i.notes,
        })),
      };
    });
    // Sem coluna = não pertence ao painel (ex.: vinculada cuja encomenda já está terminal) — nunca renderizar.
    // `build` = versao que esta servindo. O painel compara a cada ciclo: se mudar, a pagina
    // aberta ficou velha e precisa recarregar ANTES que alguem toque num botao que nao
    // existe mais no servidor.
    return NextResponse.json({
      ok: true,
      now: new Date().toISOString(),
      build: process.env.GIT_COMMIT ?? "dev",
      orders: rows.filter((r) => r.column),
    });
  } catch (e) {
    console.error("[/api/admin/kds]", e);
    return NextResponse.json(
      { ok: false, error: "Erro inesperado" },
      { status: 500 },
    );
  }
}
