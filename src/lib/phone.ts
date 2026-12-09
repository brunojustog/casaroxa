/**
 * Telefone fixo da loja (`Settings.phoneNumber`).
 *
 * Diferente do WhatsApp, que é cadastrado em dígitos com DDI (`5514999999999`),
 * o fixo é digitado como o cliente lê: `(14) 3323-1012`. Então faltam os dois
 * dígitos do país, e cada lugar que monta um `tel:` ou um dado estruturado
 * precisaria repetir essa conta — por isso a regra vive aqui, uma vez só.
 */

/**
 * Normaliza um telefone brasileiro para E.164 (`+5514...`).
 *
 * - 10 ou 11 dígitos = DDD + número, sem país → recebe o `55`.
 * - 12 ou 13 dígitos = já vem com o `55` → passa direto.
 * - Qualquer outro tamanho é erro de digitação e devolve `null`, para não
 *   publicar telefone inválido nem gerar um link `tel:` que não completa.
 */
export function toE164BR(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (digits.length === 10 || digits.length === 11) return `+55${digits}`;
  if (digits.length === 12 || digits.length === 13) return `+${digits}`;
  return null;
}

/** Link `tel:` pronto para `href`, ou `null` quando o número não serve. */
export function telLink(raw: string | null | undefined): string | null {
  const e164 = toE164BR(raw);
  return e164 ? `tel:${e164}` : null;
}
