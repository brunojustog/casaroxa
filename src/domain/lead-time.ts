/**
 * Copy da antecedência mínima de encomenda (P2 — UX-RC1 Slice 0).
 *
 * `Settings.orderLeadTimeHours` é o valor de NEGÓCIO (hoje 0 em produção, porque o
 * Bruno quer aceitar pedido pro mesmo dia — os combos de domingo já saem pré-prontos).
 * O bug era de APRESENTAÇÃO: a UI interpolava o número cru e renderizava
 * "pelo menos 0h de antecedência", que não quer dizer nada pro cliente.
 *
 * Invariante desta função: NUNCA renderizar "0h". Quando não há antecedência
 * configurada, o piso de exibição é 1 hora — que é a antecedência real de operação
 * (`Settings.kitchenCutoffHours = 1`, "30 min a 1h" na fala do Bruno). Ela só formata:
 * não altera nenhuma regra, nem o valor gravado, nem a validação do servidor.
 */

/** Piso de exibição: abaixo disso a frase não informa nada ao cliente. */
export const LEAD_TIME_DISPLAY_FLOOR_HOURS = 1;

/** Horas usadas na COPY (nunca 0, nunca fracionária, nunca negativa). */
export function leadTimeDisplayHours(hours: number | null | undefined): number {
  const n = typeof hours === "number" && Number.isFinite(hours) ? Math.trunc(hours) : 0;
  return Math.max(LEAD_TIME_DISPLAY_FLOOR_HOURS, n);
}

/** "pelo menos 1 hora" · "pelo menos 3 horas" — sem o "de antecedência". */
export function leadTimeMinimumText(hours: number | null | undefined): string {
  const h = leadTimeDisplayHours(hours);
  return h === 1 ? "pelo menos 1 hora" : `pelo menos ${h} horas`;
}

/** Frase completa usada no cabeçalho e no hint do campo de data. */
export function leadTimeNotice(hours: number | null | undefined): string {
  return `Pedido com ${leadTimeMinimumText(hours)} de antecedência.`;
}
