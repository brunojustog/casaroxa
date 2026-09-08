import { toDecimal, type DecimalLike } from "@/lib/decimal";

/**
 * OperationalOrder — READ MODEL puro (B1 / doc 91). Normaliza Sale/OrderRequest/
 * SalesEvent num único conceito operacional para leitura. NÃO é tabela, NÃO é
 * máquina de estado persistida, NÃO escreve nada. Sem Prisma, sem UI, sem React.
 * Estas funções são apresentação/derivação — nunca autoridade para gravar estado.
 */

export type OperationalOrderOrigin = "PDV" | "BALCAO" | "SITE" | "ENCOMENDA" | "PRE_VENDA" | "OUTRO";
export type OperationalOrderStatus =
  | "RECEBIDO" | "CONFIRMADO" | "EM_PRODUCAO" | "PRONTO" | "EM_ENTREGA" | "ENTREGUE" | "CANCELADO";
export type OperationalPaymentStatus =
  | "PENDENTE" | "PARCIAL" | "PAGO" | "NA_RETIRADA" | "CANCELADO" | "REFUND";
export type OperationalConsistency = "OK" | "DIVERGENT" | "LEGACY";

// ---------------- canonical identity ----------------
/** Namespaced p/ evitar colisão entre tabelas. OrderRequest é canônico quando existe. */
export function canonicalId(ids: { orderRequestId: string | null; saleId: string | null }): string {
  if (ids.orderRequestId) return `orderRequest:${ids.orderRequestId}`;
  if (ids.saleId) return `sale:${ids.saleId}`;
  throw new Error("OperationalOrder sem orderRequestId nem saleId");
}
export function parseCanonicalId(cid: string): { kind: "orderRequest" | "sale"; id: string } {
  const [kind, ...rest] = cid.split(":");
  const id = rest.join(":");
  if ((kind !== "orderRequest" && kind !== "sale") || !id) throw new Error(`canonicalId inválido: ${cid}`);
  return { kind, id };
}

// ---------------- origin ----------------
export interface OriginInput {
  hasOrderRequest: boolean;
  salesEventId: string | null;
  saleSource: string | null; // LOJA|SITE|IFOOD|WHATSAPP|OUTRO | null (OR sem Sale)
  openedInPdv: boolean;
}
/** Precedência EXPLÍCITA (nunca por `notes`): ENCOMENDA > PRE_VENDA > PDV/BALCAO(LOJA) > SITE > OUTRO. */
export function deriveOrigin(i: OriginInput): OperationalOrderOrigin {
  if (i.hasOrderRequest) return "ENCOMENDA";
  if (i.salesEventId) return "PRE_VENDA";
  if (i.saleSource === "LOJA") return i.openedInPdv ? "PDV" : "BALCAO";
  if (i.saleSource === "SITE") return "SITE";
  return "OUTRO"; // IFOOD/WHATSAPP/OUTRO/null
}

// ---------------- status (+ consistency) ----------------
const OR_STATUS_MAP: Record<string, OperationalOrderStatus> = {
  PENDENTE: "RECEBIDO", APROVADA: "CONFIRMADO", EM_PRODUCAO: "EM_PRODUCAO",
  PRONTA: "PRONTO", ENTREGUE: "ENTREGUE", RECUSADA: "CANCELADO", CANCELADA: "CANCELADO",
};
/**
 * PROGRESS_MAP (F1.1-UX / doc 131): usado SOMENTE para derivar o status humano de VENDA PURA.
 * Em encomendas vinculadas NÃO é invariante de igualdade: `OrderRequest.status` é a autoridade
 * operacional e `Sale.progress` é tracking secundário (pode atrasar/avançar sem significar
 * divergência de domínio). A consistência em vinculadas vem só de INVARIANTES TERMINAIS (abaixo).
 */
const PROGRESS_MAP: Record<string, OperationalOrderStatus> = {
  NOVO: "RECEBIDO", CONFIRMADO: "CONFIRMADO", PREPARANDO: "EM_PRODUCAO",
  PRONTO: "PRONTO", SAIU_ENTREGA: "EM_ENTREGA", ENTREGUE: "ENTREGUE",
};

export interface StatusInput {
  orderRequestStatus: string | null; // null se não há OrderRequest
  saleStatus: string | null;         // ABERTA|CONCLUIDA|CANCELADA | null (OR sem Sale)
  saleProgress: string | null;
  /**
   * UX-KDS-02 (doc 140) — eixos separados: `saleStatus` é ECONÔMICO; `saleProgress` é o eixo OPERACIONAL da
   * venda pura. Para venda pura CONCLUIDA com progress não terminal, o fulfillment é decidido por dados
   * persistidos estruturais, nunca por status:
   *  - `openedInPdv=true` → venda de balcão do PDV: entrega no ato por construção → terminal operacional;
   *  - `concludedByPayment=true` (conclusão pelo webhook de pagamento online, PAY-10) → a conclusão econômica
   *    aconteceu ANTES de qualquer trabalho → trabalho pendente conhecido (status pelo progress);
   *  - caso contrário (conclusão manual sem registro de entrega) → REVISÃO (`SALE_CONCLUDED_FULFILLMENT_UNRECORDED`):
   *    nem "entregue", nem "ativa" — o dado persistido não distingue; nenhuma ação automática.
   * Omitidos (chamadores legados/testes) valem `false`.
   */
  openedInPdv?: boolean;
  concludedByPayment?: boolean;
}

/**
 * Diagnóstico HUMANO de divergência (F1.1-UX). Derivado apenas do estado existente — sem tabela
 * de exceções, sem ids, sem data de deploy. `reviewRequired`/`autoRepair` são constantes: a
 * projeção diagnostica; NUNCA habilita reparo (consistência ≠ capability; ações continuam
 * decididas pelo servidor). Divergências históricas (DATA-018/031/032-R) e novas recebem a
 * MESMA classificação — a origem temporal fica para o operador/auditoria (timeline do detalhe).
 */
export type OperationalDivergenceKind =
  | "SALE_OPEN_PROGRESS_DELIVERED"       // venda pura: Sale ABERTA × progress ENTREGUE (impossível pelo domínio atual — DATA-031 histórico)
  | "ORDER_DELIVERED_SALE_OPEN"          // vinculada: OR ENTREGUE × Sale ABERTA (DATA-018 histórico)
  | "SALE_CONCLUDED_ORDER_OPEN"          // vinculada: OR não terminal × Sale CONCLUIDA (materialização DATA-032 / R2 históricos)
  | "SALE_PROGRESS_DELIVERED_ORDER_OPEN" // vinculada: OR não terminal × Sale ABERTA com progress ENTREGUE
  | "SALE_CONCLUDED_FULFILLMENT_UNRECORDED" // venda pura não-PDV: CONCLUIDA manualmente × progress não terminal — entrega não registrada (UX-KDS-02)
  | "CANCEL_MISMATCH";                   // cancelamento em um registro com o outro ativo/avançado
export interface OperationalDivergence {
  kind: OperationalDivergenceKind;
  /** Mensagem operacional (sem jargão técnico/enums). */
  message: string;
  reviewRequired: true;
  autoRepair: false;
}
const DIVERGENCE_MESSAGE: Record<OperationalDivergenceKind, string> = {
  SALE_OPEN_PROGRESS_DELIVERED:
    "O estado desta venda não corresponde ao andamento do pedido: consta como entregue, mas a venda não foi concluída. Revisão manual necessária — nenhuma ação automática.",
  ORDER_DELIVERED_SALE_OPEN:
    "A encomenda consta como entregue, mas a venda vinculada não foi concluída. Registro com estados divergentes — revisão manual necessária.",
  SALE_CONCLUDED_ORDER_OPEN:
    "A venda foi concluída, mas a encomenda não foi marcada como entregue. Registro com estados divergentes — revisão manual necessária; nenhuma ação automática.",
  SALE_PROGRESS_DELIVERED_ORDER_OPEN:
    "O andamento da venda indica entrega, mas a encomenda não foi marcada como entregue. Revisão manual necessária.",
  SALE_CONCLUDED_FULFILLMENT_UNRECORDED:
    "A venda foi concluída no atendimento, mas a entrega não foi registrada. Se o pedido já foi entregue, registre a entrega na Cozinha; caso contrário, o preparo/entrega continua pendente. Nenhuma ação automática.",
  CANCEL_MISMATCH:
    "Há um cancelamento em um dos registros deste pedido enquanto o outro segue ativo. Revisão manual necessária.",
};
function divergent(status: OperationalOrderStatus, kind: OperationalDivergenceKind) {
  return {
    status,
    consistency: "DIVERGENT" as const,
    divergence: { kind, message: DIVERGENCE_MESSAGE[kind], reviewRequired: true as const, autoRepair: false as const },
  };
}
const ok = (status: OperationalOrderStatus, consistency: OperationalConsistency = "OK") =>
  ({ status, consistency, divergence: null });

/**
 * Deriva o status humano + consistência + diagnóstico. Precedência JUSTIFICADA (doc 131):
 *  - Cancelamento em QUALQUER objeto vence → CANCELADO (divergente se o outro lado está ativo).
 *  - Com OrderRequest (encomenda): `OrderRequest.status` é a AUTORIDADE operacional; a Sale
 *    representa a conclusão canônica/financeira. Consistência só por INVARIANTES TERMINAIS:
 *      OR ENTREGUE ⇒ Sale CONCLUIDA (qualquer `progress` — a conclusão canônica não toca progress);
 *      OR não terminal ⇒ Sale não CONCLUIDA e progress ≠ ENTREGUE.
 *    Bridge B3.1: OR PRONTA + Sale SAIU_ENTREGA = EM_ENTREGA (canônico, OK).
 *    OR ENTREGUE sem Sale = LEGACY (pré-vínculo), não é divergência.
 *  - Venda pura: CONCLUIDA → ENTREGUE (OK, qualquer progress — PDV/balcão/online não usam progress);
 *    ABERTA → mapeia `progress`; ABERTA × progress ENTREGUE é estado IMPOSSÍVEL hoje (DATA-031) →
 *    DIVERGENT (histórico), nunca OK. Nada é gravado; nenhuma ação é habilitada por aqui.
 */
export function deriveOperationalStatus(i: StatusInput): {
  status: OperationalOrderStatus;
  consistency: OperationalConsistency;
  divergence: OperationalDivergence | null;
} {
  const orCancelled = i.orderRequestStatus === "CANCELADA" || i.orderRequestStatus === "RECUSADA";
  const saleCancelled = i.saleStatus === "CANCELADA";
  if (orCancelled || saleCancelled) {
    // Divergente se o outro lado indica estado ativo/avançado (não-cancelado).
    const otherActive =
      (orCancelled && (i.saleStatus === "CONCLUIDA" || (i.saleProgress && i.saleProgress !== "NOVO" && !saleCancelled))) ||
      (saleCancelled && i.orderRequestStatus != null && !orCancelled &&
        i.orderRequestStatus !== "PENDENTE");
    return otherActive ? divergent("CANCELADO", "CANCEL_MISMATCH") : ok("CANCELADO");
  }

  if (i.orderRequestStatus != null) {
    const primary = OR_STATUS_MAP[i.orderRequestStatus] ?? "RECEBIDO";
    // BRIDGE de entrega (B3.1): OrderRequest NÃO tem estado 'em entrega' (só PRONTA→ENTREGUE).
    // OR PRONTA + Sale SAIU_ENTREGA (via START_DELIVERY) = EM_ENTREGA — combinação CANÔNICA → OK.
    if (i.orderRequestStatus === "PRONTA" && i.saleProgress === "SAIU_ENTREGA") return ok("EM_ENTREGA");
    if (primary === "ENTREGUE") {
      if (i.saleStatus === "CONCLUIDA") return ok("ENTREGUE");            // canônico (A07 pós-reconciliação incluído)
      if (i.saleStatus == null) return ok("ENTREGUE", "LEGACY");           // encomenda entregue pré-vínculo (classe B)
      return divergent("ENTREGUE", "ORDER_DELIVERED_SALE_OPEN");           // DATA-018 histórico
    }
    // OR não terminal
    if (i.saleStatus === "CONCLUIDA") return divergent(primary, "SALE_CONCLUDED_ORDER_OPEN"); // DATA-032 / R2
    if (i.saleProgress === "ENTREGUE") return divergent(primary, "SALE_PROGRESS_DELIVERED_ORDER_OPEN");
    return ok(primary); // atraso/avanço de tracking não terminal NÃO é divergência de domínio
  }

  // Sale pura (sem OrderRequest) — UX-KDS-02: o eixo econômico (status) NÃO decide fulfillment.
  if (i.saleStatus === "CONCLUIDA") {
    if (i.saleProgress === "ENTREGUE") return ok("ENTREGUE");            // fulfillment registrado
    if (i.openedInPdv) return ok("ENTREGUE");                             // PDV: entrega no ato por construção
    const mapped = (i.saleProgress && PROGRESS_MAP[i.saleProgress]) || "RECEBIDO";
    if (i.concludedByPayment) return ok(mapped);                          // pago online antes do trabalho → pendente conhecido
    return divergent(mapped, "SALE_CONCLUDED_FULFILLMENT_UNRECORDED");   // conclusão manual sem entrega registrada → revisão
  }
  if (i.saleStatus === "ABERTA") {
    if (i.saleProgress === "ENTREGUE") return divergent("ENTREGUE", "SALE_OPEN_PROGRESS_DELIVERED"); // impossível hoje (DATA-031)
    const mapped = (i.saleProgress && PROGRESS_MAP[i.saleProgress]) || "RECEBIDO";
    return ok(mapped);
  }
  return ok("RECEBIDO", "LEGACY"); // status desconhecido → legado observável
}

// ---------------- payment ----------------
export interface PaymentInput {
  totalRevenue: DecimalLike;
  totalPaid: DecimalLike;
  onlineStatus: string | null; // OnlinePayment.status da Sale, se houver
  isPreVenda: boolean;          // salesEventId != null (pré-venda = paga na retirada, DATA-013)
  isPickupNoDeposit: boolean;   // encomenda PICKUP sem sinal exigido
}
/**
 * Precedência: REFUND > online RECEIVED/CONFIRMED (PAGO) > online CANCELLED (CANCELADO)
 * > por valores (Decimal exato): pago≥receita>0 PAGO · pago>0 PARCIAL · pago=0
 * (pré-venda/pickup-sem-sinal → NA_RETIRADA; senão PENDENTE). FAILED com 0 → PENDENTE
 * (pode reprocessar). Sem float.
 */
export function deriveOperationalPayment(i: PaymentInput): OperationalPaymentStatus {
  if (i.onlineStatus === "REFUNDED") return "REFUND";
  if (i.onlineStatus === "RECEIVED" || i.onlineStatus === "CONFIRMED") return "PAGO";
  if (i.onlineStatus === "CANCELLED") return "CANCELADO";
  const paid = toDecimal(i.totalPaid);
  const revenue = toDecimal(i.totalRevenue);
  if (paid.gt(0)) return revenue.gt(0) && paid.gte(revenue) ? "PAGO" : "PARCIAL";
  if (i.isPreVenda || i.isPickupNoDeposit) return "NA_RETIRADA";
  return "PENDENTE";
}

// ---------------- fulfillment date ----------------
export interface FulfillmentInput {
  orderRequestRequestedFor: Date | null;
  salesEventWindowStartsAt: Date | null;
  salesEventDate: Date | null;
  // Sale pura de balcão/PDV não tem data agendada → fulfillment = null (imediato).
}
/** Fonte, em ordem: encomenda.requestedFor → janela da pré-venda → data do evento → null. */
export function deriveFulfillmentAt(i: FulfillmentInput): { at: Date | null; source: string } {
  if (i.orderRequestRequestedFor) return { at: i.orderRequestRequestedFor, source: "orderRequest.requestedFor" };
  if (i.salesEventWindowStartsAt) return { at: i.salesEventWindowStartsAt, source: "salesEventWindow.startsAt" };
  if (i.salesEventDate) return { at: i.salesEventDate, source: "salesEvent.eventDate" };
  return { at: null, source: "none" };
}

export const OPERATIONAL_ORDER_ORIGINS: OperationalOrderOrigin[] = ["PDV", "BALCAO", "SITE", "ENCOMENDA", "PRE_VENDA", "OUTRO"];
export const OPERATIONAL_ORDER_STATUSES: OperationalOrderStatus[] = ["RECEBIDO", "CONFIRMADO", "EM_PRODUCAO", "PRONTO", "EM_ENTREGA", "ENTREGUE", "CANCELADO"];
export const OPERATIONAL_PAYMENT_STATUSES: OperationalPaymentStatus[] = ["PENDENTE", "PARCIAL", "PAGO", "NA_RETIRADA", "CANCELADO", "REFUND"];
