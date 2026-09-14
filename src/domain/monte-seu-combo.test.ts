import { describe, expect, it } from "vitest";
import { distribuirDesconto, precoCombo, type SideKey } from "./monte-seu-combo";

// Preços de tabela em prod em 2026-09-14 (centavos).
const TABELA: Record<string, number> = {
  "Costela 500g": 3990,
  "Costela 1kg": 7990,
  "Costela 1,5kg": 11990,
  "Frango Assado Inteiro": 5490,
  "Arroz Branco": 1200,
  "Mandioca Cozida com Bacon e Alho 500g": 1590,
  "Farofa da Casa 180g": 700,
  "Farofa da Casa 280g": 1000,
  "Maionese 350g": 1790,
  "Maionese 500g": 2000,
};
const precoDe = (n: string) => TABELA[n];
const padrao = (farofa: string): Record<SideKey, string | null> => ({
  arroz: "Arroz Branco",
  mandioca: "Mandioca Cozida com Bacon e Alho 500g",
  farofa,
  maionese: "Maionese 350g",
});

describe("precoCombo — preço fechado por carne (combo completo com os sugeridos)", () => {
  it.each([
    ["Costela 500g", "Farofa da Casa 180g", 9270, 8490],
    ["Costela 1kg", "Farofa da Casa 180g", 13270, 11990],
    ["Costela 1,5kg", "Farofa da Casa 280g", 17570, 15990],
    ["Frango Assado Inteiro", "Farofa da Casa 280g", 11070, 9990],
  ])("%s sai pelo preço de combo", (carne, farofa, avulso, combo) => {
    const p = precoCombo({ carneName: carne, lados: padrao(farofa), precoDe });
    expect(p.avulsoCents).toBe(avulso);
    expect(p.totalCents).toBe(combo);
    expect(p.descontoCents).toBe(avulso - combo);
    expect(p.elegivel).toBe(true);
  });

  it("tamanho maior cobra só a diferença (1kg + maionese 500g = 119,90 + 2,10)", () => {
    const p = precoCombo({ carneName: "Costela 1kg", lados: { ...padrao("Farofa da Casa 180g"), maionese: "Maionese 500g" }, precoDe });
    expect(p.totalCents).toBe(12200);
    expect(p.descontoCents).toBe(1280);
  });

  it("tirou um acompanhamento → perde o preço de combo (paga avulso)", () => {
    const p = precoCombo({ carneName: "Costela 1kg", lados: { ...padrao("Farofa da Casa 180g"), arroz: null }, precoDe });
    expect(p.elegivel).toBe(false);
    expect(p.descontoCents).toBe(0);
    expect(p.totalCents).toBe(12070);
    expect(p.comboCents).toBe(11990);
  });

  it("carne fora do funil ou preço desconhecido → sem desconto (fail-safe)", () => {
    expect(precoCombo({ carneName: "Panceta 1kg", lados: padrao("Farofa da Casa 180g"), precoDe }).descontoCents).toBe(0);
    const semMaionese = (n: string) => (n === "Maionese 350g" ? undefined : TABELA[n]);
    const p = precoCombo({ carneName: "Costela 1kg", lados: { ...padrao("Farofa da Casa 180g"), maionese: "Maionese 500g" }, precoDe: semMaionese });
    expect(p.descontoCents).toBe(0);
  });
});

describe("distribuirDesconto", () => {
  it("soma exata e nenhuma linha negativa", () => {
    const linhas = [7990, 1200, 1590, 700, 1790];
    const out = distribuirDesconto(linhas, 1280);
    expect(out.reduce((a, b) => a + b, 0)).toBe(13270 - 1280);
    expect(out.every((v, i) => v >= 0 && v <= linhas[i])).toBe(true);
  });

  it("desconto zero não mexe; desconto maior que o total zera", () => {
    expect(distribuirDesconto([100, 200], 0)).toEqual([100, 200]);
    expect(distribuirDesconto([100, 200], 999)).toEqual([0, 0]);
  });
});
