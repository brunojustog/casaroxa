import { parseCanonicalId } from "@/domain/operational-order";

/**
 * Encode/decode ÚNICO e centralizado do `canonicalId` do OperationalOrder para a
 * URL de /pedidos (B2 / doc 97). Nunca expor `orderRequest:<id>` cru na URL:
 * usamos rota estrutural estável `/pedidos/order-request/<id>` e `/pedidos/sale/<id>`.
 *
 * canonicalId  "orderRequest:<id>"  <->  kind "order-request", id <id>
 * canonicalId  "sale:<id>"          <->  kind "sale",          id <id>
 *
 * Não há nomes técnicos de model na URL do usuário além do segmento estrutural
 * (order-request / sale), que é estável e seguro para bookmark/refresh.
 */
export type PedidoUrlKind = "order-request" | "sale";

const CANON_TO_SEGMENT = { orderRequest: "order-request", sale: "sale" } as const;
const SEGMENT_TO_CANON = { "order-request": "orderRequest", sale: "sale" } as const;

/** canonicalId → caminho da UI de /pedidos. Lança se o canonicalId for inválido. */
export function pedidoPathFromCanonicalId(canonicalId: string): string {
  const { kind, id } = parseCanonicalId(canonicalId); // valida
  return `/pedidos/${CANON_TO_SEGMENT[kind]}/${encodeURIComponent(id)}`;
}

/** Segmento da rota (kind, id) → canonicalId do read model. `null` se o kind não for reconhecido. */
export function canonicalIdFromPedidoPath(kind: string, id: string): string | null {
  const canonKind = (SEGMENT_TO_CANON as Record<string, string>)[kind];
  if (!canonKind || !id) return null;
  return `${canonKind}:${id}`;
}

/**
 * Destino da ação transitória "Abrir atendimento" (B2 ponto 11): o próprio
 * OperationalOrder decide para qual superfície operacional atual roteia, sem o
 * usuário escolher "é Venda ou Encomenda?". OrderRequest → /encomendas/[id];
 * Sale → /vendas/[id].
 */
export function atendimentoHrefFromCanonicalId(canonicalId: string): string {
  const { kind, id } = parseCanonicalId(canonicalId);
  return kind === "orderRequest" ? `/encomendas/${id}` : `/vendas/${id}`;
}
