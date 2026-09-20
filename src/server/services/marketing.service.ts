/**
 * Painel de marketing — o mês dia a dia, com o gasto de mídia ao lado da venda.
 *
 * Duas fontes que não se misturam:
 *  - venda: `Sale` concluída, agrupada por dia NO FUSO DA CASA (ver `dia-sao-paulo.ts`).
 *  - mídia: `MarketingSpend`, lançado à mão — não existe integração ainda.
 *
 * Nada aqui toca pagamento, SalePayment ou OnlinePayment.
 *
 * Sobre os canais: `SaleSource.OUTRO` é o que uma encomenda aprovada recebe
 * (`order-request.service.ts`, na criação da Sale). Chamar isso de "Outro" na tela
 * esconderia justamente o canal do site. Aqui vira "Site / encomenda".
 */
import { SaleStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  intervaloDoMesSP,
  diasDoMes,
  diaDaSemanaSP,
  fimDeSemanaDoMes,
  FUSO_CASA,
} from "@/domain/dia-sao-paulo";

export type CanalKey = "whatsapp" | "balcao" | "site";

export const CANAIS: ReadonlyArray<{ key: CanalKey; rotulo: string }> = [
  { key: "whatsapp", rotulo: "WhatsApp" },
  { key: "balcao", rotulo: "Balcão da loja" },
  { key: "site", rotulo: "Site / encomenda" },
] as const;

/**
 * De `SaleSource` para o canal que o Bruno enxerga.
 *
 * OUTRO = encomenda aprovada (o serviço grava assim, hardcoded). SITE = carrinho público.
 * Os dois são "veio pelo site", e separá-los na tela só criaria uma linha que ninguém
 * sabe ler.
 */
function canalDaVenda(source: string): CanalKey {
  if (source === "WHATSAPP") return "whatsapp";
  if (source === "SITE" || source === "OUTRO") return "site";
  return "balcao"; // LOJA, IFOOD e o que mais existir de presencial
}

export type DiaDoMes = {
  dia: string; // YYYY-MM-DD
  numero: number;
  dow: number;
  receita: number;
  vendas: number;
  canceladas: number;
  porCanal: Record<CanalKey, { receita: number; vendas: number }>;
  midia: number;
  resultados: number;
  campanhas: string[];
  futuro: boolean;
};

export type CampanhaDoMes = {
  campaign: string;
  platform: string;
  spend: number;
  results: number;
  resultType: string | null;
  /** Custo por resultado; null quando não houve resultado informado. */
  custoPorResultado: number | null;
};

export type FimDeSemana = {
  label: string;
  dias: string[];
  receita: number;
  vendas: number;
  ticket: number;
  midia: number;
  resultados: number;
  balcao: number;
};

export type PainelMarketing = {
  ano: number;
  mes: number;
  meta: number;
  receita: number;
  vendas: number;
  ticket: number;
  midia: number;
  dias: DiaDoMes[];
  porCanal: Array<{ key: CanalKey; rotulo: string; receita: number; vendas: number }>;
  campanhas: CampanhaDoMes[];
  fins: FimDeSemana[];
};

type LinhaVenda = { dia: string; source: string; receita: number; vendas: number };
type LinhaCancelada = { dia: string; vendas: number };

/**
 * Agrupamento por dia feito no BANCO, com o fuso dito por extenso.
 *
 * `occurredAt` é `timestamp` sem fuso guardando instante UTC, então precisa de dois
 * passos: marcar como UTC e então converter. Um `AT TIME ZONE` só inverteria o sinal —
 * foi o erro que apareceu na apuração de domingo.
 */
async function vendasPorDia(de: Date, ate: Date): Promise<LinhaVenda[]> {
  return prisma.$queryRaw<LinhaVenda[]>`
    SELECT to_char(("occurredAt" AT TIME ZONE 'UTC') AT TIME ZONE ${FUSO_CASA}, 'YYYY-MM-DD') AS dia,
           "source"::text AS source,
           COALESCE(SUM("totalRevenue"), 0)::float8 AS receita,
           COUNT(*)::int AS vendas
      FROM "Sale"
     WHERE "status" = ${SaleStatus.CONCLUIDA}::"SaleStatus"
       AND "occurredAt" >= ${de} AND "occurredAt" < ${ate}
     GROUP BY 1, 2
  `;
}

async function canceladasPorDia(de: Date, ate: Date): Promise<LinhaCancelada[]> {
  return prisma.$queryRaw<LinhaCancelada[]>`
    SELECT to_char(("occurredAt" AT TIME ZONE 'UTC') AT TIME ZONE ${FUSO_CASA}, 'YYYY-MM-DD') AS dia,
           COUNT(*)::int AS vendas
      FROM "Sale"
     WHERE "status" = ${SaleStatus.CANCELADA}::"SaleStatus"
       AND "occurredAt" >= ${de} AND "occurredAt" < ${ate}
     GROUP BY 1
  `;
}

export async function getPainelMarketing(
  ano: number,
  mes: number,
  agora: Date = new Date(),
): Promise<PainelMarketing> {
  const { de, ate } = intervaloDoMesSP(ano, mes);

  const [linhas, canceladas, gastos, settings] = await Promise.all([
    vendasPorDia(de, ate),
    canceladasPorDia(de, ate),
    // `date` é @db.Date: comparar com as bordas do mês em data simples, sem fuso no meio.
    prisma.marketingSpend.findMany({
      where: {
        date: {
          gte: new Date(Date.UTC(ano, mes - 1, 1)),
          lt: new Date(Date.UTC(mes === 12 ? ano + 1 : ano, mes === 12 ? 0 : mes, 1)),
        },
      },
      orderBy: { date: "asc" },
    }),
    prisma.settings.findUnique({
      where: { id: 1 },
      select: { targetOrdersPerWeekend: true, weekendsPerMonth: true, targetAverageTicket: true },
    }),
  ]);

  const hoje = new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO_CASA,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(agora);

  const vazio = () => ({
    whatsapp: { receita: 0, vendas: 0 },
    balcao: { receita: 0, vendas: 0 },
    site: { receita: 0, vendas: 0 },
  });

  const porDia = new Map<string, DiaDoMes>();
  for (const dia of diasDoMes(ano, mes)) {
    porDia.set(dia, {
      dia,
      numero: Number(dia.slice(8, 10)),
      dow: diaDaSemanaSP(dia),
      receita: 0,
      vendas: 0,
      canceladas: 0,
      porCanal: vazio(),
      midia: 0,
      resultados: 0,
      campanhas: [],
      futuro: dia > hoje,
    });
  }

  for (const l of linhas) {
    const d = porDia.get(l.dia);
    if (!d) continue;
    const canal = canalDaVenda(l.source);
    d.receita += l.receita;
    d.vendas += l.vendas;
    d.porCanal[canal].receita += l.receita;
    d.porCanal[canal].vendas += l.vendas;
  }

  for (const c of canceladas) {
    const d = porDia.get(c.dia);
    if (d) d.canceladas += c.vendas;
  }

  for (const g of gastos) {
    const dia = g.date.toISOString().slice(0, 10);
    const d = porDia.get(dia);
    if (!d) continue;
    d.midia += Number(g.spend);
    d.resultados += g.results ?? 0;
    if (!d.campanhas.includes(g.campaign)) d.campanhas.push(g.campaign);
  }

  const dias = [...porDia.values()];
  const receita = dias.reduce((a, d) => a + d.receita, 0);
  const vendas = dias.reduce((a, d) => a + d.vendas, 0);
  const midia = dias.reduce((a, d) => a + d.midia, 0);

  // Mesma meta do sistema (Visão Geral e /resultado leem daqui) — uma meta só.
  const meta =
    Number(settings?.targetOrdersPerWeekend ?? 0) *
    Number(settings?.weekendsPerMonth ?? 0) *
    Number(settings?.targetAverageTicket ?? 0);

  const porCanal = CANAIS.map((c) => ({
    key: c.key,
    rotulo: c.rotulo,
    receita: dias.reduce((a, d) => a + d.porCanal[c.key].receita, 0),
    vendas: dias.reduce((a, d) => a + d.porCanal[c.key].vendas, 0),
  }));

  const porCampanha = new Map<string, CampanhaDoMes>();
  for (const g of gastos) {
    const chave = `${g.platform}|${g.campaign}`;
    const atual = porCampanha.get(chave) ?? {
      campaign: g.campaign,
      platform: String(g.platform),
      spend: 0,
      results: 0,
      resultType: g.resultType,
      custoPorResultado: null,
    };
    atual.spend += Number(g.spend);
    atual.results += g.results ?? 0;
    atual.resultType = atual.resultType ?? g.resultType;
    porCampanha.set(chave, atual);
  }
  const campanhas = [...porCampanha.values()]
    .map((c) => ({ ...c, custoPorResultado: c.results > 0 ? c.spend / c.results : null }))
    .sort((a, b) => b.spend - a.spend);

  const fins: FimDeSemana[] = fimDeSemanaDoMes(ano, mes).map((f) => {
    const doGrupo = f.dias.map((d) => porDia.get(d)).filter(Boolean) as DiaDoMes[];
    const r = doGrupo.reduce((a, d) => a + d.receita, 0);
    const v = doGrupo.reduce((a, d) => a + d.vendas, 0);
    return {
      label: f.label,
      dias: f.dias,
      receita: r,
      vendas: v,
      ticket: v > 0 ? r / v : 0,
      midia: doGrupo.reduce((a, d) => a + d.midia, 0),
      resultados: doGrupo.reduce((a, d) => a + d.resultados, 0),
      balcao: doGrupo.reduce((a, d) => a + d.porCanal.balcao.receita, 0),
    };
  });

  return {
    ano,
    mes,
    meta,
    receita,
    vendas,
    ticket: vendas > 0 ? receita / vendas : 0,
    midia,
    dias,
    porCanal,
    campanhas,
    fins,
  };
}

/** Lançamentos de mídia do mês, para a tela de digitação. */
export async function listarGastos(ano: number, mes: number) {
  return prisma.marketingSpend.findMany({
    where: {
      date: {
        gte: new Date(Date.UTC(ano, mes - 1, 1)),
        lt: new Date(Date.UTC(mes === 12 ? ano + 1 : ano, mes === 12 ? 0 : mes, 1)),
      },
    },
    orderBy: [{ date: "desc" }, { campaign: "asc" }],
  });
}

/** Campanhas já usadas, para sugerir no campo e evitar variação de nome. */
export async function campanhasConhecidas(): Promise<string[]> {
  const linhas = await prisma.marketingSpend.findMany({
    distinct: ["campaign"],
    select: { campaign: true },
    orderBy: { campaign: "asc" },
    take: 50,
  });
  return linhas.map((l) => l.campaign);
}
