/**
 * Montagem do payload do CHECKOUT AGENDADO (carrinho com item de cozinha →
 * `POST /api/public/order-request`). Função pura, extraída do `CheckoutClient`
 * pra ficar testável (P3 — UX-RC1 Slice 0).
 *
 * O servidor continua sendo a autoridade de preço, disponibilidade e validação:
 * aqui só se decide O QUE É ENVIADO.
 */

/** `notes` no schema público tem limite de 500 chars. */
export const NOTES_MAX = 500;

/**
 * Cupom no caminho AGENDADO (P3).
 *
 * `OrderRequest` não tem colunas de cupom (só `Sale` tem: couponId/couponCode/
 * couponDiscount) — persistir o cupom na encomenda exigiria migration, fora do
 * escopo deste slice. Até lá, a INTENÇÃO do cliente viaja na observação, que sai
 * na fila de `/encomendas` e na comanda: quem aprova vê o cupom e lança o
 * desconto na venda. O desconto continua sendo decidido pelo servidor (validade,
 * aplicabilidade, uso) — nunca pelo client.
 */
export function appendCouponIntent(
  notes: string,
  couponCode: string | null | undefined,
): string {
  const code = (couponCode ?? "").trim().toUpperCase();
  const base = (notes ?? "").trim();
  if (!code) return base;
  const marca = `[Cupom ${code}] cliente aplicou no site — conferir e lançar na confirmação.`;
  if (!base) return marca.slice(0, NOTES_MAX);
  // A marca do cupom é a parte que não pode sumir: se estourar o limite do
  // schema, quem é truncada é a observação do cliente.
  const sobra = NOTES_MAX - marca.length - 1;
  const obs = sobra > 0 ? base.slice(0, sobra) : "";
  return obs ? `${obs}
${marca}` : marca.slice(0, NOTES_MAX);
}

export type CheckoutCartLine = {
  id: string;
  kind: "PRODUTO" | "COMBO";
  quantity: number;
  addons?: Array<{ addonId: string; quantity: number }>;
};

export type ScheduledOrderRequestInput = {
  customerName: string;
  customerPhone: string;
  submissionId: string;
  /** Slot escolhido (ISO com offset de SP). */
  requestedFor: string;
  deliveryMode: "PICKUP" | "DELIVERY";
  cep: string;
  address: string;
  addressNumber: string;
  addressComplement: string;
  neighborhood: string;
  reference: string;
  notes: string;
  /** Cupom que o cliente aplicou no checkout (null = nenhum). */
  couponCode: string | null;
  items: CheckoutCartLine[];
};

export function buildScheduledOrderRequestPayload(input: ScheduledOrderRequestInput) {
  const isDelivery = input.deliveryMode === "DELIVERY";
  return {
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    submissionId: input.submissionId,
    requestedFor: input.requestedFor,
    kind: "SEMANAL" as const,
    kitchenScheduled: true as const,
    deliveryMode: input.deliveryMode,
    cep: isDelivery ? input.cep : undefined,
    address: isDelivery ? input.address : undefined,
    addressNumber: isDelivery ? input.addressNumber : undefined,
    addressComplement: isDelivery ? input.addressComplement : undefined,
    neighborhood: isDelivery ? input.neighborhood : undefined,
    reference: isDelivery ? input.reference : undefined,
    notes: appendCouponIntent(input.notes, input.couponCode),
    items: input.items.map((i) => ({
      productId: i.kind === "PRODUTO" ? i.id : undefined,
      comboId: i.kind === "COMBO" ? i.id : undefined,
      quantity: i.quantity,
      addons: i.addons?.filter((a) => a.quantity > 0).map((a) => ({ addonId: a.addonId, quantity: a.quantity })),
    })),
  };
}
