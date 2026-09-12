import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
// RIFA PAGA (feat/rifa-paga) — campanhas + createRaffle estendida (prêmio↔produto, campanha, sorteio).
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
});
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn().mockResolvedValue({ ok: true }) }));

import { prisma } from "@/lib/prisma";
import {
  createRaffleCampaign,
  createRaffle,
  getRaffleCampaign,
  getRaffleCampaignBySlugPublic,
  deleteRaffleCampaign,
} from "@/server/services/raffle.service";

const PFX = "rifacamp-";
let productId = "";
const slug = `${PFX}natal-${Math.random().toString(36).slice(2, 7)}`;

// helper: monta um RaffleFormData mínimo (já "parseado")
function raffleData(over: Partial<any> = {}): any {
  return {
    name: `${PFX}rifa`, imageUrl: null, opensAt: new Date(Date.now() - 86400000),
    closesAt: new Date(Date.now() + 86400000), drawAt: new Date(Date.now() + 2 * 86400000),
    prizes: [{ position: 1, description: "Leitoa de Natal", productId, imageUrl: null }],
    ticketPriceCents: 2000, totalNumbers: 100, maxTicketsPerCustomer: 10, appOnly: false,
    campaignId: null, drawMethod: "LOTERIA_FEDERAL", drawDigits: 2, acceptsCard: true, status: "OPEN",
    ...over,
  };
}

beforeAll(async () => {
  productId = (await prisma.product.create({ data: { name: `${PFX}leitoa`, category: "COSTELA" as never, salePrice: "119.90", totalCost: "1.0000", active: true, imageUrl: "/menu/leitoa.jpg" }, select: { id: true } })).id;
});
afterAll(async () => {
  const camps = await prisma.raffleCampaign.findMany({ where: { name: { startsWith: PFX } }, select: { id: true } });
  const rs = await prisma.raffle.findMany({ where: { name: { startsWith: PFX } }, select: { id: true } });
  await prisma.rafflePrize.deleteMany({ where: { raffleId: { in: rs.map((r) => r.id) } } }).catch(() => {});
  await prisma.raffle.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.raffleCampaign.deleteMany({ where: { id: { in: camps.map((c) => c.id) } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

describe("campanha + createRaffle estendida", () => {
  it("cria campanha; slug duplicado → BusinessError", async () => {
    const camp = await createRaffleCampaign({ name: `${PFX}Natal`, slug, description: null, imageUrl: null, opensAt: new Date(Date.now() - 3600000), closesAt: new Date(Date.now() + 30 * 86400000), status: "OPEN" } as never);
    expect(camp.slug).toBe(slug);
    await expect(createRaffleCampaign({ name: `${PFX}Natal2`, slug, description: null, imageUrl: null, opensAt: new Date(), closesAt: new Date(Date.now() + 86400000), status: "DRAFT" } as never)).rejects.toThrow(/slug|link/i);
  });

  it("createRaffle vincula campanha + prêmio↔produto + método de sorteio; público por slug retorna a rifa", async () => {
    const camp = (await prisma.raffleCampaign.findUniqueOrThrow({ where: { slug } }));
    const r = await createRaffle(raffleData({ campaignId: camp.id }));
    expect(r.campaignId).toBe(camp.id);
    expect(r.drawMethod).toBe("LOTERIA_FEDERAL");
    expect(r.acceptsCard).toBe(true);
    expect(r.prizes[0].productId).toBe(productId);

    const full = await getRaffleCampaign(camp.id);
    expect(full?.raffles.some((x) => x.id === r.id)).toBe(true);

    const pub = await getRaffleCampaignBySlugPublic(slug);
    expect(pub?.raffles.some((x) => x.id === r.id)).toBe(true);
  });

  it("excluir campanha deixa a rifa AVULSA (campaignId null), não apaga a rifa", async () => {
    const camp = await prisma.raffleCampaign.findUniqueOrThrow({ where: { slug } });
    const r = await createRaffle(raffleData({ campaignId: camp.id, name: `${PFX}rifa2` }));
    await deleteRaffleCampaign(camp.id);
    const still = await prisma.raffle.findUnique({ where: { id: r.id }, select: { id: true, campaignId: true } });
    expect(still).not.toBeNull();
    expect(still?.campaignId).toBeNull();
  });
});
