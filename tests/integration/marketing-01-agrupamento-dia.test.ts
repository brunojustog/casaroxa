import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { getPainelMarketing } from "@/server/services/marketing.service";

/**
 * REGRESSÃO — o agrupamento por dia do /marketing NÃO pode repetir o bug do /relatorios.
 *
 * Lá (`report.service.ts:571`) o from/to é lido como UTC e normalizado em hora local, e o
 * intervalo anda um dia para trás. Aqui o teste crava instantes exatamente nas fronteiras
 * do dia de São Paulo e exige que cada venda caia no dia em que o Bruno diria que ela
 * aconteceu.
 *
 * São Paulo = UTC−3 nestas datas. Portanto o dia 13 vai de 13/09 03:00Z a 14/09 02:59Z.
 */

const PFX = "mkt01-";

/** Cria uma venda concluída num instante UTC exato. */
async function venda(isoUtc: string, receita: string, source: "LOJA" | "WHATSAPP" | "OUTRO" | "SITE") {
  return prisma.sale.create({
    data: {
      customerName: `${PFX}cliente`,
      status: "CONCLUIDA",
      source,
      occurredAt: new Date(isoUtc),
      totalRevenue: receita,
      totalCost: "0",
      updatedAt: new Date(),
    },
    select: { id: true },
  });
}

beforeAll(async () => {
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });

  // Fronteiras do dia 13/09 em São Paulo
  await venda("2026-09-13T02:59:00Z", "11.00", "LOJA");      // 23:59 de 12/09 SP → dia 12
  await venda("2026-09-13T03:00:00Z", "22.00", "LOJA");      // 00:00 de 13/09 SP → dia 13
  await venda("2026-09-13T15:00:00Z", "33.00", "WHATSAPP");  // 12:00 de 13/09 SP → dia 13
  await venda("2026-09-14T02:59:00Z", "44.00", "WHATSAPP");  // 23:59 de 13/09 SP → dia 13
  await venda("2026-09-14T03:00:00Z", "55.00", "LOJA");      // 00:00 de 14/09 SP → dia 14

  // Canais: OUTRO é encomenda aprovada; SITE é carrinho público. Os dois são "site".
  await venda("2026-09-20T16:00:00Z", "100.00", "OUTRO");
  await venda("2026-09-20T17:00:00Z", "200.00", "SITE");

  // Última venda do mês, às 23h do dia 30 em SP — não pode vazar para outubro.
  await venda("2026-10-01T02:00:00Z", "77.00", "LOJA");
});

afterAll(async () => {
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.$disconnect();
});

describe("agrupamento por dia no fuso da casa", () => {
  it("cada venda cai no dia de São Paulo, não no dia UTC", async () => {
    const p = await getPainelMarketing(2026, 9, new Date("2026-10-05T12:00:00Z"));
    const dia = (d: string) => p.dias.find((x) => x.dia === d)!;

    // 23:59 de 12/09 ficaria no dia 13 se agrupássemos por data UTC
    expect(dia("2026-09-12").receita).toBe(11);
    expect(dia("2026-09-13").receita).toBe(22 + 33 + 44);
    expect(dia("2026-09-14").receita).toBe(55);
  });

  it("a venda das 23h do último dia continua no mês", async () => {
    const p = await getPainelMarketing(2026, 9, new Date("2026-10-05T12:00:00Z"));
    expect(p.dias.find((d) => d.dia === "2026-09-30")!.receita).toBe(77);
  });

  it("e não aparece no mês seguinte", async () => {
    const out = await getPainelMarketing(2026, 10, new Date("2026-10-05T12:00:00Z"));
    expect(out.dias.find((d) => d.dia === "2026-10-01")!.receita).toBe(0);
  });

  it("o total do mês bate com a soma dos dias", async () => {
    const p = await getPainelMarketing(2026, 9, new Date("2026-10-05T12:00:00Z"));
    const soma = p.dias.reduce((a, d) => a + d.receita, 0);
    expect(p.receita).toBeCloseTo(soma, 2);
    expect(p.receita).toBeCloseTo(11 + 22 + 33 + 44 + 55 + 100 + 200 + 77, 2);
  });
});

describe("canais como o Bruno lê", () => {
  it("encomenda aprovada (source OUTRO) aparece como Site / encomenda, não como Outro", async () => {
    const p = await getPainelMarketing(2026, 9, new Date("2026-10-05T12:00:00Z"));
    const site = p.porCanal.find((c) => c.key === "site")!;

    expect(site.rotulo).toBe("Site / encomenda");
    // 100 (OUTRO = encomenda aprovada) + 200 (SITE = carrinho público)
    expect(site.receita).toBe(300);
    expect(site.vendas).toBe(2);
    expect(p.porCanal.some((c) => /outro/i.test(c.rotulo))).toBe(false);
  });

  it("o dia 20 mostra os dois no mesmo canal", async () => {
    const p = await getPainelMarketing(2026, 9, new Date("2026-10-05T12:00:00Z"));
    const d = p.dias.find((x) => x.dia === "2026-09-20")!;
    expect(d.porCanal.site.receita).toBe(300);
    expect(d.porCanal.balcao.receita).toBe(0);
  });

  it("a soma dos canais é a receita do mês", async () => {
    const p = await getPainelMarketing(2026, 9, new Date("2026-10-05T12:00:00Z"));
    expect(p.porCanal.reduce((a, c) => a + c.receita, 0)).toBeCloseTo(p.receita, 2);
  });
});

describe("dias futuros e fins de semana", () => {
  it("dia que ainda não chegou é marcado como futuro", async () => {
    const p = await getPainelMarketing(2026, 9, new Date("2026-09-20T18:00:00Z"));
    expect(p.dias.find((d) => d.dia === "2026-09-25")!.futuro).toBe(true);
    expect(p.dias.find((d) => d.dia === "2026-09-20")!.futuro).toBe(false);
  });

  it("os fins de semana cobrem sábado + domingo e somam a receita deles", async () => {
    const p = await getPainelMarketing(2026, 9, new Date("2026-10-05T12:00:00Z"));
    const fds = p.fins.find((f) => f.dias.includes("2026-09-20"))!;
    expect(fds.dias).toEqual(["2026-09-19", "2026-09-20"]);
    expect(fds.receita).toBe(300);
  });
});

describe("mídia lançada à mão", () => {
  const dataGasto = new Date(Date.UTC(2026, 8, 20));

  afterAll(async () => {
    await prisma.marketingSpend.deleteMany({ where: { campaign: { startsWith: "MKT01" } } });
  });

  it("entra no dia certo e vira custo por resultado", async () => {
    await prisma.marketingSpend.create({
      data: { date: dataGasto, platform: "META", campaign: "MKT01-TESTE", spend: "50.00", results: 10, resultType: "CONVERSAS" },
    });

    const p = await getPainelMarketing(2026, 9, new Date("2026-10-05T12:00:00Z"));
    const d = p.dias.find((x) => x.dia === "2026-09-20")!;

    expect(d.midia).toBe(50);
    expect(d.resultados).toBe(10);
    expect(d.campanhas).toContain("MKT01-TESTE");

    const c = p.campanhas.find((x) => x.campaign === "MKT01-TESTE")!;
    expect(c.spend).toBe(50);
    expect(c.custoPorResultado).toBe(5);
  });

  it("campanha sem resultado informado não inventa custo por resultado", async () => {
    await prisma.marketingSpend.create({
      data: { date: dataGasto, platform: "GOOGLE", campaign: "MKT01-SEMRESULT", spend: "30.00" },
    });

    const p = await getPainelMarketing(2026, 9, new Date("2026-10-05T12:00:00Z"));
    const c = p.campanhas.find((x) => x.campaign === "MKT01-SEMRESULT")!;
    expect(c.spend).toBe(30);
    expect(c.custoPorResultado).toBeNull();
  });
});
