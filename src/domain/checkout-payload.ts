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
 * Cupom no caminho AGENDADO (P3 — estrutural no Slice 0.1).
 *
 * O código do cupom viaja em campo próprio (`couponCode`) e é persistido em
 * `OrderRequest.requestedCouponCode`. O desconto NÃO vem do navegador: o
 * servidor valida e consome o cupom na aprovação (applyCouponInTransaction /
 * DATA-005) e grava os fatos na Sale. A observação do cliente voltou a ser só
 * a observação do cliente — nenhum fluxo lê cupom de `notes`.
 */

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
    notes: input.notes.trim(),
    // Só o CÓDIGO: validade, aplicabilidade e desconto são decididos no servidor.
    couponCode: input.couponCode ? input.couponCode.trim().toUpperCase() : undefined,
    items: input.items.map((i) => ({
      productId: i.kind === "PRODUTO" ? i.id : undefined,
      comboId: i.kind === "COMBO" ? i.id : undefined,
      quantity: i.quantity,
      addons: i.addons?.filter((a) => a.quantity > 0).map((a) => ({ addonId: a.addonId, quantity: a.quantity })),
    })),
  };
}
