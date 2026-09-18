/**
 * Envio dos funis guiados → `POST /api/public/order-request` (SLICE A do UX-RC1).
 *
 * Funções PURAS: montam a observação da cozinha, a assinatura de idempotência e
 * o corpo do POST. O servidor continua autoridade de preço, disponibilidade,
 * horário e validação — aqui só se decide o que é enviado.
 */

import { normalizeCep } from "@/lib/delivery-area";
import { NOTES_MAX } from "./checkout-payload";

export type BuilderClienteDados = {
  nome: string;
  telefone: string;
  deliveryMode: "PICKUP" | "DELIVERY";
  cep: string;
  rua: string;
  numero: string;
  bairro: string;
  complemento: string;
  referencia: string;
  obs: string;
};

export type BuilderItemLinha = { productId: string; comboId: null; quantity: number };

export type BuilderComboMontado = {
  carneId: string;
  lados: Record<string, string | null>;
};

export type BuilderEnvioInput = {
  cliente: BuilderClienteDados;
  /** Slot de cozinha escolhido (ISO com offset de SP). */
  slot: string;
  submissionId: string;
  notes: string;
  items: BuilderItemLinha[];
  /** Só o Monte seu Combo: o servidor monta as linhas e o preço de combo. */
  monteSeuCombo?: BuilderComboMontado[];
};

/**
 * Observação que sai na fila de `/encomendas` e na comanda da cozinha.
 * Formato preservado do que já roda em produção:
 *   "[Monte seu Combo] Combo Costela: ... — Extras: 1× Pudim — Obs: ..."
 */
export function montarNotes(input: {
  prefixo: string;
  partes: string[];
  extrasLabel?: string;
  extras?: string | null;
  obs?: string | null;
}): string {
  const extras = input.extras?.trim() ? `${input.extrasLabel ?? "Extras"}: ${input.extras.trim()}` : null;
  const obs = input.obs?.trim() ? `Obs: ${input.obs.trim()}` : null;
  return [`[${input.prefixo}] ${input.partes.join(" | ")}`, extras, obs]
    .filter(Boolean)
    .join(" — ")
    .slice(0, NOTES_MAX);
}

/**
 * Assinatura da TENTATIVA de envio (DATA/ORDERREQUEST-IDEMPOTENCY-01): estável
 * para retries do mesmo pedido, muda quando o cliente muda algo material.
 */
export function assinaturaEnvio(input: Omit<BuilderEnvioInput, "submissionId">): string {
  const { cliente } = input;
  return JSON.stringify({
    monteSeuCombo: input.monteSeuCombo ?? null,
    items: input.items,
    notes: input.notes,
    nome: cliente.nome,
    telefone: cliente.telefone,
    slot: input.slot,
    deliveryMode: cliente.deliveryMode,
    cep: cliente.deliveryMode === "DELIVERY" ? normalizeCep(cliente.cep) : null,
    rua: cliente.rua,
    numero: cliente.numero,
    bairro: cliente.bairro,
  });
}

export function buildBuilderOrderRequestPayload(input: BuilderEnvioInput) {
  const { cliente } = input;
  const isDelivery = cliente.deliveryMode === "DELIVERY";
  return {
    customerName: cliente.nome,
    customerPhone: cliente.telefone,
    submissionId: input.submissionId,
    requestedFor: input.slot,
    kind: "SEMANAL" as const,
    kitchenScheduled: true as const,
    deliveryMode: cliente.deliveryMode,
    cep: isDelivery ? normalizeCep(cliente.cep) : undefined,
    address: isDelivery ? cliente.rua : undefined,
    addressNumber: isDelivery ? cliente.numero : undefined,
    addressComplement: isDelivery ? cliente.complemento : undefined,
    neighborhood: isDelivery ? cliente.bairro : undefined,
    reference: isDelivery ? cliente.referencia : undefined,
    notes: input.notes,
    ...(input.monteSeuCombo ? { monteSeuCombo: input.monteSeuCombo } : {}),
    items: input.items,
  };
}
