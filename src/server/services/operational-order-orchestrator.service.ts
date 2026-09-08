import { OrderRequestStatus, SaleProgress } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BusinessError } from "@/server/auth-helpers";
import { parseCanonicalId, deriveOperationalStatus } from "@/domain/operational-order";
import { OPERATIONAL_ACTIONS, type OperationalAction } from "@/schemas/operational-order.schema";
import { setOrderRequestStatus, approveOrderRequest } from "./order-request.service";
import { setSaleProgress } from "./sales.service";
import type { OperationalActor } from "./operational-order.service";

export { OPERATIONAL_ACTIONS, type OperationalAction };

/**
 * Orquestração canônica de AÇÃO do OperationalOrder (B2.5 / doc 98). Camada fina SOBRE as
 * primitives existentes — NÃO é uma quarta máquina de estado, NÃO persiste status próprio,
 * NÃO cria tabela/enum. Decide qual primitive avançar pela IDENTIDADE canônica do read model:
 *   - `orderRequest:<id>` (encomenda) → OrderRequest é o objeto canônico do fulfillment.
 *   - `sale:<id>` (venda pura, sem OrderRequest) → Sale.progress é o canônico.
 * O read model dedup garante que uma encomenda vinculada só existe como `orderRequest:<id>`
 * (a Sale dobrada nunca aparece como `sale:<id>`), então o roteamento é inerente ao namespace.
 *
 * A UI futura pede apenas "MARK_READY" — nunca escolhe setSaleProgress vs setOrderRequestStatus.
 * Ações destrutivas (CANCEL/REOPEN/CORRECT) e pagamento (REGISTER_PAYMENT) NÃO entram aqui —
 * seguem separadas/autorização superior (Fase F/B3). RBAC é imposto no server action.
 */
// Encomenda: fluxo APROVADA→EM_PRODUCAO→PRONTA→ENTREGUE (CONFIRM = aprovação; START_DELIVERY
// não tem estado separado — o aviso de PRONTA já cobre retirada/entrega).
const OR_TARGET: Partial<Record<OperationalAction, OrderRequestStatus>> = {
  START_PRODUCTION: OrderRequestStatus.EM_PRODUCAO,
  MARK_READY: OrderRequestStatus.PRONTA,
  COMPLETE: OrderRequestStatus.ENTREGUE, // DATA-018: setOrderRequestStatus → concludeSaleCore
};

// Venda pura: as 5 ações mapeiam 1:1 no Sale.progress.
const SALE_TARGET: Record<OperationalAction, SaleProgress> = {
  CONFIRM: SaleProgress.CONFIRMADO,
  START_PRODUCTION: SaleProgress.PREPARANDO,
  MARK_READY: SaleProgress.PRONTO,
  START_DELIVERY: SaleProgress.SAIU_ENTREGA,
  COMPLETE: SaleProgress.ENTREGUE,
};

export interface OperationalActionResult {
  canonicalId: string;
  kind: "orderRequest" | "sale";
  action: OperationalAction;
  applied: string; // status/progress destino aplicado (ou "APPROVE")
}

/**
 * Autoridade do orquestrador sobre DIVERGÊNCIA (UX-RC0 pre-deploy hard gate, doc 134).
 * Antes de despachar QUALQUER ação mutativa, relê o estado DB-current e projeta a consistência
 * pelo MESMO read model puro da UI (`deriveOperationalStatus`). Registro DIVERGENT (histórico
 * DATA-032-R `SALE_CONCLUDED_ORDER_OPEN`, standalone ABERTA×ENTREGUE, cancel mismatch…) → DENY
 * server-side com a mensagem humana do diagnóstico, 0 efeito, nada gravado. `capabilities` do
 * cliente são só advisory: uma ação fabricada (ex.: COMPLETE em OR PRONTA com Sale já CONCLUIDA)
 * é negada aqui, não pela ausência do botão. Não é reparo automático (F1.1-UX: diagnóstico ≠
 * mutation authority). A janela entre esta leitura e o claim da primitive é coberta pelos claims
 * atômicos existentes (DATA-010B/018/031): a primitive continua a autoridade da transição.
 */
async function assertNotDivergent(kind: "orderRequest" | "sale", id: string): Promise<void> {
  let input: {
    orderRequestStatus: string | null; saleStatus: string | null; saleProgress: string | null;
    openedInPdv: boolean; concludedByPayment: boolean;
  };
  const paid = (st: string | null | undefined) => st === "RECEIVED" || st === "CONFIRMED";
  if (kind === "orderRequest") {
    const o = await prisma.orderRequest.findUnique({
      where: { id },
      select: { status: true, sale: { select: { status: true, progress: true, openedInPdv: true, onlinePayment: { select: { status: true } } } } },
    });
    if (!o) throw new BusinessError("Encomenda não encontrada.");
    input = {
      orderRequestStatus: o.status, saleStatus: o.sale?.status ?? null, saleProgress: o.sale?.progress ?? null,
      openedInPdv: o.sale?.openedInPdv ?? false, concludedByPayment: paid(o.sale?.onlinePayment?.status),
    };
  } else {
    const s = await prisma.sale.findUnique({
      where: { id },
      select: { status: true, progress: true, openedInPdv: true, onlinePayment: { select: { status: true } }, orderRequest: { select: { status: true } } },
    });
    if (!s) throw new BusinessError("Venda não encontrada.");
    // UX-KDS-02: mesma projeção da UI (eixo operacional + PDV/pago online) — conclusão manual sem entrega registrada é REVISÃO → deny.
    input = {
      orderRequestStatus: s.orderRequest?.status ?? null, saleStatus: s.status, saleProgress: s.progress,
      openedInPdv: s.openedInPdv, concludedByPayment: paid(s.onlinePayment?.status),
    };
  }
  const { consistency, divergence } = deriveOperationalStatus(input);
  if (consistency === "DIVERGENT") {
    throw new BusinessError(
      divergence?.message ??
        "Registro com estados divergentes — revisão manual necessária; nenhuma ação automática.",
    );
  }
}

export async function advanceOperationalOrder(
  canonicalId: string,
  action: OperationalAction,
  actor: OperationalActor,
): Promise<OperationalActionResult> {
  if (!actor?.userId) throw new BusinessError("Ação de pedido exige operador autenticado.");
  const { kind, id } = parseCanonicalId(canonicalId);
  // Gate de elegibilidade server-side (DB-current), antes de qualquer primitive.
  await assertNotDivergent(kind, id);

  if (kind === "orderRequest") {
    if (action === "CONFIRM") {
      // Confirmar encomenda = aprovar (cria a Sale vinculada). Sinal opcional não é definido
      // por esta ação genérica — a tela de aprovação com sinal segue em /encomendas.
      await approveOrderRequest(id, { adminNotes: null }, actor.userId);
      return { canonicalId, kind, action, applied: "APPROVE" };
    }
    if (action === "START_DELIVERY") {
      // BRIDGE de entrega (B3.1): OrderRequest não tem estado 'em entrega' — a etapa "saiu para
      // entrega" existe SÓ na Sale. Avançamos a Sale vinculada p/ SAIU_ENTREGA; a OrderRequest
      // PERMANECE PRONTA (NÃO é "sincronizar dois estados"). O COMPLETE seguinte leva OR PRONTA→
      // ENTREGUE→concludeSaleCore (caminho canônico DATA-018 intacto). O read model deriva EM_ENTREGA
      // (consistency OK) dessa combinação. Preserva ORDER_ON_DELIVERY (R7 inalterado).
      const or = await prisma.orderRequest.findUnique({ where: { id }, select: { saleId: true } });
      if (!or?.saleId) {
        throw new BusinessError("Encomenda sem venda vinculada — aprove a encomenda antes de sair para entrega.");
      }
      // F1.1 (DATA-031): ator DB-current propagado (SAIU_ENTREGA não conclui; o guard de vinculada só age em ENTREGUE).
      await setSaleProgress(or.saleId, { progress: SaleProgress.SAIU_ENTREGA }, { byUserId: actor.userId });
      return { canonicalId, kind, action, applied: SaleProgress.SAIU_ENTREGA };
    }
    const next = OR_TARGET[action];
    if (!next) throw new BusinessError(`Ação ${action} não se aplica a encomendas.`);
    await setOrderRequestStatus(id, next, actor.userId);
    return { canonicalId, kind, action, applied: next };
  }

  // Venda pura (standalone). START_DELIVERY/CONFIRM etc. mapeiam no progresso.
  // F1.1 (DATA-031): COMPLETE = setSaleProgress(ENTREGUE) → conclusão canônica via concludeSaleCore na mesma tx
  // (gate de quitação; cancelada/vinculada fail-closed); closedById = ator autenticado (propagado aqui).
  const progress = SALE_TARGET[action];
  await setSaleProgress(id, { progress }, { byUserId: actor.userId });
  return { canonicalId, kind, action, applied: progress };
}
