import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

/**
 * RC3-A.1 §8/§9 — o item de Minas aberto direto pela URL.
 *
 * Desde o RC2 os itens `SOB_ENCOMENDA` do Empório saem da vitrine quando não há viagem
 * de compra aberta, **mas a URL e o sitemap continuam vivos**. Ou seja: alguém chega
 * neles pelo Google. Este teste usa o banco de verdade para provar as duas pontas do
 * gate — com e sem viagem — e que o destino nunca é o fluxo de assados.
 *
 * O teste de componente (`tests/components/sob-encomenda-routing.test.tsx`) prova a UI;
 * aqui provamos a fonte do contexto: `listOpenSupplyTrips`, que é o que a página lê.
 */
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});

import { prisma } from "@/lib/prisma";
import { getPublicMenuItem } from "@/server/services/public-menu.service";
import { listOpenSupplyTrips } from "@/server/services/supply-trip.service";
import { destinoDeItemSobEncomenda } from "@/domain/public-order-destination";

const PFX = "uxrc3b-";
const SLUG = `${PFX}queijo-parmesao-defumado`;
let produtoId = "";

const daqui = (dias: number) => new Date(Date.now() + dias * 86_400_000);

beforeAll(async () => {
  await prisma.supplyTrip.deleteMany({ where: { notes: { startsWith: PFX } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  const p = await prisma.product.create({
    data: {
      name: `${PFX}Queijo Parmesao Defumado`,
      slug: SLUG,
      category: "EMPORIO" as never,
      status: "SOB_ENCOMENDA" as never,
      salePrice: "47.00",
      totalCost: "20.0000",
      active: true,
      showInMenu: true,
      requiresKitchen: false,
    },
  });
  produtoId = p.id;
});

afterAll(async () => {
  await prisma.supplyTrip.deleteMany({ where: { notes: { startsWith: PFX } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

/** Reproduz o que a página de detalhe faz: carrega o item e pergunta se há viagem. */
async function destinoDaPaginaDeDetalhe(idOuSlug: string) {
  const [item, viagens] = await Promise.all([
    getPublicMenuItem("PRODUTO", idOuSlug),
    listOpenSupplyTrips(1),
  ]);
  if (!item) throw new Error("item não encontrado");
  return {
    item,
    viagemAberta: viagens.length > 0,
    destino: destinoDeItemSobEncomenda(item, { viagemAberta: viagens.length > 0 }),
  };
}

describe("Minas SOB_ENCOMENDA — URL direta SEM viagem aberta (§8)", () => {
  it("a URL continua viva e o item é encontrado pelo slug", async () => {
    const { item } = await destinoDaPaginaDeDetalhe(SLUG);
    expect(item.slug).toBe(SLUG);
    expect(item.sobEncomenda).toBe(true);
  });

  it("não há viagem aberta em staging por padrão", async () => {
    const { viagemAberta } = await destinoDaPaginaDeDetalhe(SLUG);
    expect(viagemAberta).toBe(false);
  });

  it("o destino NÃO é /encomenda/assados — é o fato de que não há viagem", async () => {
    const { destino } = await destinoDaPaginaDeDetalhe(SLUG);
    expect(destino.tipo).toBe("indisponivel");
    if (destino.tipo !== "indisponivel") throw new Error("deveria estar indisponível");
    expect(destino.aviso).toMatch(/viagem/i);
  });
});

describe("Minas SOB_ENCOMENDA — COM viagem aberta (§9)", () => {
  beforeAll(async () => {
    await prisma.supplyTrip.create({
      data: {
        tripDate: daqui(7),
        cutoffAt: daqui(3),
        status: "AGENDADA" as never,
        notes: `${PFX}viagem de teste`,
      },
    });
  });

  afterAll(async () => {
    await prisma.supplyTrip.deleteMany({ where: { notes: { startsWith: PFX } } });
  });

  it("a viagem aberta é vista pela mesma fonte que a página usa", async () => {
    const { viagemAberta } = await destinoDaPaginaDeDetalhe(SLUG);
    expect(viagemAberta).toBe(true);
  });

  it("o destino passa a ser o fluxo de encomenda do Empório — nunca os assados", async () => {
    const { destino } = await destinoDaPaginaDeDetalhe(SLUG);
    expect(destino).toEqual({
      tipo: "rota",
      href: "/emporio/encomenda",
      rotulo: "Encomendar na próxima viagem",
    });
  });

  it("uma viagem com cutoff vencido não conta como aberta", async () => {
    await prisma.supplyTrip.updateMany({
      where: { notes: { startsWith: PFX } },
      data: { cutoffAt: daqui(-1) },
    });
    const { viagemAberta, destino } = await destinoDaPaginaDeDetalhe(SLUG);
    expect(viagemAberta).toBe(false);
    expect(destino.tipo).toBe("indisponivel");
    await prisma.supplyTrip.updateMany({
      where: { notes: { startsWith: PFX } },
      data: { cutoffAt: daqui(3) },
    });
  });
});
