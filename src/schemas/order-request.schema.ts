import { z } from "zod";
import { isDeliverableCep, DELIVERY_AREA_LABEL } from "@/lib/delivery-area";

const requiredString = (field: string, max = 200) =>
  z
    .preprocess(
      (v) => (v == null ? "" : v),
      z.string().trim().min(1, `${field} é obrigatório`).max(max),
    );

const optionalString = (max = 500) =>
  z.preprocess(
    (v) => {
      if (v == null) return null;
      const trimmed = String(v).trim();
      return trimmed.length > 0 ? trimmed : null;
    },
    z.string().max(max).nullable(),
  );

/** Código de cupom: sempre MAIÚSCULO, vazio vira null. Nunca aceita valor/desconto. */
const optionalCouponCode = () =>
  z.preprocess((v) => {
    if (v == null) return null;
    const t = String(v).trim().toUpperCase();
    return t.length > 0 ? t : null;
  }, z.string().max(40).nullable());

export const orderRequestItemSchema = z.object({
  productId: z.string().min(1).optional().nullable(),
  comboId: z.string().min(1).optional().nullable(),
  /// Decimal permitido: produtos por kg aceitam 0,5 (= 500g), por exemplo.
  quantity: z.number().positive().min(0.05).max(200),
  /** Acréscimos escolhidos (só combos). */
  addons: z
    .array(
      z.object({
        addonId: z.string().min(1),
        quantity: z.number().int().min(1).max(20),
      }),
    )
    .optional(),
});

const baseSchema = z
  .object({
    customerName: requiredString("Nome", 120),
    customerPhone: requiredString("Telefone", 40),
    requestedFor: z.coerce.date(),
    /** SEMANAL = assados/congelados (data livre). EMPORIO = atrelada a viagem. */
    kind: z.enum(["SEMANAL", "EMPORIO"]).default("SEMANAL"),
    /** true = agendamento vindo do checkout do cardápio: valida a data contra
     *  os horários da cozinha (Settings.kitchenHours) em vez do leadTime de 48h. */
    kitchenScheduled: z.boolean().optional().default(false),
    /** DATA/ORDERREQUEST-IDEMPOTENCY-01 — chave de idempotência da tentativa de checkout
     *  (UUID client-gen). Replays com a mesma chave retornam a mesma OrderRequest (não duplicam). */
    submissionId: z.string().min(1).max(64).optional(),
    supplyTripId: optionalString(60),
    /** Retirada em ponto parceiro (força deliveryMode PICKUP no servidor). */
    pickupPointId: optionalString(60),
    deliveryMode: z.enum(["PICKUP", "DELIVERY"]),
    cep: optionalString(9),
    address: optionalString(300),
    addressNumber: optionalString(40),
    addressComplement: optionalString(120),
    neighborhood: optionalString(120),
    reference: optionalString(200),
    notes: optionalString(500),
    /** UX-RC1 P3 — INTENÇÃO de cupom (só o código). O desconto é decidido pelo
     *  servidor na aprovação; o cliente nunca manda valor. */
    couponCode: optionalCouponCode().optional(),
    items: z.array(orderRequestItemSchema).max(200).default([]),
    /** Monte seu Combo: combos montados no funil. O SERVIDOR monta as linhas e o preço
     *  (preço de combo) a partir daqui — o cliente não manda preço. */
    monteSeuCombo: z
      .array(
        z.object({
          carneId: z.string().min(1),
          lados: z.object({
            arroz: z.string().min(1).nullable(),
            mandioca: z.string().min(1).nullable(),
            farofa: z.string().min(1).nullable(),
            maionese: z.string().min(1).nullable(),
          }),
        }),
      )
      .max(10)
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (data.items.length === 0 && !(data.monteSeuCombo && data.monteSeuCombo.length > 0)) {
      ctx.addIssue({
        path: ["items"],
        code: z.ZodIssueCode.custom,
        message: "Adicione pelo menos um item.",
      });
    }
    if (data.kind === "EMPORIO" && !data.supplyTripId) {
      ctx.addIssue({
        path: ["supplyTripId"],
        code: z.ZodIssueCode.custom,
        message: "Escolha a viagem em que a encomenda será atendida.",
      });
    }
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
    }
    for (const [i, item] of data.items.entries()) {
      const hasProduct = !!item.productId;
      const hasCombo = !!item.comboId;
      if (hasProduct === hasCombo) {
        ctx.addIssue({
          path: ["items", i],
          code: z.ZodIssueCode.custom,
          message: "Cada item precisa de produto OU combo (não os dois).",
        });
      }
    }
  });

/**
 * Schema usado no fluxo público. Além do base, limita ENTREGA à área atendida
 * (CEP de Jaú). A retirada (inclusive ponto de Lençóis) não é afetada. O admin
 * NÃO passa por essa trava (pode cadastrar entrega pra qualquer lugar).
 */
export const publicOrderRequestSchema = baseSchema.superRefine((data, ctx) => {
  if (data.deliveryMode === "DELIVERY" && !isDeliverableCep(data.cep)) {
    ctx.addIssue({
      path: ["cep"],
      code: z.ZodIssueCode.custom,
      message: `No momento entregamos só em ${DELIVERY_AREA_LABEL}. Informe um CEP de ${DELIVERY_AREA_LABEL} ou escolha Retirada.`,
    });
  }
});

/** Schema usado pelo admin — admin pode criar pra qualquer data (sem leadTime). */
export const adminOrderRequestSchema = baseSchema;

export type PublicOrderRequestData = z.output<typeof publicOrderRequestSchema>;
export type AdminOrderRequestData = z.output<typeof adminOrderRequestSchema>;

export const approveOrderRequestSchema = z.object({
  depositRequiredCents: z
    .number()
    .int()
    .min(0)
    .max(1_000_000_00)
    .optional()
    .nullable(),
  adminNotes: optionalString(500),
  /** Aprovar SEM aplicar o cupom informado pelo cliente — decisão consciente do
   *  operador quando o cupom não vale mais (expirado, esgotado, inativo). */
  ignoreCoupon: z.boolean().optional(),
});
export type ApproveOrderRequestData = z.output<typeof approveOrderRequestSchema>;

export const rejectOrderRequestSchema = z.object({
  rejectionReason: requiredString("Motivo da recusa", 500),
});
export type RejectOrderRequestData = z.output<typeof rejectOrderRequestSchema>;
