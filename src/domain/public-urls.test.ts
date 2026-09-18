import { describe, it, expect } from "vitest";
import { publicItemPath, publicItemUrl } from "./public-urls";

describe("URL canônica de item (P5)", () => {
  it("prefere o slug", () => {
    expect(publicItemPath({ kind: "PRODUTO", id: "abc123", slug: "costela-1kg" })).toBe(
      "/cardapio/produto/costela-1kg",
    );
    expect(publicItemPath({ kind: "COMBO", id: "xyz", slug: "combo-frango" })).toBe(
      "/cardapio/combo/combo-frango",
    );
  });

  it("cai no id quando não há slug (item antigo continua acessível)", () => {
    expect(publicItemPath({ kind: "PRODUTO", id: "abc123", slug: null })).toBe("/cardapio/produto/abc123");
  });

  it("sitemap e página de detalhe geram exatamente a MESMA URL", () => {
    const item = { kind: "PRODUTO" as const, id: "abc123", slug: "queijo-canastra" };
    expect(publicItemUrl("https://casaroxa.com.br", item)).toBe(
      `https://casaroxa.com.br${publicItemPath(item)}`,
    );
  });

  it("base com barra final não duplica a barra", () => {
    expect(publicItemUrl("https://casaroxa.com.br/", { kind: "COMBO", id: "1", slug: null })).toBe(
      "https://casaroxa.com.br/cardapio/combo/1",
    );
  });

  it("item do Empório mantém o caminho /cardapio (URL técnica do produto — §31)", () => {
    expect(publicItemPath({ kind: "PRODUTO", id: "e1", slug: "doce-de-leite" })).toBe(
      "/cardapio/produto/doce-de-leite",
    );
  });

  it("dois itens diferentes nunca colidem na mesma URL", () => {
    const a = publicItemPath({ kind: "PRODUTO", id: "1", slug: "arroz" });
    const b = publicItemPath({ kind: "COMBO", id: "1", slug: "arroz" });
    expect(a).not.toBe(b);
  });
});
