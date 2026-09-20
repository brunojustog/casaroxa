import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { VisaoGeralPeriodo } from "@/components/dashboard/VisaoGeralPeriodo";
import { resolverPeriodo } from "@/domain/dashboard-period";
import type { OverviewPeriodo } from "@/server/services/overview.service";

/**
 * Visão Geral — o painel responde a UM período só.
 *
 * Os números da fixture são os de setembro/2026 lidos da produção em 20/09, para o teste
 * falar a mesma língua do painel que o Bruno aprovou.
 */

const AGORA = new Date(2026, 8, 20, 14, 0, 0);

const dre = (over: Partial<OverviewPeriodo["dre"]> = {}) =>
  ({
    from: new Date(2026, 8, 1),
    to: new Date(2026, 8, 30),
    days: 30,
    revenue: 9378.47,
    fees: 0,
    netRevenue: 9378.47,
    discount: 0,
    couponDiscount: 0,
    cogs: 4595.45,
    grossMargin: 4783.02,
    grossMarginPct: 51,
    fixedCosts: 6350,
    operatingResult: -1566.98,
    operatingResultPct: -16.7,
    salesCount: 122,
    avgTicket: 76.87,
    cmvPct: 0.49, // FRAÇÃO, como o DrePeriod devolve
    ...over,
  }) as OverviewPeriodo["dre"];

const dados = (over: Partial<OverviewPeriodo> = {}): OverviewPeriodo => ({
  dre: dre(),
  origens: [
    { source: "WHATSAPP", rotulo: "WhatsApp", vendas: 61, receita: 5074.38 },
    { source: "LOJA", rotulo: "Loja", vendas: 49, receita: 3239.09 },
    { source: "SITE", rotulo: "Site", vendas: 0, receita: 0 },
    { source: "IFOOD", rotulo: "iFood", vendas: 0, receita: 0 },
    { source: "OUTRO", rotulo: "Outro", vendas: 12, receita: 1065.0 },
  ],
  dias: [
    { dow: 0, rotulo: "Dom", receita: 6975.98, vendas: 72 },
    { dow: 1, rotulo: "Seg", receita: 0, vendas: 0 },
    { dow: 2, rotulo: "Ter", receita: 61.16, vendas: 1 },
    { dow: 3, rotulo: "Qua", receita: 173.96, vendas: 5 },
    { dow: 4, rotulo: "Qui", receita: 43.8, vendas: 3 },
    { dow: 5, rotulo: "Sex", receita: 291.58, vendas: 6 },
    { dow: 6, rotulo: "Sáb", receita: 1831.99, vendas: 35 },
  ],
  mei: { acumulado: 18030.02, teto: 81000, pct: 22.3 },
  ...over,
});

const mostrar = (over: Partial<OverviewPeriodo> = {}, key: "mes" | "7d" = "mes") =>
  render(
    <VisaoGeralPeriodo
      dados={dados(over)}
      periodo={resolverPeriodo(key, AGORA)}
      alvoMensal={30000}
      ticketAlvo={75}
      cmvMeta={0.5}
      agora={AGORA}
    />,
  );

const texto = () => (document.body.textContent ?? "").replace(/\s+/g, " ");

describe("o que saiu do painel", () => {
  it.each([["Ingredientes"], ["Produtos"], ["Combos"], ["Movimentos de estoque"]])(
    "%s não aparece mais — não é panorama do mês",
    (rotulo) => {
      mostrar();
      expect(texto()).not.toContain(rotulo);
    },
  );
});

describe("alvo × real", () => {
  it("mostra o faturamento e o quanto ele representa do alvo", () => {
    mostrar();
    const t = texto();
    expect(t).toContain("9.378,47");
    expect(t).toContain("31,3% do alvo");
  });

  it("diz quanto falta para cobrir o custo fixo, em vez de só mostrar o prejuízo", () => {
    mostrar();
    expect(texto()).toContain("faltam R$ 3.072,51 para cobrir o custo fixo");
  });

  it("quando a margem já cobre o custo fixo, a frase muda", () => {
    mostrar({ dre: dre({ revenue: 20000, operatingResult: 3850 }) });
    const t = texto();
    expect(t).toContain("acima do custo fixo");
    expect(t).not.toContain("faltam");
  });

  it("ticket acima do alvo é sinalizado como tal", () => {
    mostrar();
    expect(texto()).toContain("acima do alvo");
  });

  it("ticket abaixo do alvo também", () => {
    mostrar({ dre: dre({ avgTicket: 63.26 }) });
    expect(texto()).toContain("abaixo do alvo");
  });

  it("CMV dentro da meta é sinalizado", () => {
    mostrar();
    expect(texto()).toContain("dentro da meta");
  });

  it("CMV acima da meta é sinalizado", () => {
    mostrar({ dre: dre({ cmvPct: 0.537 }) });
    expect(texto()).toContain("acima da meta");
  });

  it("projeta o fechamento só no mês corrente", () => {
    mostrar();
    expect(texto()).toContain("No ritmo atual fecha em cerca de");
  });

  it("não projeta em janela móvel", () => {
    mostrar({}, "7d");
    expect(texto()).not.toContain("No ritmo atual");
  });
});

describe("de onde vem", () => {
  it("lista os canais com receita, participação e número de vendas", () => {
    mostrar();
    const t = texto();
    expect(t).toContain("WhatsApp");
    expect(t).toContain("5.074,38");
    expect(t).toContain("61 vendas");
  });

  it("canal sem venda aparece zerado — sumir esconderia o problema", () => {
    mostrar();
    const t = texto();
    expect(t).toContain("Site");
    expect(t).toContain("nenhuma venda");
  });

  it("uma venda só não vira 'vendas'", () => {
    mostrar({
      origens: [{ source: "SITE", rotulo: "Site", vendas: 1, receita: 82.45 }],
    });
    expect(texto()).toContain("1 venda");
    expect(texto()).not.toContain("1 vendas");
  });

  it("mostra a concentração no fim de semana", () => {
    mostrar();
    expect(texto()).toContain("fim de semana = 94%");
  });
});

describe("CMV é fração, não percentual", () => {
  it("0,49 é mostrado como 49,0% — e não como 0,5% nem 4900%", () => {
    mostrar();
    const t = texto();
    expect(t).toContain("49,0%");
    expect(t).not.toContain("0,5%");
    expect(t).not.toContain("4900");
  });

  it("a meta também é fração e aparece como 50,0%", () => {
    mostrar();
    expect(texto()).toContain("meta 50,0%");
  });
});

describe("mídia e ritmo", () => {
  it("o bloco de mídia aparece vazio e declarado, não inventado", () => {
    mostrar();
    const t = texto();
    expect(t).toContain("aguardando integração");
    expect(t).toContain("[META]");
    expect(t).toContain("[GOOGLE]");
  });

  it("explica por que não há ROAS, em vez de mostrar um número que o dado não sustenta", () => {
    mostrar();
    expect(texto()).toContain("Não dá para mostrar ROAS");
  });

  it("mostra o teto MEI do ano", () => {
    mostrar();
    const t = texto();
    expect(t).toContain("Teto MEI");
    expect(t).toContain("18.030,02");
    expect(t).toContain("22,3%");
  });

  it("vendas do período com a média por venda", () => {
    mostrar();
    expect(texto()).toContain("média de R$ 76,87 por venda");
  });
});

describe("período sem nenhuma venda", () => {
  const vazio = () =>
    mostrar({
      dre: dre({
        revenue: 0, cogs: 0, grossMargin: 0, grossMarginPct: 0,
        operatingResult: -6350, operatingResultPct: 0,
        salesCount: 0, avgTicket: 0, cmvPct: 0,
      }),
      origens: dados().origens.map((o) => ({ ...o, vendas: 0, receita: 0 })),
      dias: dados().dias.map((d) => ({ ...d, receita: 0, vendas: 0 })),
    });

  it("não quebra", () => {
    expect(() => vazio()).not.toThrow();
  });

  it("não inventa CMV nem projeção quando não há venda", () => {
    vazio();
    const t = texto();
    expect(t).not.toContain("dentro da meta");
    expect(t).not.toContain("No ritmo atual");
    expect(t).toContain("nenhuma venda");
  });
});
