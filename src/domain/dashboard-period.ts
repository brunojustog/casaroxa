/**
 * Período do painel da Visão Geral — puro, sem Prisma.
 *
 * O painel antigo misturava janelas: um card dizia "faturamento real (30d)" e o outro
 * "resultado do mês", com números que não fechavam entre si. Aqui o período é UM só,
 * escolhido pelo operador, e vale para a página inteira.
 *
 * As fronteiras de dia seguem o MESMO cálculo do `/resultado` (hora local do servidor,
 * que roda em UTC), de propósito: se as duas páginas divergissem, o operador teria dois
 * números certos e nenhuma forma de saber qual olhar.
 */

export type PeriodoKey = "7d" | "30d" | "mes" | "custom";

export const PERIODOS: ReadonlyArray<{ key: PeriodoKey; nome: string }> = [
  { key: "7d", nome: "7 dias" },
  { key: "30d", nome: "30 dias" },
  { key: "mes", nome: "Este mês" },
  { key: "custom", nome: "Personalizado" },
] as const;

export type PeriodoResolvido = {
  key: PeriodoKey;
  from: Date;
  to: Date;
  /** Dias cobertos, sempre ≥ 1. */
  dias: number;
  /** true só quando o período é o mês corrente — muda como o alvo é lido. */
  mesCorrente: boolean;
};

function inicioDoDia(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function fimDoDia(d: Date): Date {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}

function inicioDoMes(d: Date): Date {
  return inicioDoDia(new Date(d.getFullYear(), d.getMonth(), 1));
}

function fimDoMes(d: Date): Date {
  return fimDoDia(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

/**
 * `YYYY-MM-DD` do `<input type="date">` como data LOCAL.
 *
 * `new Date("2026-09-06")` é lido como UTC; combinado com `setHours` local, isso anda um
 * dia para trás em qualquer fuso atrás de UTC — o operador pedia 06 a 13 e recebia 05 a 12.
 * Apareceu ao testar o filtro personalizado na máquina do Bruno (America/Sao_Paulo).
 */
function dataLocal(raw: string | null | undefined): Date | null {
  const m = (raw ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const [, a, mes, d] = m;
  const data = new Date(Number(a), Number(mes) - 1, Number(d));
  return Number.isNaN(data.getTime()) ? null : data;
}

function contarDias(from: Date, to: Date): number {
  const ms = to.getTime() - from.getTime();
  return Math.max(1, Math.round(ms / 86_400_000));
}

/** `?periodo=` vindo da URL. Qualquer coisa que não reconheço vira o mês corrente. */
export function lerPeriodoKey(raw: string | undefined | null): PeriodoKey {
  const k = (raw ?? "").trim().toLowerCase();
  return k === "7d" || k === "30d" || k === "custom" ? k : "mes";
}

/**
 * Resolve a janela. `custom` exige as duas datas e, sem elas (ou com data inválida,
 * ou invertida), cai no mês corrente em vez de devolver um intervalo sem sentido.
 */
export function resolverPeriodo(
  key: PeriodoKey,
  agora: Date,
  custom?: { de?: string | null; ate?: string | null },
): PeriodoResolvido {
  if (key === "7d" || key === "30d") {
    const dias = key === "7d" ? 7 : 30;
    const to = fimDoDia(agora);
    const from = inicioDoDia(new Date(agora.getTime() - (dias - 1) * 86_400_000));
    return { key, from, to, dias, mesCorrente: false };
  }

  if (key === "custom") {
    const de = dataLocal(custom?.de);
    const ate = dataLocal(custom?.ate);
    if (de && ate && de.getTime() <= ate.getTime()) {
      const from = inicioDoDia(de);
      const to = fimDoDia(ate);
      return { key, from, to, dias: contarDias(from, to), mesCorrente: false };
    }
    // sem intervalo utilizável: melhor mostrar o mês do que um período vazio
  }

  const from = inicioDoMes(agora);
  const to = fimDoMes(agora);
  return { key: "mes", from, to, dias: contarDias(from, to), mesCorrente: true };
}

/**
 * Alvo comparável ao período.
 *
 * "Este mês" usa o alvo mensal cheio — é progresso rumo ao mês. Janela móvel e
 * personalizado usam o alvo rateado por dia, senão comparar 7 dias com um alvo de
 * 30 diria que o mês está péssimo todo santo dia.
 */
export function alvoDoPeriodo(alvoMensal: number, p: PeriodoResolvido): number {
  if (!Number.isFinite(alvoMensal) || alvoMensal <= 0) return 0;
  if (p.mesCorrente) return alvoMensal;
  return (alvoMensal / 30) * p.dias;
}

/** Quanto do alvo já entrou, em %. Sem alvo definido, não há percentual a mostrar. */
export function pctDoAlvo(receita: number, alvo: number): number | null {
  if (!Number.isFinite(alvo) || alvo <= 0) return null;
  return Math.round((receita / alvo) * 1000) / 10;
}

/**
 * Quanto ainda falta faturar, no período, para a margem cobrir o custo fixo.
 *
 * É a pergunta que o dono faz de verdade: "quanto preciso vender para não sair no
 * vermelho?". Devolve 0 quando já cobriu, e null quando o CMV ainda não é conhecido
 * (sem venda não há margem para projetar).
 */
export function faltaParaBreakEven(
  custoFixoDoPeriodo: number,
  receita: number,
  cmvFracao: number,
): number | null {
  // FRAÇÃO, não percentual: 0,49 = 49%. É a convenção do projeto (targetCmv, DrePeriod.cmvPct)
  // e a conversão para percentual acontece só na hora de exibir.
  if (!Number.isFinite(cmvFracao) || cmvFracao <= 0 || cmvFracao >= 1) return null;
  const margem = 1 - cmvFracao;
  const necessario = custoFixoDoPeriodo / margem;
  return Math.max(0, Math.round((necessario - receita) * 100) / 100);
}

/**
 * Projeção linear de fechamento do mês, a partir do que já entrou.
 *
 * Só faz sentido no mês corrente e depois de pelo menos um dia cheio. É uma conta
 * simples e declarada como tal — não pondera fim de semana, que é onde a casa fatura.
 */
export function projecaoDoMes(
  receita: number,
  agora: Date,
  p: PeriodoResolvido,
): number | null {
  if (!p.mesCorrente || receita <= 0) return null;
  const diaAtual = agora.getDate();
  if (diaAtual < 2) return null;
  return Math.round((receita / diaAtual) * p.dias * 100) / 100;
}
