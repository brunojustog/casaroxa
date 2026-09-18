import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

/**
 * RC3-A §8 — o catálogo do fluxo avançado `/encomenda/assados`, com o BANCO de verdade.
 *
 * O teste de domínio (`src/domain/merchandising.test.ts`) prova a regra com fixtures;
 * aqui provamos que o dado real chega nela do jeito certo — em especial que os
 * congelados, que antes apareciam em `/encomenda`, ficaram para trás quando o RC2 deu
 * a eles uma casa comercial só (o Empório).
 */
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});

import { prisma } from "@/lib/prisma";
import { getPublicMenu } from "@/server/services/public-menu.service";
import { encomendaAssadosCatalog } from "@/domain/merchandising";
import { MARMITA_PRODUTOS } from "@/domain/monte-sua-marmita";

const PFX = "uxrc3-";
const MARMITAS = MARMITA_PRODUTOS.map((n) => `${PFX}${n}`);

const produto = (nome: string, category: string, over: Record<string, unknown> = {}) => ({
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
      produto("Frango Assado Inteiro", "FRANGO"),
      produto("Costela 1kg", "COSTELA"),
      produto("Costela 500g", "COSTELA"),
      produto("Arroz Branco", "ACOMPANHAMENTOS"),
      produto("Itubaina", "BEBIDAS"),
      produto("Marmita de Costela G", "COSTELA", { availableDays: "SAB" }),
      produto("Marmita de Frango G", "FRANGO", { availableDays: "SAB" }),
      // prateleira: o RC2 mandou para o Empório
      produto("Coxinha congelada", "CONGELADOS", { requiresKitchen: false }),
      produto("Panela de ferro", "CASA_CHURRASCO", { requiresKitchen: false }),
      produto("Queijo canastra", "EMPORIO", { requiresKitchen: false }),
      // fora da vitrine: não pode vazar para lugar nenhum
      produto("Coxa e Sobrecoxa 6 un", "FRANGO", { showInMenu: false }),
    ],
    skipDuplicates: true,
  });
});

afterAll(async () => {
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

const meus = <T extends { name: string }>(itens: T[]) => itens.filter((i) => i.name.startsWith(PFX));
const nomes = <T extends { name: string }>(itens: T[]) =>
  meus(itens)
    .map((i) => i.name.slice(PFX.length))
    .sort();

const catalogo = async () => encomendaAssadosCatalog(await getPublicMenu(), MARMITAS);

describe("RC3-A · catálogo de /encomenda/assados", () => {
  it("oferece assados e acompanhamentos da cozinha", async () => {
    const c = await catalogo();
    expect(nomes(c.assados)).toEqual(["Costela 1kg", "Costela 500g", "Frango Assado Inteiro"]);
    expect(nomes(c.acompanhamentos)).toEqual(["Arroz Branco", "Itubaina"]);
  });

  it("CONGELADOS, EMPORIO e CASA_CHURRASCO ficam de fora (uma casa comercial por família)", async () => {
    const c = await catalogo();
    const oferecidos = c.itens.map((i) => i.name);
    for (const fora of ["Coxinha congelada", "Panela de ferro", "Queijo canastra"]) {
      expect(oferecidos).not.toContain(`${PFX}${fora}`);
    }
    expect(nomes(c.foraDoFluxo.prateleira)).toEqual(["Coxinha congelada", "Panela de ferro"]);
  });

  it("todo item oferecido depende da cozinha — o discriminador é estrutural", async () => {
    const c = await catalogo();
    expect(meus(c.itens).every((i) => i.requiresKitchen)).toBe(true);
  });

  it("marmitas não duplicam descoberta (o montador é a porta delas)", async () => {
    const c = await catalogo();
    expect(nomes(c.itens)).not.toContain("Marmita de Costela G");
    expect(nomes(c.foraDoFluxo.montador)).toEqual([
      "Marmita de Costela G",
      "Marmita de Frango G",
    ]);
  });

  it("nada fora da vitrine vaza — inclusive a Coxa, que segue oculta", async () => {
    const c = await catalogo();
    const tudo = [...c.itens, ...c.foraDoFluxo.prateleira, ...c.foraDoFluxo.montador];
    expect(tudo.some((i) => /coxa e sobrecoxa/i.test(i.name))).toBe(false);
  });

  it("o catálogo é derivado, não consultado: nenhuma chamada nova ao banco", async () => {
    const menu = await getPublicMenu();
    const antes = await prisma.product.count();
    encomendaAssadosCatalog(menu, MARMITAS);
    encomendaAssadosCatalog(menu, MARMITAS);
    expect(await prisma.product.count()).toBe(antes);
    // e é determinístico
    expect(encomendaAssadosCatalog(menu, MARMITAS)).toEqual(
      encomendaAssadosCatalog(menu, MARMITAS),
    );
  });
});
