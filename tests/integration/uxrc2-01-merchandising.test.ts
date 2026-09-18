import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

/**
 * RC2 · B + D + C — fiação REAL do merchandising: catálogo no banco → `getPublicMenu()` /
 * `getEmporioMenu()` → seções do Cardápio e do Empório.
 *
 * Os testes de domínio (`src/domain/merchandising.test.ts`) provam as regras com fixtures;
 * aqui provamos que os dados de verdade chegam nelas do jeito certo — em especial o
 * `requiresKitchen`, que é o discriminador "refeição × levar para casa".
 */
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});

import { prisma } from "@/lib/prisma";
import { getEmporioMenu, getPublicMenu } from "@/server/services/public-menu.service";
import { cardapioMerchandising, emporioMerchandising } from "@/domain/merchandising";
import { MARMITA_PRODUTOS } from "@/domain/monte-sua-marmita";
import { publicItemPath } from "@/domain/public-urls";

const PFX = "uxrc2-";

const produto = (
  nome: string,
  category: string,
  over: Record<string, unknown> = {},
) => ({
  name: `${PFX}${nome}`,
  slug: `${PFX}${nome.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
  category: category as never,
  salePrice: "20.00",
  totalCost: "5.0000",
  active: true,
  showInMenu: true,
  requiresKitchen: true,
  ...over,
});

beforeAll(async () => {
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.product.createMany({
    data: [
      // refeição (cozinha)
      produto("Frango Assado Inteiro", "FRANGO"),
      produto("Costela 1kg", "COSTELA"),
      produto("Arroz Branco", "ACOMPANHAMENTOS"),
      // marmitas: existem no catálogo, mas quem vende é o montador
      produto("Marmita de Costela G", "COSTELA", { availableDays: "SAB" }),
      produto("Marmita de Frango G", "FRANGO", { availableDays: "SAB" }),
      // levar para casa (prateleira)
      produto("Coxinha congelada", "CONGELADOS", { requiresKitchen: false }),
      produto("Panela de ferro", "CASA_CHURRASCO", { requiresKitchen: false }),
      produto("Queijo canastra", "EMPORIO", { requiresKitchen: false }),
      produto("Cachaca de Minas", "EMPORIO", { requiresKitchen: false, status: "SOB_ENCOMENDA" }),
    ],
    skipDuplicates: true,
  });
});

afterAll(async () => {
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

const meus = <T extends { name: string }>(itens: T[]) => itens.filter((i) => i.name.startsWith(PFX));
const nomes = <T extends { name: string }>(itens: T[]) => meus(itens).map((i) => i.name.slice(PFX.length)).sort();

describe("RC2 · CARDÁPIO = refeição", () => {
  it("assados vêm do catálogo real, sem as marmitas (o montador resolve)", async () => {
    const menu = await getPublicMenu();
    const m = cardapioMerchandising(menu, MARMITA_PRODUTOS.map((n) => `${PFX}${n}`));
    expect(nomes(m.assados)).toEqual(["Costela 1kg", "Frango Assado Inteiro"]);
    expect(nomes(m.resolvidosPorMontador)).toEqual(["Marmita de Costela G", "Marmita de Frango G"]);
  });

  it("congelados e Casa & Churrasco NÃO aparecem na vitrine do cardápio", async () => {
    const menu = await getPublicMenu();
    const m = cardapioMerchandising(menu, MARMITA_PRODUTOS.map((n) => `${PFX}${n}`));
    const vitrine = [...m.assados, ...m.acompanhamentos].map((i) => i.name);
    expect(vitrine).not.toContain(`${PFX}Coxinha congelada`);
    expect(vitrine).not.toContain(`${PFX}Panela de ferro`);
    expect(nomes(m.movidosParaEmporio)).toEqual(["Coxinha congelada", "Panela de ferro"]);
  });

  it("acompanhamento real entra na seção 4", async () => {
    const menu = await getPublicMenu();
    const m = cardapioMerchandising(menu, []);
    expect(nomes(m.acompanhamentos)).toContain("Arroz Branco");
  });

  it("nenhum produto do catálogo some: todo item cai em exatamente um balde", async () => {
    const menu = await getPublicMenu();
    const m = cardapioMerchandising(menu, MARMITA_PRODUTOS.map((n) => `${PFX}${n}`));
    const doMenu = meus(menu.flatMap((c) => c.items)).length;
    const somados = meus([
      ...m.combosProntos, ...m.assados, ...m.acompanhamentos, ...m.movidosParaEmporio, ...m.resolvidosPorMontador,
    ]).length;
    expect(somados).toBe(doMenu);
  });
});

describe("RC2 · EMPÓRIO = levar para casa", () => {
  it("congelados, Minas pronta entrega e Casa & Churrasco em seções próprias", async () => {
    const [menu, emporio] = await Promise.all([getPublicMenu(), getEmporioMenu()]);
    const e = emporioMerchandising(menu, emporio);
    expect(nomes(e.congelados)).toEqual(["Coxinha congelada"]);
    expect(nomes(e.casaChurrasco)).toEqual(["Panela de ferro"]);
    expect(nomes(e.minasProntaEntrega)).toEqual(["Queijo canastra"]);
    expect(nomes(e.minasSobEncomenda)).toEqual(["Cachaca de Minas"]);
  });

  it("MERCHANDISING não muda OPERAÇÃO: o congelado continua com o mesmo tipo no banco", async () => {
    const antes = await prisma.product.findFirst({
      where: { name: `${PFX}Coxinha congelada` },
      select: { category: true, requiresKitchen: true, status: true, availableDays: true },
    });
    const [menu, emporio] = await Promise.all([getPublicMenu(), getEmporioMenu()]);
    emporioMerchandising(menu, emporio); // ler a vitrine não escreve nada
    const depois = await prisma.product.findFirst({
      where: { name: `${PFX}Coxinha congelada` },
      select: { category: true, requiresKitchen: true, status: true, availableDays: true },
    });
    expect(depois).toEqual(antes);
    expect(depois?.category).toBe("CONGELADOS");
    expect(depois?.requiresKitchen).toBe(false);
  });

  it("nada de cozinha vaza para o Empório", async () => {
    const [menu, emporio] = await Promise.all([getPublicMenu(), getEmporioMenu()]);
    const e = emporioMerchandising(menu, emporio);
    const loja = [...e.congelados, ...e.minasProntaEntrega, ...e.casaChurrasco, ...e.outrosProntaEntrega];
    expect(meus(loja).every((i) => !i.requiresKitchen)).toBe(true);
  });
});

describe("RC2 · descoberta preservada", () => {
  it("todo produto visível continua alcançável por Cardápio OU Empório", async () => {
    const [menu, emporio] = await Promise.all([getPublicMenu(), getEmporioMenu()]);
    const card = cardapioMerchandising(menu, MARMITA_PRODUTOS.map((n) => `${PFX}${n}`));
    const loja = emporioMerchandising(menu, emporio);

    const naVitrine = new Set(
      [
        ...card.combosProntos, ...card.assados, ...card.acompanhamentos,
        ...loja.congelados, ...loja.minasProntaEntrega, ...loja.casaChurrasco, ...loja.outrosProntaEntrega,
        ...loja.minasSobEncomenda,
      ].map((i) => i.id),
    );
    const meusItens = meus([...menu.flatMap((c) => c.items), ...emporio]);
    const forasDaVitrine = meusItens.filter((i) => !naVitrine.has(i.id));
    // Só as marmitas ficam fora — e elas são vendidas pelo montador, com URL viva.
    expect(forasDaVitrine.map((i) => i.name.slice(PFX.length)).sort()).toEqual([
      "Marmita de Costela G",
      "Marmita de Frango G",
    ]);
  });

  it("os itens que saíram da vitrine continuam com URL canônica válida", async () => {
    const menu = await getPublicMenu();
    const m = cardapioMerchandising(menu, MARMITA_PRODUTOS.map((n) => `${PFX}${n}`));
    for (const item of meus(m.resolvidosPorMontador)) {
      expect(publicItemPath(item)).toMatch(/^\/cardapio\/produto\/uxrc2-marmita-de-/);
    }
  });
});
