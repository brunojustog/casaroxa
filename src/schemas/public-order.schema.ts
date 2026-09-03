import { z } from "zod";
import { isDeliverableCep, DELIVERY_AREA_LABEL } from "@/lib/delivery-area";

const requiredString = (field: string, max = 200) =>
  z.string().trim().min(1, `${field} é obrigatório`).max(max);

const optionalString = (max = 500) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v && v.length > 0 ? v : null));

export const orderAddonSchema = z.object({
  addonId: z.string().min(1),
  quantity: z.number().int().min(1).max(20),
});

export const publicOrderItemSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["PRODUTO", "COMBO"]),
  quantity: z.number().int().min(1).max(50),
  /** Acréscimos escolhidos (só combos). */
  addons: z.array(orderAddonSchema).optional(),
});

export const publicOrderSchema = z
  .object({
    customerName: requiredString("Nome", 120),
    customerPhone: requiredString("Telefone", 40),
    deliveryMode: z.enum(["PICKUP", "DELIVERY"]),
    cep: optionalString(9),
    address: optionalString(300),
    addressNumber: optionalString(40),
    addressComplement: optionalString(120),
    neighborhood: optionalString(120),
    reference: optionalString(200),
    paymentHint: optionalString(60),
    notes: optionalString(500),
    /** Código de cupom (opcional). Validado server-side em public-order.service. */
    couponCode: optionalString(40),
    items: z.array(publicOrderItemSchema).min(1, "Carrinho vazio"),
    /** DATA/SALE-SUBMISSION-IDEMPOTENCY-01 — chave de idempotência da tentativa de checkout
     *  (UUID client-gen). Replays com a mesma chave retornam a mesma Sale (não duplicam). */
    submissionId: z.string().min(1).max(64).optional(),
    /** Pré-venda: se carrinho for de evento, ID do evento + janela escolhida. */
    salesEventId: z.string().min(1).optional().nullable(),
    salesEventWindowId: z.string().min(1).optional().nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.deliveryMode === "DELIVERY") {
      if (!data.address) {
        ctx.addIssue({
          path: ["address"],
          code: z.ZodIssueCode.custom,
          message: "Endereço é obrigatório para delivery",
        });
      }
      if (!data.neighborhood) {
        ctx.addIssue({
          path: ["neighborhood"],
          code: z.ZodIssueCode.custom,
          message: "Bairro é obrigatório para delivery",
        });
      }
      if (!isDeliverableCep(data.cep)) {
        ctx.addIssue({
          path: ["cep"],
          code: z.ZodIssueCode.custom,
          message: `No momento entregamos só em ${DELIVERY_AREA_LABEL}. Informe um CEP de ${DELIVERY_AREA_LABEL} ou escolha Retirada.`,
        });
      }
    }
  });

export type PublicOrderInput = z.input<typeof publicOrderSchema>;
export type PublicOrderData = z.output<typeof publicOrderSchema>;
