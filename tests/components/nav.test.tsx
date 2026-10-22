import { describe, it, expect, vi, beforeEach } from "vitest";

// usePathname mockável por teste (default rota profunda de produtos)
const nav = vi.hoisted(() => ({ path: "/produtos/123" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path }));

import { render, screen } from "@testing-library/react";
import { filterNav, isItemActive, isGroupActive, NAV_GROUPS, type NavFeatures } from "@/components/layout/nav-config";
import { NavTree } from "@/components/layout/NavTree";

const NO_FISCAL: NavFeatures = { fiscal: false };
const WITH_FISCAL: NavFeatures = { fiscal: true };

beforeEach(() => { nav.path = "/produtos/123"; });

describe("nav-config — filtragem por papel/feature (puro)", () => {
  it("ADMIN vê os 12 grupos; Fiscal oculto sem a flag", () => {
    const g = filterNav("ADMIN", NO_FISCAL);
    expect(g.map((x) => x.key)).toEqual([
      "visao-geral", "pedidos", "producao", "catalogo", "estoque",
      "clientes", "financeiro", "relatorios", "atendimento-legado", "marketing", "ia", "config",
    ]);
    const config = g.find((x) => x.key === "config")!;
    expect(config.items.some((i) => i.href === "/fiscal")).toBe(false); // oculto
  });

  it("ADMIN + fiscalEnabled → Fiscal aparece em Configurações", () => {
    const config = filterNav("ADMIN", WITH_FISCAL).find((x) => x.key === "config")!;
    expect(config.items.some((i) => i.href === "/fiscal")).toBe(true);
  });

  it("OPERADOR não vê itens/grupos ADMIN-only", () => {
    const g = filterNav("OPERADOR", NO_FISCAL);
    const keys = g.map((x) => x.key);
    // grupos puramente ADMIN somem por ficarem vazios.
    // "catalogo" SAIU desta lista em 22/10/2026: o Bruno liberou produtos, combos e fichas
    // tecnicas para o OPERADOR (ver e editar). A garantia continua valendo para os grupos
    // que de fato seguem ADMIN — ver `papeis-do-catalogo.test.ts` para o que mudou e, mais
    // importante, para o que NAO mudou (quem exige receita, ingredientes).
    expect(keys).not.toContain("relatorios");
    expect(keys).not.toContain("marketing");
    expect(keys).not.toContain("config");
    // grupos operacionais permanecem
    expect(keys).toEqual(expect.arrayContaining(["visao-geral", "pedidos", "producao", "estoque", "clientes", "financeiro"]));
    // G0.8: o grupo "ia" tambem some para OPERADOR. O unico item dele sem restricao de
    // papel era o /assistente, que foi APOSENTADO junto com a Anthropic; o que sobrou
    // (/atendente e /aprovacoes-ia) ja era ADMIN-only.
    expect(keys).not.toContain("ia");
    // links proibidos ausentes; permitidos presentes
    const allHrefs = g.flatMap((x) => x.items.map((i) => i.href));
    // /produtos saiu dos proibidos em 22/10/2026 — agora o operador abre e edita.
    expect(allHrefs).toContain("/produtos");
    // mas a tela de politica continua fora do alcance dele:
    expect(allHrefs).not.toContain("/produtos/exigem-receita");
    expect(allHrefs).not.toContain("/ingredientes");
    expect(allHrefs).not.toContain("/pre-vendas");
    expect(allHrefs).not.toContain("/compras");
    expect(allHrefs).toEqual(expect.arrayContaining(["/pdv", "/vendas", "/encomendas", "/cozinha", "/estoque", "/clientes", "/caixa"]));
  });

  it("cada item ADMIN-only realmente carrega roles=['ADMIN']", () => {
    // /pre-vendas saiu do menu na B2 (acesso contextual ADMIN via Agenda) → não é mais item de nav.
    // produtos/combos/fichas sairam daqui em 22/10/2026 (liberados ao OPERADOR); a tela de
    // politica `/produtos/exigem-receita` entrou, porque continua sendo decisao de gestao.
    const adminOnly = ["/produtos/exigem-receita", "/producao", "/compras", "/fornecedores", "/ingredientes", "/viagens", "/avaliacoes", "/resultado", "/custos-fixos", "/simulador", "/cenarios", "/relatorios", "/metricas", "/campanhas", "/atendente", "/aprovacoes-ia", "/configuracoes", "/usuarios", "/importar", "/fiscal", "/notificacoes", "/cupons", "/sorteios", "/carrinhos-abandonados"];
    const all = NAV_GROUPS.flatMap((g) => g.items);
    for (const href of adminOnly) {
      const item = all.find((i) => i.href === href)!;
      expect(item.roles).toEqual(["ADMIN"]);
    }
  });
});

describe("active-state (route matching)", () => {
  it("rota exata e subrotas ativam o item; sem falso positivo por prefixo", () => {
    expect(isItemActive("/produtos", "/produtos")).toBe(true);
    expect(isItemActive("/produtos/123", "/produtos")).toBe(true);
    expect(isItemActive("/produtos/novo", "/produtos")).toBe(true);
    expect(isItemActive("/vendas/123", "/vendas")).toBe(true);
    expect(isItemActive("/vendas", "/vendas")).toBe(true);
    // prefixo semelhante NÃO ativa
    expect(isItemActive("/vendas-x", "/vendas")).toBe(false);
    expect(isItemActive("/pre-vendas", "/vendas")).toBe(false);
  });
  it("grupo ativo quando algum item casa", () => {
    const catalogo = NAV_GROUPS.find((g) => g.key === "catalogo")!;
    expect(isGroupActive("/produtos/123", catalogo)).toBe(true);
    expect(isGroupActive("/clientes", catalogo)).toBe(false);
  });
});

describe("NavTree (DOM)", () => {
  it("ADMIN em /produtos/123 → item Produtos com aria-current=page", () => {
    render(<NavTree role="ADMIN" features={NO_FISCAL} />);
    const produtos = screen.getByRole("link", { name: /Produtos/ });
    expect(produtos.getAttribute("aria-current")).toBe("page");
  });
  it("OPERADOR não renderiza links ADMIN-only", () => {
    nav.path = "/pdv";
    render(<NavTree role="OPERADOR" features={NO_FISCAL} />);
    expect(screen.queryByRole("link", { name: /Fornecedores/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Campanhas/ })).toBeNull();
    // grupo primário "Pedidos & Atendimento" está aberto em /pdv → Pedidos/Agenda renderizam.
    expect(screen.getByRole("link", { name: /Agenda/ })).toBeTruthy();
  });
  it("Fiscal só renderiza com a feature ligada", () => {
    nav.path = "/configuracoes";
    const { rerender } = render(<NavTree role="ADMIN" features={NO_FISCAL} />);
    expect(screen.queryByRole("link", { name: /Fiscal/ })).toBeNull();
    rerender(<NavTree role="ADMIN" features={WITH_FISCAL} />);
    expect(screen.getByRole("link", { name: /Fiscal/ })).toBeTruthy();
  });
});
