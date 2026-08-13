import { z } from "zod";

const optionalString = (max = 1000) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v && v.length > 0 ? v : null));

/** Abertura do caixa: fundo de troco com que a gaveta começa o dia. */
export const cashOpenSchema = z.object({
  openingFloat: z.coerce
    .number({ invalid_type_error: "Fundo de troco inválido" })
    .nonnegative("Fundo de troco não pode ser negativo")
    .max(9_999_999),
  notes: optionalString(1000),
});
export type CashOpenInput = z.input<typeof cashOpenSchema>;
export type CashOpenData = z.output<typeof cashOpenSchema>;

/** Movimento manual de dinheiro na gaveta durante o expediente. */
export const cashMovementSchema = z.object({
  type: z.enum(["SANGRIA", "SUPRIMENTO"], {
    errorMap: () => ({ message: "Tipo de movimento inválido" }),
  }),
  amount: z.coerce
    .number({ invalid_type_error: "Valor inválido" })
    .positive("O valor deve ser maior que zero")
    .max(9_999_999),
  reason: z.string().trim().min(1, "Descreva o motivo").max(200),
});
export type CashMovementInput = z.input<typeof cashMovementSchema>;
export type CashMovementData = z.output<typeof cashMovementSchema>;

/** Fechamento: dinheiro fisicamente contado na gaveta. */
export const cashCloseSchema = z.object({
  countedCash: z.coerce
    .number({ invalid_type_error: "Valor contado inválido" })
    .nonnegative("Valor contado não pode ser negativo")
    .max(9_999_999),
  notes: optionalString(1000),
});
export type CashCloseInput = z.input<typeof cashCloseSchema>;
export type CashCloseData = z.output<typeof cashCloseSchema>;
