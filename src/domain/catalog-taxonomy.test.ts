import { describe, it, expect } from "vitest";
import { groupBySubcategory, hasNamedSubcategories, normalizeSubcategory, pluralizeItens, SUBCATEGORY_OTHERS_LABEL } from "./catalog-taxonomy";

const it_ = (name: string, subcategory: string | null) => ({ name, subcategory });

describe("normalizeSubcategory (ponto 10 — trim, vazio→null)", () => {
  it("trim + colapsa espaços internos", () => expect(normalizeSubcategory("  Queijos   Artesanais ")).toBe("Queijos Artesanais"));
  it("vazio/branco/undefined → null", () => {
    expect(normalizeSubcategory("")).toBeNull();
    expect(normalizeSubcategory("   ")).toBeNull();
    expect(normalizeSubcategory(undefined)).toBeNull();
    expect(normalizeSubcategory(null)).toBeNull();
  });
  it("NÃO altera casing em runtime (consistência é do cadastro)", () => expect(normalizeSubcategory("queijos")).toBe("queijos"));
});

describe("groupBySubcategory (ponto 35)", () => {
  it("todos null → 1 grupo Outros (UI renderiza plano)", () => {
    const g = groupBySubcategory([it_("a", null), it_("b", null)]);
    expect(g).toHaveLength(1);
    expect(g[0]!.subcategory).toBeNull();
    expect(g[0]!.label).toBe(SUBCATEGORY_OTHERS_LABEL);
    expect(hasNamedSubcategories([it_("a", null)])).toBe(false);
  });
  it("nomeadas em ordem pt-BR, Outros por último, itens preservados", () => {
    const g = groupBySubcategory([it_("m", "Molhos"), it_("q1", "Queijos"), it_("x", null), it_("d", "Doces"), it_("q2", "Queijos")]);
    expect(g.map((x) => x.label)).toEqual(["Doces", "Molhos", "Queijos", SUBCATEGORY_OTHERS_LABEL]);
    expect(g[2]!.items.map((i) => i.name)).toEqual(["q1", "q2"]);
    expect(g[3]!.items.map((i) => i.name)).toEqual(["x"]);
    expect(hasNamedSubcategories([it_("m", "Molhos")])).toBe(true);
  });
  it("subcategoria com espaços sobrando cai no mesmo grupo (normalização)", () => {
    const g = groupBySubcategory([it_("a", "Queijos"), it_("b", " Queijos ")]);
    expect(g).toHaveLength(1);
    expect(g[0]!.items).toHaveLength(2);
  });
  it("grupo vazio nunca aparece; lista vazia → []", () => expect(groupBySubcategory([])).toEqual([]));
});

describe("pluralizeItens (copy pública — E.1 ponto 11)", () => {
  it("0 → '0 itens disponíveis'", () => expect(pluralizeItens(0)).toBe("0 itens disponíveis"));
  it("1 → '1 item disponível'", () => expect(pluralizeItens(1)).toBe("1 item disponível"));
  it("2 → '2 itens disponíveis'", () => expect(pluralizeItens(2)).toBe("2 itens disponíveis"));
  it("nunca 'disponívels', '.0' ou 'NaN'", () => {
    for (const n of [0, 1, 2, 13, 4.0, Number.NaN]) { const out = pluralizeItens(n); expect(out).not.toMatch(/dispon[ií]vels|\.0|NaN/); }
    expect(pluralizeItens(4.0)).toBe("4 itens disponíveis");
  });
});
