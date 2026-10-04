import { describe, it, expect } from "vitest";
import {
  precoDeEntradaDoCombo,
  rotuloDePrecoDeEntrada,
  perdeuComboPadrao,
  precoCombo,
  MSC_CARNES,
  type SideKey,
} from "./monte-seu-combo";

/**
 * RC3-B PROD RC §1/§2/§3/§4 — o contrato do preço de entrada.
 *
 * O card é a promessa comercial. Ele não pode ancorar num preço que o cliente não
 * consegue comprar naquela porta, nem prometer menos do que o primeiro estado comprável.
 */

const fmt = (reais: number) =>
  `R$ ${reais.toFixed(2).replace(".", ",")}`;

const VITRINE_COMPLETA = Object.keys(MSC_CARNES);

describe("§2 — sem âncora falsa: o card nunca usa o preço da proteína sozinha", () => {
  /** Preços de proteína conferidos no catálogo de produção em 2026-09-19. */
  const ANCORAS_PROIBIDAS: Record<string, number[]> = {
    costela: [3990, 7990, 11990], // 500g · 1kg · 1,5kg, sozinhas
    coxa: [1390, 2690, 3990], // 2 un · 4 un · 6 un, sozinhas
    frango: [5490], // frango inteiro sozinho
  };

  it.each([["costela"], ["coxa"], ["frango"]])(
    "%s: o preço de entrada não é o preço de nenhum SKU de proteína da família",
    (tipo) => {
      const e = precoDeEntradaDoCombo(VITRINE_COMPLETA, tipo as never);
      expect(e).not.toBeNull();
      for (const proteina of ANCORAS_PROIBIDAS[tipo]) {
        expect(e!.cents).not.toBe(proteina);
      }
      // e nunca abaixo da proteína mais barata da família
      expect(e!.cents).toBeGreaterThan(Math.min(...ANCORAS_PROIBIDAS[tipo]));
    },
  );

  it("todo preço de entrada sai de comboCents, nunca de outra fonte", () => {
    for (const tipo of ["costela", "frango", "coxa"] as const) {
      const e = precoDeEntradaDoCombo(VITRINE_COMPLETA, tipo)!;
      const combos = Object.values(MSC_CARNES)
        .filter((c) => c.tipo === tipo)
        .map((c) => c.comboCents);
      expect(combos).toContain(e.cents);
    }
  });
});

describe("§3 — continuidade: entrada == primeiro estado comprável", () => {
  const padraoDe = (carneName: string): Record<SideKey, string | null> =>
    MSC_CARNES[carneName].padrao;

  it.each([
    ["costela", "R$ 84,90"],
    ["coxa", "R$ 72,00"],
    ["frango", "R$ 99,90"],
  ])("%s: o rótulo do card é %s", (tipo, esperado) => {
    const e = precoDeEntradaDoCombo(VITRINE_COMPLETA, tipo as never)!;
    expect(rotuloDePrecoDeEntrada(e, fmt)).toContain(esperado);
  });

  /** Preços de tabela reais do catálogo — os mesmos que o servidor usa. */
  const TABELA: Record<string, number> = {
    "Costela 500g": 3990,
    "Costela 1kg": 7990,
    "Costela 1,5kg": 11990,
    "Frango Assado Inteiro": 5490,
    "Coxa e Sobrecoxa — 4 un.": 2690,
    "Coxa e Sobrecoxa — 6 un.": 3990,
    "Arroz Branco": 1200,
    "Mandioca Cozida com Bacon e Alho 500g": 1590,
    "Farofa da Casa 180g": 700,
    "Farofa da Casa 280g": 1000,
    "Maionese 350g": 1790,
    "Maionese 500g": 2000,
  };

  it("nenhuma entrada promete menos que o primeiro estado comprável da família", () => {
    for (const tipo of ["costela", "frango", "coxa"] as const) {
      const entrada = precoDeEntradaDoCombo(VITRINE_COMPLETA, tipo)!;
      // o que o montador cobraria em cada configuração PADRÃO da família, com preço real
      const compraveis = Object.entries(MSC_CARNES)
        .filter(([, c]) => c.tipo === tipo)
        .map(([nome]) =>
          precoCombo({ carneName: nome, lados: padraoDe(nome), precoDe: (n) => TABELA[n] }).totalCents,
        );
      // toda configuração padrão é elegível (desconto real > 0)
      for (const [nome] of Object.entries(MSC_CARNES).filter(([, c]) => c.tipo === tipo)) {
        const p = precoCombo({ carneName: nome, lados: padraoDe(nome), precoDe: (n) => TABELA[n] });
        expect(p.elegivel).toBe(true);
        expect(p.totalCents).toBe(MSC_CARNES[nome].comboCents);
      }
      expect(entrada.cents).toBe(Math.min(...compraveis));
      expect(entrada.cents).toBeLessThanOrEqual(Math.min(...compraveis));
    }
  });

  it("os três pares card → primeiro estado comprável batem, com preço real", () => {
    const par = (tipo: "costela" | "frango" | "coxa", carne: string) => {
      const entrada = precoDeEntradaDoCombo(VITRINE_COMPLETA, tipo)!;
      const noMontador = precoCombo({ carneName: carne, lados: padraoDe(carne), precoDe: (n) => TABELA[n] }).totalCents;
      return [entrada.cents, noMontador];
    };
    expect(par("costela", "Costela 500g")).toEqual([8490, 8490]);
    expect(par("coxa", "Coxa e Sobrecoxa — 4 un.")).toEqual([7200, 7200]);
    expect(par("frango", "Frango Assado Inteiro")).toEqual([9990, 9990]);
  });
});

describe("§1 — preço exato quando só há um comprável; 'A partir de' quando há vários", () => {
  it("Frango tem uma opção só → rótulo exato, sem 'A partir de'", () => {
    const e = precoDeEntradaDoCombo(VITRINE_COMPLETA, "frango")!;
    expect(e.exato).toBe(true);
    expect(rotuloDePrecoDeEntrada(e, fmt)).toBe("R$ 99,90");
  });

  it.each([["costela"], ["coxa"]])("%s tem preços diferentes → 'A partir de'", (tipo) => {
    const e = precoDeEntradaDoCombo(VITRINE_COMPLETA, tipo as never)!;
    expect(e.exato).toBe(false);
    expect(rotuloDePrecoDeEntrada(e, fmt)).toMatch(/^A partir de /);
  });

  it("o rótulo segue o CATÁLOGO, não a família: com só uma Coxa na vitrine vira exato", () => {
    const e = precoDeEntradaDoCombo(["Coxa e Sobrecoxa — 4 un."], "coxa")!;
    expect(e.exato).toBe(true);
    expect(rotuloDePrecoDeEntrada(e, fmt)).toBe("R$ 72,00");
  });

  it("família ausente da vitrine não tem preço de entrada", () => {
    expect(precoDeEntradaDoCombo([], "coxa")).toBeNull();
  });
});

describe("§4 — perda de elegibilidade do combo padrão", () => {
  const nomes = ["Coxa e Sobrecoxa — 4 un.", ...Object.values(MSC_CARNES["Coxa e Sobrecoxa — 4 un."].padrao)];
  const tabela: Record<string, number> = {
    "Coxa e Sobrecoxa — 4 un.": 2690,
    "Arroz Branco": 1200,
    "Mandioca Cozida com Bacon e Alho 500g": 1590,
    "Farofa da Casa 180g": 700,
    "Maionese 350g": 1790,
  };
  const precoDe = (n: string) => tabela[n];
  const padrao = MSC_CARNES["Coxa e Sobrecoxa — 4 un."].padrao;

  it("combo completo → elegível, e nenhuma explicação a dar", () => {
    const p = precoCombo({ carneName: "Coxa e Sobrecoxa — 4 un.", lados: padrao, precoDe });
    expect(p.elegivel).toBe(true);
    expect(perdeuComboPadrao(p, padrao)).toBe(false);
  });

  it("tirou um acompanhamento → não elegível E a explicação aparece", () => {
    const lados = { ...padrao, maionese: null };
    const p = precoCombo({ carneName: "Coxa e Sobrecoxa — 4 un.", lados, precoDe });
    expect(p.elegivel).toBe(false);
    expect(p.descontoCents).toBe(0);
    expect(perdeuComboPadrao(p, lados)).toBe(true);
  });

  it("produto fora do montador não gera explicação (não havia combo padrão)", () => {
    const lados = { arroz: null, mandioca: null, farofa: null, maionese: null } as Record<SideKey, string | null>;
    const p = precoCombo({ carneName: "Produto Qualquer", lados, precoDe: () => 1000 });
    expect(p.comboCents).toBeNull();
    expect(perdeuComboPadrao(p, lados)).toBe(false);
  });

  void nomes;
});
