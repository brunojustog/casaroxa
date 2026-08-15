import { z } from "zod";

/** Acréscimo de um combo (ex.: "+1 Frango Assado" +R$54,90). */
export const comboAddonSchema = z.object({
  name: z.string().trim().min(1, "Dê um nome ao acréscimo").max(80),
  /** Preço somado por unidade (o que o cliente paga a mais). */
  priceDelta: z.coerce
    .number({ invalid_type_error: "Preço inválido" })
    .min(0, "Preço não pode ser negativo")
    .max(99_999),
  /** Produto consumido por unidade (baixa de estoque + custo). Opcional. */
  productId: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v && v.length > 0 ? v : null)),
  /** Quantidade do produto por unidade de acréscimo (ex.: 1 frango). */
  quantity: z.coerce.number().positive("Quantidade inválida").max(9_999).default(1),
  /** Máximo que o cliente pode somar. */
  maxQty: z.coerce.number().int().min(1).max(50).default(5),
  active: z.coerce.boolean().default(true),
});

export type ComboAddonInput = z.input<typeof comboAddonSchema>;
export type ComboAddonData = z.output<typeof comboAddonSchema>;
