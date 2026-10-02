import { deriveOperationalStatus, type OperationalOrderStatus, type OperationalConsistency, type OperationalDivergence } from "./operational-order";
import { deriveCapabilities, PROGRESSOS_DA_COZINHA } from "./operational-capabilities";
import type { OperationalAction } from "@/schemas/operational-order.schema";

/**
 * KDS (Cozinha) — projeção PURA de um card (UX-KDS-02b, doc 140).
 *
 * Eixos: `Sale.status` é econômico e NUNCA decide coluna/ação. Venda pura: a coluna é `Sale.progress` e a ação avança o
 * progress (`setSaleProgressAction`, primitive canônica com o gate F1.1 em ENTREGUE). Venda VINCULADA a encomenda: a fonte
 * operacional é `OrderRequest.status` (B1–B3, DATA-018) — a coluna é derivada do OperationalOrder (mesmo read model de
 * `/hoje`) e a ação é a capability canônica, executada pelo orquestrador (`advanceOperationalOrderAction`) com autoridade
 * server-side (R-b). Nenhum card oferece botão que o servidor sempre negaria (ex.: "Entregue" via setSaleProgress em
 * vinculada, negado pelo guard F1.2). Registros DIVERGENT (revisão) não recebem ação.
 */
export type KdsColumn = "NOVO" | "CONFIRMADO" | "PREPARANDO" | "PRONTO" | "SAIU_ENTREGA";

/** OperationalOrderStatus → coluna do painel (contrato visual do KdsBoard). Terminais não têm coluna (não entram no KDS). */
export function kdsColumnForOperationalStatus(s: OperationalOrderStatus): KdsColumn | null {
  switch (s) {
    case "RECEBIDO": return "NOVO";
    case "CONFIRMADO": return "CONFIRMADO";
    case "EM_PRODUCAO": return "PREPARANDO";
    case "PRONTO": return "PRONTO";
    case "EM_ENTREGA": return "SAIU_ENTREGA";
    default: return null; // ENTREGUE / CANCELADO
  }
}

export interface KdsSourceRow {
  id: string;
  status: string;               // Sale.status (econômico)
  progress: string;             // Sale.progress (eixo operacional da venda pura)
  openedInPdv: boolean;
  onlinePaymentStatus: string | null;
  orderRequest: { id: string; status: string; deliveryMode: string | null } | null;
}

export interface KdsProjection {
  /** Coluna do painel (para vinculada, derivada da encomenda; para venda pura, o próprio progress). */
  column: KdsColumn | null;
  linked: boolean;
  /** Identidade canônica do OperationalOrder (orderRequest:<id> | sale:<id>). */
  canonicalId: string;
  /** Ação primária canônica (vinculada) — executada via orquestrador; null = sem botão. */
  action: OperationalAction | null;
  /** Etapa seguinte do progress (venda pura) — executada via setSaleProgressAction; null = sem botão. */
  nextProgress: KdsColumn | "ENTREGUE" | null;
  consistency: OperationalConsistency;
  divergence: OperationalDivergence | null;
}

const NEXT_PROGRESS: Record<KdsColumn, KdsColumn | "ENTREGUE"> = {
  NOVO: "CONFIRMADO", CONFIRMADO: "PREPARANDO", PREPARANDO: "PRONTO", PRONTO: "SAIU_ENTREGA", SAIU_ENTREGA: "ENTREGUE",
};

/**
 * QUAIS COLUNAS o papel ve no painel.
 *
 * A cozinha trabalha num tablet de bancada, em pe, quase sempre em retrato: cada coluna a
 * mais e rolagem a mais com a mao ocupada. "Em entrega" nao e etapa dela — e do balcao —
 * entao sai. "Recebido" FICA, mesmo ela nao podendo confirmar: e assim que ela enxerga o
 * que esta chegando e se prepara. Decisao do Bruno em 02/10, olhando o tablet.
 *
 * Ver e agir sao coisas separadas aqui, e de proposito: ela ve o card em "Recebido", mas
 * `proximaEtapaDoPapel` nao lhe da botao para confirmar. Esconder a coluna seria tirar
 * informacao; dar o botao seria oferecer o que o servidor nega.
 */
export function colunasDoPapel(role: KdsRole): readonly KdsColumn[] {
  return role === "COZINHA"
    ? (["NOVO", "CONFIRMADO", "PREPARANDO", "PRONTO"] as const)
    : (["NOVO", "CONFIRMADO", "PREPARANDO", "PRONTO", "SAIU_ENTREGA"] as const);
}

/** Papel de quem olha o painel. COZINHA entrou aqui em 02/10 com o tablet da bancada. */
export type KdsRole = "ADMIN" | "OPERADOR" | "COZINHA";

/**
 * A etapa seguinte, RECORTADA pelo papel.
 *
 * O cabecalho deste arquivo promete que nenhum card oferece botao que o servidor sempre
 * negaria. Na venda pura isso valia por construcao, porque todo papel podia avancar
 * qualquer etapa. Com a COZINHA deixou de valer: ela so pode PREPARANDO e PRONTO, e o
 * painel continuava oferecendo "saiu para entrega" e "entregue" — que o server action
 * recusa. Nao era escalada de privilegio (o guard de servidor segurava), era o pior tipo
 * de botao: o que a cozinheira toca no domingo cheio e conclui que o tablet travou.
 *
 * Aqui o recorte usa a MESMA lista que o server action usa (`PROGRESSOS_DA_COZINHA`), e e
 * so por isso que os dois nao podem divergir.
 */
function proximaEtapaDoPapel(
  proxima: KdsColumn | "ENTREGUE" | null,
  role: KdsRole,
): KdsColumn | "ENTREGUE" | null {
  if (proxima == null || role !== "COZINHA") return proxima;
  return (PROGRESSOS_DA_COZINHA as readonly string[]).includes(proxima) ? proxima : null;
}

export function projectKdsRow(row: KdsSourceRow, role: KdsRole): KdsProjection {
  const concludedByPayment = row.onlinePaymentStatus === "RECEIVED" || row.onlinePaymentStatus === "CONFIRMED";
  const op = deriveOperationalStatus({
    orderRequestStatus: row.orderRequest?.status ?? null,
    saleStatus: row.status,
    saleProgress: row.progress,
    openedInPdv: row.openedInPdv,
    concludedByPayment,
  });
  const linked = row.orderRequest != null;
  const canonicalId = linked ? `orderRequest:${row.orderRequest!.id}` : `sale:${row.id}`;

  if (linked) {
    const column = kdsColumnForOperationalStatus(op.status);
    const caps = deriveCapabilities({
      status: op.status, kind: "orderRequest", deliveryMode: row.orderRequest!.deliveryMode ?? null,
      consistency: op.consistency, role,
    });
    return { column, linked, canonicalId, action: caps.primary, nextProgress: null, consistency: op.consistency, divergence: op.divergence };
  }

  // Venda pura: coluna = progress (contrato atual do KDS); ação = próxima etapa, exceto em revisão/divergência.
  const column = (["NOVO", "CONFIRMADO", "PREPARANDO", "PRONTO", "SAIU_ENTREGA"] as const).includes(row.progress as KdsColumn)
    ? (row.progress as KdsColumn) : null;
  const blocked = op.consistency === "DIVERGENT" && op.divergence?.kind !== "SALE_CONCLUDED_FULFILLMENT_UNRECORDED";
  // Conclusão manual sem entrega registrada: o KDS é justamente a superfície para registrar a entrega (progress),
  // sem efeito econômico (setSaleProgress em CONCLUIDA só alinha o progress). Mantém as etapas.
  return {
    column, linked, canonicalId, action: null,
    nextProgress: proximaEtapaDoPapel(column && !blocked ? NEXT_PROGRESS[column] : null, role),
    consistency: op.consistency, divergence: op.divergence,
  };
}
