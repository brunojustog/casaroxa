import { describe, it, expect } from "vitest";
import { NAV_GROUPS, QUICK_ACTION, filterNav } from "./nav-config";

const allHrefs = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href));
const pedidosGroup = NAV_GROUPS.find((g) => g.key === "pedidos")!;

describe("nav-config B2 — transição de navegação (doc 97)", () => {
  it("Hoje/PDV/Pedidos/Agenda são acessos operacionais primários (B3: Hoje em primeiro)", () => {
    expect(pedidosGroup.section).toBe("primary");
    expect(pedidosGroup.items.map((i) => i.href)).toEqual(["/hoje", "/pdv", "/pedidos", "/agenda"]);
  });

  it("PDV segue como ação rápida de primeira classe (ponto 22)", () => {
    expect(QUICK_ACTION.href).toBe("/pdv");
  });

  it("Vendas e Encomendas continuam alcançáveis, fora do primeiro nível (movidas, não deletadas)", () => {
    expect(allHrefs).toContain("/vendas");
    expect(allHrefs).toContain("/encomendas");
    const g = NAV_GROUPS.find((x) => x.items.some((i) => i.href === "/vendas"))!;
    expect(g.key).not.toBe("pedidos");
    expect(g.section).toBe("secondary");
    expect(g.items.some((i) => i.href === "/encomendas")).toBe(true);
  });

  it("Pré-vendas sai do menu (acesso contextual ADMIN na Agenda) — rota não referenciada", () => {
    expect(allHrefs).not.toContain("/pre-vendas");
  });

  it("OPERADOR enxerga Hoje, PDV, Pedidos e Agenda", () => {
    const hrefs = filterNav("OPERADOR", { fiscal: false }).flatMap((g) => g.items.map((i) => i.href));
    expect(hrefs).toContain("/hoje");
    expect(hrefs).toContain("/pdv");
    expect(hrefs).toContain("/pedidos");
    expect(hrefs).toContain("/agenda");
  });

  it("nenhuma rota duplicada no menu (evita dois caminhos ambíguos ao mesmo destino primário)", () => {
    // /pdv aparece 1× no menu (QUICK_ACTION é separado, fora de NAV_GROUPS).
    const counts = allHrefs.reduce<Record<string, number>>((m, h) => ((m[h] = (m[h] ?? 0) + 1), m), {});
    for (const [href, n] of Object.entries(counts)) expect(n, href).toBe(1);
  });
});
