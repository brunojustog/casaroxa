import { describe, it, expect } from "vitest";
import {
  cardapioMerchandising,
  emporioMerchandising,
  encomendaAssadosCatalog,
  tituloAcompanhamentos,
} from "./merchandising";
import type { PublicMenuCategory, PublicMenuItem } from "@/server/services/public-menu.service";

function item(over: Partial<PublicMenuItem> & { id: string; name: string }): PublicMenuItem {
  return {
    slug: over.id,
    kind: "PRODUTO",
    description: null,
    price: 10,
    imageUrl: null,
    portionLabel: null,
    category: "FRANGO" as PublicMenuItem["category"],
    subcategory: null,
    ingredientsPublic: null,
    gallery: [],
    youtubeUrl: null,
    savings: null,
    topPick: false,
    sobEncomenda: false,
    requiresKitchen: true,
    availableDays: null,
    availableDaysLabel: null,
    ...over,
  } as PublicMenuItem;
}

function cat(categoria: string, itens: PublicMenuItem[]): PublicMenuCategory {
  return {
    category: categoria as PublicMenuCategory["category"],
    label: categoria,
    coverImageUrl: null,
    items: itens,
  };
}

/** Recorte fiel ao catálogo real de produção (18/09/2026). */
const MENU: PublicMenuCategory[] = [
  cat("COMBOS", [
    item({ id: "combo-costela", name: "Combo Costela 1kg", kind: "COMBO", category: "COSTELA" as never, price: 119.9 }),
    item({ id: "combo-frango", name: "Combo Frango", kind: "COMBO", category: "FRANGO" as never, price: 99.9 }),
  ]),
  cat("FRANGO", [
    item({ id: "frango-inteiro", name: "Frango Assado Inteiro", category: "FRANGO" as never }),
    item({ id: "marmita-frango", name: "Marmita de Frango G", category: "FRANGO" as never, availableDays: "SAB" }),
  ]),
  cat("COSTELA", [
    item({ id: "costela-1kg", name: "Costela 1kg", category: "COSTELA" as never }),
    item({ id: "costela-500", name: "Costela 500g", category: "COSTELA" as never }),
    item({ id: "marmita-costela", name: "Marmita de Costela G", category: "COSTELA" as never, availableDays: "SAB" }),
  ]),
  cat("ACOMPANHAMENTOS", [
    item({ id: "arroz", name: "Arroz Branco", category: "ACOMPANHAMENTOS" as never }),
    item({ id: "farofa", name: "Farofa da Casa 280g", category: "ACOMPANHAMENTOS" as never }),
  ]),
  cat("CONGELADOS", [
    item({ id: "coxinha", name: "Coxinha congelada", category: "CONGELADOS" as never, requiresKitchen: false }),
  ]),
  cat("CASA_CHURRASCO", [
    item({ id: "panela", name: "Panela de ferro", category: "CASA_CHURRASCO" as never, requiresKitchen: false }),
  ]),
];

const EMPORIO: PublicMenuItem[] = [
  item({ id: "queijo", name: "Queijo canastra", category: "EMPORIO" as never, requiresKitchen: false }),
  item({ id: "doce", name: "Doce de leite", category: "EMPORIO" as never, requiresKitchen: false }),
  item({ id: "cachaca", name: "Cachaça", category: "EMPORIO" as never, requiresKitchen: false, sobEncomenda: true }),
];

const MARMITAS = ["Marmita de Costela G", "Marmita de Frango G"];

describe("merchandising do CARDÁPIO (refeição)", () => {
  it("assados = frango/costela/suínos da cozinha, sem as marmitas (o montador resolve)", () => {
    const m = cardapioMerchandising(MENU, MARMITAS);
    expect(m.assados.map((i) => i.name).sort()).toEqual(["Costela 1kg", "Costela 500g", "Frango Assado Inteiro"]);
    expect(m.resolvidosPorMontador.map((i) => i.name).sort()).toEqual([
      "Marmita de Costela G",
      "Marmita de Frango G",
    ]);
  });

  it("congelados e Casa & Churrasco saem da vitrine do cardápio (viraram Empório)", () => {
    const m = cardapioMerchandising(MENU, MARMITAS);
    const nomes = [...m.assados, ...m.acompanhamentos].map((i) => i.name);
    expect(nomes).not.toContain("Coxinha congelada");
    expect(nomes).not.toContain("Panela de ferro");
    expect(m.movidosParaEmporio.map((i) => i.name).sort()).toEqual(["Coxinha congelada", "Panela de ferro"]);
  });

  it("combos prontos continuam na vitrine (URLs e SKUs preservados)", () => {
    const m = cardapioMerchandising(MENU, MARMITAS);
    expect(m.combosProntos.map((i) => i.name)).toEqual(["Combo Costela 1kg", "Combo Frango"]);
  });

  it("acompanhamentos vêm da categoria real, nunca de lista fixa de nomes", () => {
    const m = cardapioMerchandising(MENU, MARMITAS);
    expect(m.acompanhamentos.map((i) => i.name).sort()).toEqual(["Arroz Branco", "Farofa da Casa 280g"]);
  });

  it("nenhum item do cardápio se perde: tudo cai em exatamente um balde", () => {
    const m = cardapioMerchandising(MENU, MARMITAS);
    const total = MENU.flatMap((c) => c.items).length;
    const somados =
      m.combosProntos.length +
      m.assados.length +
      m.acompanhamentos.length +
      m.movidosParaEmporio.length +
      m.resolvidosPorMontador.length;
    expect(somados).toBe(total);
  });

  it("sem lista de montador, a marmita continua aparecendo (regra é parâmetro, não hard-code)", () => {
    const m = cardapioMerchandising(MENU, []);
    expect(m.assados.map((i) => i.name)).toContain("Marmita de Costela G");
  });
});

describe("merchandising do EMPÓRIO (levar para casa)", () => {
  it("congelados, Minas pronta entrega e Casa & Churrasco em seções próprias", () => {
    const e = emporioMerchandising(MENU, EMPORIO);
    expect(e.congelados.map((i) => i.name)).toEqual(["Coxinha congelada"]);
    expect(e.minasProntaEntrega.map((i) => i.name).sort()).toEqual(["Doce de leite", "Queijo canastra"]);
    expect(e.casaChurrasco.map((i) => i.name)).toEqual(["Panela de ferro"]);
  });

  it("sob encomenda vem separado (o chamador só exibe com viagem aberta)", () => {
    const e = emporioMerchandising(MENU, EMPORIO);
    expect(e.minasSobEncomenda.map((i) => i.name)).toEqual(["Cachaça"]);
  });

  it("não duplica: congelado/C&C não reaparecem em 'outros de pronta entrega'", () => {
    const e = emporioMerchandising(MENU, EMPORIO);
    expect(e.outrosProntaEntrega).toHaveLength(0);
  });

  it("prateleira de outra categoria (ex.: bebida pronta-entrega) cai em 'outros', não some", () => {
    const menu = [
      ...MENU,
      cat("BEBIDAS", [item({ id: "agua", name: "Água 500ml", category: "BEBIDAS" as never, requiresKitchen: false })]),
    ];
    const e = emporioMerchandising(menu, EMPORIO);
    expect(e.outrosProntaEntrega.map((i) => i.name)).toEqual(["Água 500ml"]);
  });

  it("item de cozinha NUNCA vai para o Empório (lugar comercial não muda o operacional)", () => {
    const e = emporioMerchandising(MENU, EMPORIO);
    const todos = [...e.congelados, ...e.minasProntaEntrega, ...e.casaChurrasco, ...e.outrosProntaEntrega];
    expect(todos.every((i) => !i.requiresKitchen)).toBe(true);
  });
});

describe("título honesto da seção de acompanhamentos", () => {
  it("sem bebida cadastrada, não promete bebida", () => {
    expect(tituloAcompanhamentos([item({ id: "a", name: "Arroz", category: "ACOMPANHAMENTOS" as never })])).toBe(
      "Acompanhamentos",
    );
  });
  it("com bebida, cita bebida", () => {
    expect(
      tituloAcompanhamentos([
        item({ id: "a", name: "Arroz", category: "ACOMPANHAMENTOS" as never }),
        item({ id: "b", name: "Coca", category: "BEBIDAS" as never }),
      ]),
    ).toBe("Acompanhamentos e bebidas");
  });
});

describe("catálogo do fluxo avançado /encomenda/assados (RC3-A §8)", () => {
  it("oferece os assados e os acompanhamentos da cozinha, nessa ordem", () => {
    const c = encomendaAssadosCatalog(MENU, MARMITAS);
    expect(c.assados.map((i) => i.name).sort()).toEqual([
      "Costela 1kg",
      "Costela 500g",
      "Frango Assado Inteiro",
    ]);
    expect(c.acompanhamentos.map((i) => i.name).sort()).toEqual([
      "Arroz Branco",
      "Farofa da Casa 280g",
    ]);
    expect(c.itens.map((i) => i.name)).toEqual([
      ...c.assados.map((i) => i.name),
      ...c.acompanhamentos.map((i) => i.name),
    ]);
  });

  it("NENHUM item de prateleira entra — congelados e empório moram no Empório (RC2)", () => {
    const c = encomendaAssadosCatalog(MENU, MARMITAS);
    expect(c.itens.every((i) => i.requiresKitchen)).toBe(true);
    expect(c.itens.map((i) => i.name)).not.toContain("Coxinha congelada");
    expect(c.foraDoFluxo.prateleira.map((i) => i.name)).toContain("Coxinha congelada");
  });

  it("marmitas ficam de fora — elas têm montador guiado próprio", () => {
    const c = encomendaAssadosCatalog(MENU, MARMITAS);
    expect(c.itens.map((i) => i.name)).not.toContain("Marmita de Costela G");
    expect(c.itens.map((i) => i.name)).not.toContain("Marmita de Frango G");
    expect(c.foraDoFluxo.montador.map((i) => i.name).sort()).toEqual([
      "Marmita de Costela G",
      "Marmita de Frango G",
    ]);
  });

  it("combos prontos ficam de fora — a porta deles no Hub é /encomenda/combos", () => {
    const c = encomendaAssadosCatalog(MENU, MARMITAS);
    expect(c.itens.every((i) => i.kind === "PRODUTO")).toBe(true);
    expect(c.foraDoFluxo.combos.map((i) => i.name).sort()).toEqual([
      "Combo Costela 1kg",
      "Combo Frango",
    ]);
  });

  it("a regra é estrutural: sem a lista de montador, a marmita volta (nada de filtro por nome solto)", () => {
    const c = encomendaAssadosCatalog(MENU);
    expect(c.itens.map((i) => i.name)).toContain("Marmita de Frango G");
  });

  it("é derivado do MESMO merchandising do cardápio — uma decisão comercial só", () => {
    const c = encomendaAssadosCatalog(MENU, MARMITAS);
    const m = cardapioMerchandising(MENU, MARMITAS);
    expect(c.assados).toEqual(m.assados);
    expect(c.acompanhamentos).toEqual(m.acompanhamentos);
  });
});
