import { z } from "zod";

/**
 * Lançamento de gasto de mídia.
 *
 * Campanha e unidade do resultado são texto livre — o Bruno cria campanha nova sem
 * precisar de deploy —, mas normalizados aqui: `trim` + maiúsculas. Sem isso "Marmitas",
 * "MARMITAS" e "marmitas " viram três linhas na tabela do painel, e o unique
 * (date, platform, campaign) não segura duplicata.
 */

const normalizar = (v: string) =>
  v
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();

export const marketingPlatformSchema = z.enum(["META", "GOOGLE", "OUTRO"]);

export const marketingSpendSchema = z.object({
  id: z.string().min(1).optional(),
  /** "YYYY-MM-DD" — o dia do gasto, como o Meta reporta. */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use uma data no formato dia/mês/ano."),
  platform: marketingPlatformSchema.default("META"),
  campaign: z
    .string()
    .min(2, "Dê um nome à campanha.")
    .max(60, "Nome de campanha muito longo.")
    .transform(normalizar),
  spend: z
    .number({ invalid_type_error: "Informe quanto foi gasto." })
    .nonnegative("O gasto não pode ser negativo.")
    .max(1_000_000, "Valor acima do esperado — confira."),
  results: z
    .number()
    .int("Resultados é um número inteiro.")
    .nonnegative("Resultados não pode ser negativo.")
    .max(10_000_000)
    .nullable()
    .optional(),
  resultType: z
    .string()
    .max(30)
    .transform(normalizar)
    .nullable()
    .optional(),
  notes: z.string().max(500).nullable().optional(),
});

export type MarketingSpendInput = z.infer<typeof marketingSpendSchema>;

export const removerGastoSchema = z.object({ id: z.string().min(1) });
