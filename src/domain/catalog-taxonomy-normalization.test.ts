import { describe, it, expect } from "vitest";
import {
  canonicalSubcategory,
  distinctSubcategories,
  groupBySubcategory,
  normalizeSubcategory,
  subcategoryFilterOptions,
  subcategoryKey,
  SUBCATEGORY_CHIPS_MAX,
} from "./catalog-taxonomy";

/** E-B §4 — política de normalização: erros triviais de entrada não criam grupos distintos; nada de fuzzy. */
describe("E-B · normalização de subcategoria", () => {
  it("trim + espaços internos colapsados; vazio → null", () => {
    expect(normalizeSubcategory("  Carvão  ")).toBe("Carvão");
    expect(normalizeSubcategory("Massas   &  Tortas")).toBe("Massas & Tortas");
    expect(normalizeSubcategory("   ")).toBeNull();
    expect(normalizeSubcategory(null)).toBeNull();
    expect(normalizeSubcategory(undefined)).toBeNull();
  });

  it("Carvão / carvão / CARVÃO / 'Carvão ' têm a MESMA chave; acento NÃO é removido (Carvao ≠ Carvão)", () => {
    const k = subcategoryKey("Carvão");
    expect(subcategoryKey("carvão")).toBe(k);
    expect(subcategoryKey("CARVÃO")).toBe(k);
    expect(subcategoryKey("Carvão ")).toBe(k);
    expect(subcategoryKey("Carvao")).not.toBe(k);
    expect(subcategoryKey("")).toBeNull();
  });

  it("groupBySubcategory agrupa pela chave; rótulo = primeira grafia; Outros por último; ordem pt-BR", () => {
    const items = [
      { id: 1, subcategory: "Carvão" },
      { id: 2, subcategory: "carvão" },
      { id: 3, subcategory: "CARVÃO " },
      { id: 4, subcategory: null },
      { id: 5, subcategory: "Panelas de Ferro" },
      { id: 6, subcategory: "Açúcar" },
    ];
    const g = groupBySubcategory(items);
    expect(g.map((x) => x.label)).toEqual(["Açúcar", "Carvão", "Panelas de Ferro", "Outros"]);
    expect(g[1].items.map((i) => i.id)).toEqual([1, 2, 3]);
    expect(g[3].subcategory).toBeNull();
  });

  it("canonicalSubcategory reutiliza a grafia existente (primeira vence); senão grava o normalizado", () => {
    const existing = ["Carvão", "Panelas de Ferro"];
    expect(canonicalSubcategory("carvão", existing)).toBe("Carvão");
    expect(canonicalSubcategory("  CARVÃO ", existing)).toBe("Carvão");
    expect(canonicalSubcategory("panelas de ferro", existing)).toBe("Panelas de Ferro");
    expect(canonicalSubcategory("Facas", existing)).toBe("Facas");
    expect(canonicalSubcategory("  ", existing)).toBeNull();
  });

  it("distinctSubcategories: uma grafia por chave, ordenada pt-BR", () => {
    expect(distinctSubcategories(["Carvão", "carvão", null, "Panelas de Ferro", " CARVÃO", "Açúcar", ""])).toEqual(["Açúcar", "Carvão", "Panelas de Ferro"]);
  });

  it("filtro de subcategoria só com ≥ 2 opções (E-B §20); chips até SUBCATEGORY_CHIPS_MAX", () => {
    expect(subcategoryFilterOptions([{ subcategory: "Carvão" }, { subcategory: "carvão" }, { subcategory: null }])).toEqual([]);
    expect(subcategoryFilterOptions([{ subcategory: "Carvão" }, { subcategory: "Panelas de Ferro" }])).toEqual(["Carvão", "Panelas de Ferro"]);
    expect(SUBCATEGORY_CHIPS_MAX).toBe(5);
  });
});
