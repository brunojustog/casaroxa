/**
 * Uma venda PURA (sem OrderRequest) é entrega ou retirada?
 *
 * A Sale não tem campo de modalidade — só a OrderRequest tem `deliveryMode`. Para o
 * pedido anotado direto (WhatsApp/balcão/PDV) a informação existe, mas em dois lugares:
 *
 *   1. o item de taxa de entrega — anexado a TODO pedido de entrega, pelo mesmo prefixo
 *      de nome que o resto do sistema já usa ("Taxa de Entrega"; nunca slug fixo, ver
 *      order-request.service §310 e public-menu.service §571). É o sinal FORTE: é um fato
 *      comercial da venda, não texto livre;
 *   2. a linha `Endereço:` das observações — é o mesmo critério que a comanda da cozinha
 *      já aplica pra escrever "ENTREGA" no topo (comanda-texto/route.ts §53). Cobre o
 *      pedido de entrega cortesia, sem taxa.
 *
 * Qualquer um dos dois basta. Na dúvida (nenhum dos dois), é retirada/balcão — o padrão
 * conservador: dizer "pode buscar" a quem virá buscar erra menos que mandar um motoboy
 * inexistente. Função pura: sem Prisma, sem I/O.
 */

/** Prefixo do produto de taxa de entrega — mesma convenção do resto do sistema. */
const PREFIXO_TAXA = "taxa de entrega";

export function vendaEhEntrega(venda: {
  /** Nomes dos produtos/combos da venda (ordem irrelevante). */
  itemNames: (string | null | undefined)[];
  /** Observações da venda, como digitadas/geradas no atendimento. */
  notes?: string | null;
}): boolean {
  const temTaxa = venda.itemNames.some(
    (n) => (n ?? "").trim().toLowerCase().startsWith(PREFIXO_TAXA),
  );
  if (temTaxa) return true;

  return (venda.notes ?? "")
    .split("\n")
    .some((linha) => /^\s*endereço:/i.test(linha));
}

/**
 * Texto do aviso de "pedido pronto" da venda pura. Retirada segue como sempre;
 * entrega para de mandar o cliente buscar na loja e informa que a moto foi chamada.
 */
export function mensagemPedidoPronto(i: {
  numero: number;
  cliente: string;
  ehEntrega: boolean;
  /** Link de acompanhamento, quando o domínio público está configurado. */
  tracking?: string | null;
}): string {
  const fim = i.tracking ? ` ${i.tracking}` : "";
  return i.ehEntrega
    ? `Pedido #${i.numero} *pronto* 🍗 ${i.cliente}! Já chamamos a moto pra levar até você 🛵${fim}`
    : `Pedido #${i.numero} *pronto* 🍗 ${i.cliente}, pode buscar!${fim}`;
}
