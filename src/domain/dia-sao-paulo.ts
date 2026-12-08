/**
 * Dia comercial no fuso da casa — puro, sem Prisma.
 *
 * O banco guarda instantes em UTC. "Dia 13" para o Bruno é o dia 13 em São Paulo, que
 * em UTC vai das 03:00 do dia 13 às 02:59 do dia 14. Agrupar direto pela data UTC joga
 * a venda da noite para o dia seguinte.
 *
 * É a mesma família do bug conhecido do `/relatorios` (`report.service.ts:571`), onde
 * `new Date("2026-09-13")` é lido como UTC e depois normalizado com `setHours` local —
 * em fuso atrás de UTC o intervalo anda um dia para trás. Aqui nada é inferido do fuso
 * da máquina: o fuso é dito por extenso.
 */

export const FUSO_CASA = "America/Sao_Paulo";

const FMT_DIA = new Intl.DateTimeFormat("en-CA", {
  timeZone: FUSO_CASA,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** "2026-09-13" — o dia em que o instante caiu, visto de São Paulo. */
export function chaveDoDiaSP(instante: Date): string {
  return FMT_DIA.format(instante);
}

const FMT_HORA = new Intl.DateTimeFormat("en-GB", {
  timeZone: FUSO_CASA,
  hour: "2-digit",
  hour12: false,
});

/**
 * A hora (0–23) em que o instante caiu, vista de São Paulo.
 *
 * `instante.getHours()` devolveria a hora do fuso da MÁQUINA — no servidor, que roda em
 * UTC, uma retirada marcada pra 16h de São Paulo apareceria como 19h.
 */
export function horaDoDiaSP(instante: Date): number {
  return Number(FMT_HORA.format(instante));
}

/** Quantos minutos São Paulo está atrás de UTC naquele instante (180 fora do horário de verão). */
function offsetMinutosSP(instante: Date): number {
  // Formata o mesmo instante nos dois fusos e mede a diferença: sobrevive a mudança de
  // regra de horário de verão sem tabela fixa.
  const emSP = new Date(instante.toLocaleString("en-US", { timeZone: FUSO_CASA }));
  const emUTC = new Date(instante.toLocaleString("en-US", { timeZone: "UTC" }));
  return Math.round((emUTC.getTime() - emSP.getTime()) / 60000);
}

/**
 * O instante UTC em que começa (00:00) um dia de São Paulo.
 * `dia` é "YYYY-MM-DD" — o que vem de um `<input type="date">`.
 */
export function inicioDoDiaSP(dia: string): Date {
  const m = dia.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error(`Dia inválido: ${dia}`);
  const [, a, mes, d] = m;
  // Primeiro chute em UTC, depois corrige pelo offset real daquela data.
  const chute = new Date(Date.UTC(Number(a), Number(mes) - 1, Number(d), 0, 0, 0, 0));
  const off = offsetMinutosSP(chute);
  return new Date(chute.getTime() + off * 60000);
}

/** O instante UTC logo APÓS o fim do dia de São Paulo (exclusivo). */
export function fimDoDiaSP(dia: string): Date {
  const inicio = inicioDoDiaSP(dia);
  const seguinte = new Date(inicio.getTime() + 26 * 3600_000);
  return inicioDoDiaSP(chaveDoDiaSP(seguinte));
}

/** Intervalo [de, ate) que cobre o mês de São Paulo inteiro. */
export function intervaloDoMesSP(ano: number, mes1a12: number): { de: Date; ate: Date } {
  const primeiro = `${ano}-${String(mes1a12).padStart(2, "0")}-01`;
  const de = inicioDoDiaSP(primeiro);
  const proxAno = mes1a12 === 12 ? ano + 1 : ano;
  const proxMes = mes1a12 === 12 ? 1 : mes1a12 + 1;
  const ate = inicioDoDiaSP(`${proxAno}-${String(proxMes).padStart(2, "0")}-01`);
  return { de, ate };
}

/** Todos os dias "YYYY-MM-DD" do mês, em ordem. */
export function diasDoMes(ano: number, mes1a12: number): string[] {
  const qtd = new Date(Date.UTC(ano, mes1a12, 0)).getUTCDate();
  return Array.from({ length: qtd }, (_, i) =>
    `${ano}-${String(mes1a12).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`,
  );
}

/** 0 = domingo … 6 = sábado, para o dia de São Paulo. */
export function diaDaSemanaSP(dia: string): number {
  // Meio-dia de São Paulo: longe de qualquer fronteira, some o risco de virar o dia.
  return new Date(inicioDoDiaSP(dia).getTime() + 12 * 3600_000).getUTCDay();
}

/**
 * Agrupa os fins de semana do mês: sábado + domingo seguinte.
 *
 * A casa fatura quase tudo no fim de semana, e comparar "fim de semana contra fim de
 * semana" é a leitura que interessa. Um domingo que abre o mês sem o sábado anterior
 * entra sozinho — perder a venda seria pior que a assimetria.
 */
export function fimDeSemanaDoMes(
  ano: number,
  mes1a12: number,
): Array<{ label: string; dias: string[] }> {
  const todos = diasDoMes(ano, mes1a12);
  const grupos: Array<{ label: string; dias: string[] }> = [];
  let atual: string[] = [];

  for (const dia of todos) {
    const dow = diaDaSemanaSP(dia);
    if (dow === 6) {
      if (atual.length) grupos.push({ label: rotulo(atual), dias: atual });
      atual = [dia];
    } else if (dow === 0) {
      atual.push(dia);
      grupos.push({ label: rotulo(atual), dias: atual });
      atual = [];
    }
  }
  if (atual.length) grupos.push({ label: rotulo(atual), dias: atual });
  return grupos;
}

function rotulo(dias: string[]): string {
  const dd = (d: string) => d.slice(8, 10);
  const mm = (d: string) => d.slice(5, 7);
  if (dias.length === 1) return `${dd(dias[0])}/${mm(dias[0])}`;
  const a = dias[0];
  const b = dias[dias.length - 1];
  return mm(a) === mm(b) ? `${dd(a)}–${dd(b)}/${mm(a)}` : `${dd(a)}/${mm(a)}–${dd(b)}/${mm(b)}`;
}
