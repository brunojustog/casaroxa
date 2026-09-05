/**
 * Bucketing "dia operacional" no fuso America/Sao_Paulo (B1 / doc 91). Usa o MESMO
 * offset fixo -03:00 já adotado em kitchen-schedule.ts (Brasil sem DST desde 2019).
 * NÃO depende do fuso da máquina/container (não usa getHours/setHours locais).
 * Puro/testável; NÃO altera armazenamento (timestamps continuam UTC no banco).
 */
const SP_OFFSET_MS = -3 * 60 * 60 * 1000; // -03:00

function spWall(d: Date): { y: number; m: number; day: number } {
  const local = new Date(d.getTime() + SP_OFFSET_MS); // desloca p/ ler hora-de-parede SP via getters UTC
  return { y: local.getUTCFullYear(), m: local.getUTCMonth(), day: local.getUTCDate() };
}

/** Instante UTC da meia-noite SP do dia que contém `d`. */
export function spDayStart(d: Date): Date {
  const { y, m, day } = spWall(d);
  return new Date(Date.UTC(y, m, day, 0, 0, 0, 0) - SP_OFFSET_MS);
}
/** Instante UTC do fim do dia SP (início do dia seguinte). */
export function spDayEnd(d: Date): Date {
  return new Date(spDayStart(d).getTime() + 24 * 60 * 60 * 1000);
}

/** Chave estável "YYYY-MM-DD" do dia SP que contém `d` (para agrupar a Agenda por dia). */
export function spDayKey(d: Date): string {
  const { y, m, day } = spWall(d);
  return `${y.toString().padStart(4, "0")}-${(m + 1).toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}`;
}

/** Minutos desde a meia-noite SP (0 = meia-noite exata → "sem horário definido"). */
export function spWallMinutes(d: Date): number {
  const local = new Date(d.getTime() + SP_OFFSET_MS);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}

export type DayBucket = "today" | "future" | "history";

/**
 * Classifica `ref` (data de referência do pedido) contra o dia SP de `now`.
 * Regra p/ pedidos sem `fulfillmentAt` (balcão/PDV imediato): o chamador passa
 * `fulfillmentAt ?? createdAt` — pedido imediato pertence ao dia em que foi criado.
 */
export function dayBucket(ref: Date, now: Date): DayBucket {
  const start = spDayStart(now);
  const end = spDayEnd(now);
  if (ref.getTime() < start.getTime()) return "history";
  if (ref.getTime() >= end.getTime()) return "future";
  return "today";
}
