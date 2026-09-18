import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * SEO (RC2 §30 / P5): o sitemap fala a MESMA URL canônica das páginas de detalhe
 * (slug quando existe), inclui `/emporio` e os produtos do Empório, e nunca emite
 * a mesma URL duas vezes.
 */
vi.mock("next/headers", () => ({
  headers: async () => new Map([["host", "casaroxa.com.br"]]) as unknown as Headers,
}));

const menu = [
  {
    category: "COMBOS",
    label: "Combos",
    coverImageUrl: null,
    items: [{ id: "c1", slug: "combo-frango", kind: "COMBO", name: "Combo Frango" }],
  },
  {
    category: "COSTELA",
    label: "Costela",
    coverImageUrl: null,
    items: [
      { id: "p1", slug: "costela-1kg", kind: "PRODUTO", name: "Costela 1kg" },
      { id: "p2", slug: null, kind: "PRODUTO", name: "Costela antiga sem slug" },
      // resolvido pelo montador (RC3-B): sai da vitrine à-la-carte, mas a URL segue viva
      { id: "p3", slug: "coxa-4-un", kind: "PRODUTO", name: "Coxa e Sobrecoxa — 4 un." },
    ],
  },
];
const emporio = [
  { id: "e1", slug: "queijo-canastra", kind: "PRODUTO", name: "Queijo Canastra" },
  // mesmo item que já veio do menu: não pode duplicar
  { id: "p1", slug: "costela-1kg", kind: "PRODUTO", name: "Costela 1kg" },
];

vi.mock("@/server/services/public-menu.service", () => ({
  getPublicMenu: async () => menu,
  getEmporioMenu: async () => emporio,
}));

import { GET } from "./route";

const locsDo = async () => {
  const res = await GET();
  const xml = await res.text();
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
};

beforeEach(() => {
  process.env.PUBLIC_DOMAIN = "casaroxa.com.br";
});

describe("sitemap.xml", () => {
  it("inclui as três páginas públicas de descoberta", async () => {
    const locs = await locsDo();
    expect(locs).toContain("https://casaroxa.com.br/");
    expect(locs).toContain("https://casaroxa.com.br/cardapio");
    expect(locs).toContain("https://casaroxa.com.br/emporio");
  });

  it("usa a URL canônica (slug), não o id", async () => {
    const locs = await locsDo();
    expect(locs).toContain("https://casaroxa.com.br/cardapio/produto/costela-1kg");
    expect(locs).not.toContain("https://casaroxa.com.br/cardapio/produto/p1");
  });

  it("item sem slug continua no sitemap pelo id (não some)", async () => {
    const locs = await locsDo();
    expect(locs).toContain("https://casaroxa.com.br/cardapio/produto/p2");
  });

  it("produtos do Empório entram no sitemap", async () => {
    const locs = await locsDo();
    expect(locs).toContain("https://casaroxa.com.br/cardapio/produto/queijo-canastra");
  });

  it("nenhuma URL duplicada", async () => {
    const locs = await locsDo();
    expect(new Set(locs).size).toBe(locs.length);
  });

  it("produto resolvido por montador continua no sitemap (RC3-B §33)", async () => {
    const locs = await locsDo();
    expect(locs).toContain("https://casaroxa.com.br/cardapio/produto/coxa-4-un");
  });

  it("fora do domínio público, devolve sitemap vazio", async () => {
    process.env.PUBLIC_DOMAIN = "outrodominio.com.br";
    const locs = await locsDo();
    expect(locs).toHaveLength(0);
  });
});
