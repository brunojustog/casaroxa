/**
 * Visão Geral — os números do período escolhido.
 *
 * Deliberadamente SEPARADO de `dashboard.service.ts`: aquele carrega o catálogo inteiro
 * (ingredientes, produtos, combos) para alimentar alertas e gráficos, e nada disso é
 * necessário para responder "como está o mês". Aqui só entram consultas escopadas pelo
 * período.
 *
 * A aritmética financeira (receita, CMV, margem, custo fixo, resultado) NÃO é refeita:
 * vem de `getDreForPeriod`, a mesma primitiva do `/resultado`. Duas contas de resultado
 * seria uma a mais.
 */
import { SaleStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getDreForPeriod, type DrePeriod } from "./financial.service";
import type { PeriodoResolvido } from "@/domain/dashboard-period";

/** Teto de faturamento do MEI. Estourar tem consequência fiscal — por isso está no painel. */
export const TETO_MEI_ANUAL = 81_000;

export type OrigemVenda = {
  /** Valor do enum `SaleSource`. */
  source: string;
  rotulo: string;
  vendas: number;
  receita: number;
};

export type DiaDaSemana = {
  /** 0 = domingo. */
  dow: number;
  rotulo: string;
  receita: number;
  vendas: number;
};

export type OverviewPeriodo = {
  dre: DrePeriod;
  origens: OrigemVenda[];
  dias: DiaDaSemana[];
  mei: { acumulado: number; teto: number; pct: number };
};

const ROTULO_ORIGEM: Record<string, string> = {
  LOJA: "Loja",
  WHATSAPP: "WhatsApp",
  SITE: "Site",
  IFOOD: "iFood",
  OUTRO: "Outro",
};

/** Ordem fixa, para o card não dançar entre um período e outro. */
const ORDEM_ORIGEM = ["WHATSAPP", "LOJA", "SITE", "IFOOD", "OUTRO"] as const;

const ROTULO_DIA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"] as const;

async function origensDoPeriodo(from: Date, to: Date): Promise<OrigemVenda[]> {
  const linhas = await prisma.sale.groupBy({
    by: ["source"],
    where: { status: SaleStatus.CONCLUIDA, occurredAt: { gte: from, lte: to } },
    _count: { _all: true },
    _sum: { totalRevenue: true },
  });

  const porSource = new Map(
    linhas.map((l) => [
      String(l.source),
      { vendas: l._count._all, receita: Number(l._sum.totalRevenue ?? 0) },
    ]),
  );

  // Canal sem venda aparece zerado de propósito: "Site: nenhuma venda" é informação,
  // some da tela seria esconder o problema.
  return ORDEM_ORIGEM.map((s) => {
    const v = porSource.get(s);
    return {
      source: s,
      rotulo: ROTULO_ORIGEM[s] ?? s,
      vendas: v?.vendas ?? 0,
      receita: v?.receita ?? 0,
    };
  });
}

async function diasDoPeriodo(from: Date, to: Date): Promise<DiaDaSemana[]> {
  const vendas = await prisma.sale.findMany({
    where: { status: SaleStatus.CONCLUIDA, occurredAt: { gte: from, lte: to } },
    select: { occurredAt: true, totalRevenue: true },
  });

  const acc = ROTULO_DIA.map((rotulo, dow) => ({ dow, rotulo, receita: 0, vendas: 0 }));
  for (const v of vendas) {
    const d = acc[v.occurredAt.getDay()];
    d.receita += Number(v.totalRevenue);
    d.vendas += 1;
  }
  return acc;
}

async function faturamentoDoAno(agora: Date): Promise<number> {
  const inicio = new Date(agora.getFullYear(), 0, 1);
  inicio.setHours(0, 0, 0, 0);
  const r = await prisma.sale.aggregate({
    where: { status: SaleStatus.CONCLUIDA, occurredAt: { gte: inicio } },
    _sum: { totalRevenue: true },
  });
  return Number(r._sum.totalRevenue ?? 0);
}

export async function getOverviewPeriodo(
  periodo: PeriodoResolvido,
  agora: Date = new Date(),
): Promise<OverviewPeriodo> {
  const [dre, origens, dias, acumuladoAno] = await Promise.all([
    getDreForPeriod(periodo.from, periodo.to),
    origensDoPeriodo(periodo.from, periodo.to),
    diasDoPeriodo(periodo.from, periodo.to),
    faturamentoDoAno(agora),
  ]);

  return {
    dre,
    origens,
    dias,
    mei: {
      acumulado: acumuladoAno,
      teto: TETO_MEI_ANUAL,
      pct: Math.round((acumuladoAno / TETO_MEI_ANUAL) * 1000) / 10,
    },
  };
}
