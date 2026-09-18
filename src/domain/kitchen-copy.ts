import type { DayKey } from "@/lib/kitchen-schedule";

/**
 * Copy dos dias de cozinha (P9 — UX-RC1 Slice 0).
 *
 * Antes, os funis diziam "sábado" na mão ("Pra qual sábado?", "Escolher o sábado
 * e finalizar"). O dia real vem de `Product.availableDays` × `Settings.kitchenHours`:
 * se o Bruno liberar marmita no domingo, a tela precisa acompanhar sozinha.
 */

export const NOME_DIA: Record<DayKey, string> = {
  DOM: "domingo",
  SEG: "segunda",
  TER: "terça",
  QUA: "quarta",
  QUI: "quinta",
  SEX: "sexta",
  SAB: "sábado",
};

/** Ordem de exibição: o fim de semana primeiro (é quando a cozinha roda). */
export const ORDEM_DIAS: DayKey[] = ["SAB", "DOM", "SEG", "TER", "QUA", "QUI", "SEX"];

/**
 * Como chamar o dia na tela: o nome do dia quando o item só sai num dia da
 * semana ("sábado"), ou o genérico "dia" quando sai em mais de um.
 */
export function diaLabel(dias: DayKey[]): string {
  return dias.length === 1 ? NOME_DIA[dias[0]] : "dia";
}

/**
 * Dias em que TODOS os itens dados podem sair: interseção de `Product.availableDays`
 * (null = qualquer dia) com os dias em que a cozinha funciona. Fonte única da
 * disponibilidade que as vitrines exibem — nada de dia escrito na mão.
 */
export function diasDisponiveis(
  horariosDaCozinha: Partial<Record<DayKey, unknown>>,
  itens: Array<{ availableDays: string | null }>,
): DayKey[] {
  return ORDEM_DIAS.filter((d) => {
    if (!horariosDaCozinha[d]) return false;
    return itens.every(
      (i) => !i.availableDays || i.availableDays.split(",").map((x) => x.trim().toUpperCase()).includes(d),
    );
  });
}

/** Frase factual de disponibilidade ("Sai sábado", "Sai sábado e domingo"). */
export function avisoDeDias(dias: DayKey[]): string {
  if (dias.length === 0) return "Sem dia de cozinha disponível no momento.";
  return `Sai ${dias.map((d) => NOME_DIA[d]).join(" e ")}`;
}
