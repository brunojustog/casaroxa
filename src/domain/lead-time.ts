/**
 * Copy da antecedência mínima de encomenda (P2 — UX-RC1 Slice 0 / 0.1).
 *
 * `Settings.orderLeadTimeHours` é o valor de NEGÓCIO do fluxo de encomenda livre
 * (`/encomenda`): quantas horas à frente a data desejada precisa estar. Hoje é 0
 * em produção — ou seja, **não existe restrição de antecedência nesse fluxo**.
 *
 * Regra desta função (Slice 0.1): a copy só aparece quando a restrição existe
 * de verdade. Com 0 (ou nulo), a tela NÃO inventa antecedência nenhuma — nem
 * "0h", nem "1 hora". Nunca mostrar ao cliente uma restrição que o servidor não
 * aplica.
 *
 * NÃO confundir com `Settings.kitchenCutoffHours` (corte do slot de cozinha,
 * hoje 1 h): aquilo governa os horários do agendamento e é exibido pelos
 * próprios slots disponíveis, não por esta frase.
 */

/** Horas de antecedência realmente exigidas (0 = nenhuma). */
export function leadTimeHours(hours: number | null | undefined): number {
  const n = typeof hours === "number" && Number.isFinite(hours) ? Math.trunc(hours) : 0;
  return n > 0 ? n : 0;
}

/** "pelo menos 1 hora" · "pelo menos 3 horas" — null quando não há exigência. */
export function leadTimeMinimumText(hours: number | null | undefined): string | null {
  const h = leadTimeHours(hours);
  if (h === 0) return null;
  return h === 1 ? "pelo menos 1 hora" : `pelo menos ${h} horas`;
}

/** Frase completa do cabeçalho e do hint do campo de data — null = não exibir. */
export function leadTimeNotice(hours: number | null | undefined): string | null {
  const texto = leadTimeMinimumText(hours);
  return texto ? `Pedido com ${texto} de antecedência.` : null;
}
