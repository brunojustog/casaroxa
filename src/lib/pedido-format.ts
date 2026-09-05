/**
 * Formatação de data/hora para as superfícies de Pedidos/Agenda (B2 / doc 97).
 * Usa Intl com timeZone explícito "America/Sao_Paulo" (correto e independente do
 * fuso da máquina). Client-safe: sem Prisma, sem server. Só apresentação.
 */
const TZ = "America/Sao_Paulo";

const dtShort = new Intl.DateTimeFormat("pt-BR", {
  timeZone: TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
});
const dtFull = new Intl.DateTimeFormat("pt-BR", {
  timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});
const timeOnly = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const dayHeading = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });

/** "05/09 11:30" (data curta + hora, SP). */
export function fmtDateTime(d: Date): string {
  return dtShort.format(d);
}
/** "05/09/2026 11:30" (data completa + hora, SP). */
export function fmtDateTimeFull(d: Date): string {
  return dtFull.format(d);
}
/** "11:30" (só hora, SP). */
export function fmtTime(d: Date): string {
  return timeOnly.format(d);
}
/** dayKey "YYYY-MM-DD" (dia SP) → "Sábado, 5 de setembro". Primeira letra maiúscula. */
export function fmtDayHeading(dayKey: string): string {
  // meia-dia SP evita rollover de data em qualquer direção.
  const d = new Date(`${dayKey}T12:00:00-03:00`);
  const s = dayHeading.format(d).replace(/,\s+/, ", ").replace(" de ", " de ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
