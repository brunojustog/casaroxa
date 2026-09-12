import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
// RIFA PAGA (feat/rifa-paga) — sorteio auditável pela Loteria Federal, contra Postgres real (staging).
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
});
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn().mockResolvedValue({ ok: true }) }));

import { prisma } from "@/lib/prisma";
import { drawNextPrizeAuditable } from "@/server/services/raffle.service";

const PFX = "rifadraw-";
let userId = "";
let c: Record<string, string> = {};

async function mkCustomer(tag: string) {
  const cust = await prisma.customer.create({ data: { name: `${PFX}${tag}`, phone: `55149${Math.floor(1e7 + Math.random() * 8e7)}` }, select: { id: true } });
  c[tag] = cust.id;
  return cust.id;
}
// cria rifa LOTERIA_FEDERAL com N prêmios; entries = [{customerTag, number}] todas confirmadas.
async function mkRaffle(opts: { prizes: number; totalNumbers?: number; drawDigits?: number; entries: { tag: string; number: number }[]; method?: "LOTERIA_FEDERAL" | "MANUAL" }) {
  const r = await prisma.raffle.create({
    data: {
      name: `${PFX}r${Math.random().toString(36).slice(2, 7)}`,
      opensAt: new Date(Date.now() - 86400000), closesAt: new Date(Date.now() - 3600000),
      ticketPriceCents: 2000, totalNumbers: opts.totalNumbers ?? 100, drawDigits: opts.drawDigits ?? 2,
      drawMethod: (opts.method ?? "LOTERIA_FEDERAL") as never, status: "OPEN",
      prizes: { create: Array.from({ length: opts.prizes }, (_, i) => ({ position: i + 1, description: `Prêmio ${i + 1}` })) },
    },
    select: { id: true },
  });
  for (const e of opts.entries) {
    await prisma.raffleEntry.create({ data: { raffleId: r.id, customerId: c[e.tag], number: e.number, confirmed: true } });
  }
  return r.id;
}
const prizesOf = (raffleId: string) => prisma.rafflePrize.findMany({ where: { raffleId }, orderBy: { position: "asc" }, include: { winnerEntry: { include: { customer: { select: { name: true } } } } } });
const statusOf = async (id: string) => (await prisma.raffle.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { name: `${PFX}u`, email: `${PFX}u@x.local`, passwordHash: "x", role: "ADMIN" } as never, select: { id: true } })).id;
  await Promise.all(["ana", "bruno", "carla", "diego"].map(mkCustomer));
});
beforeEach(() => vi.clearAllMocks());
afterAll(async () => {
  const rs = await prisma.raffle.findMany({ where: { name: { startsWith: PFX } }, select: { id: true } });
  await prisma.rafflePrize.updateMany({ where: { raffleId: { in: rs.map((r) => r.id) } }, data: { winnerEntryId: null } }).catch(() => {});
  await prisma.raffleEntry.deleteMany({ where: { raffleId: { in: rs.map((r) => r.id) } } }).catch(() => {});
  await prisma.rafflePrize.deleteMany({ where: { raffleId: { in: rs.map((r) => r.id) } } }).catch(() => {});
  await prisma.raffle.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
  await prisma.$disconnect();
});

describe("drawNextPrizeAuditable — apuração pela Loteria Federal", () => {
  it("número vendido igual aos 2 últimos dígitos do 1º prêmio → vence; grava auditoria; rifa DRAWN", async () => {
    const rid = await mkRaffle({ prizes: 1, entries: [{ tag: "ana", number: 47 }, { tag: "bruno", number: 10 }, { tag: "carla", number: 88 }] });
    const res = await drawNextPrizeAuditable(rid, userId, { federalContest: "5947", federalPrize: "74147" });
    expect(res.winnerNumber).toBe(47);
    expect(res.baseCandidate).toBe(47);
    expect(res.customerName).toBe(`${PFX}ana`);
    expect(res.isFinalPrize).toBe(true);
    const [p] = await prizesOf(rid);
    expect(p.winningNumber).toBe(47);
    expect(p.federalPrize).toBe("74147");
    expect(p.winnerEntry?.customer.name).toBe(`${PFX}ana`);
    expect(await statusOf(rid)).toBe("DRAWN");
  });

  it("número do candidato não vendido → próximo vendido acima (circular)", async () => {
    const rid = await mkRaffle({ prizes: 1, entries: [{ tag: "ana", number: 10 }, { tag: "bruno", number: 50 }, { tag: "carla", number: 88 }] });
    const res = await drawNextPrizeAuditable(rid, userId, { federalContest: "5947", federalPrize: "74147" }); // 47 não vendido
    expect(res.baseCandidate).toBe(47);
    expect(res.winnerNumber).toBe(50);
  });

  it("multi-prêmio: 1 cliente = 1 prêmio (quem já ganhou sai do pool do próximo)", async () => {
    // ana=47, bruno=48. 2 prêmios. Sorteia 2º lugar com 1º-prêmio-federal ...47 → ana(47).
    // Depois 1º lugar com federal ...47 de novo → ana já ganhou, sobe pro próximo vendido → bruno(48).
    const rid = await mkRaffle({ prizes: 2, entries: [{ tag: "ana", number: 47 }, { tag: "bruno", number: 48 }] });
    const r2 = await drawNextPrizeAuditable(rid, userId, { federalContest: "5947", federalPrize: "22247" });
    expect(r2.prizePosition).toBe(2);
    expect(r2.winnerNumber).toBe(47);
    expect(r2.isFinalPrize).toBe(false);
    const r1 = await drawNextPrizeAuditable(rid, userId, { federalContest: "5947", federalPrize: "33347" });
    expect(r1.prizePosition).toBe(1);
    expect(r1.winnerNumber).toBe(48); // ana fora → sobe pro bruno
    expect(r1.isFinalPrize).toBe(true);
    expect(await statusOf(rid)).toBe("DRAWN");
  });

  it("rifa MANUAL não pode ser apurada pela Federal", async () => {
    const rid = await mkRaffle({ prizes: 1, method: "MANUAL", entries: [{ tag: "ana", number: 47 }] });
    await expect(drawNextPrizeAuditable(rid, userId, { federalContest: "5947", federalPrize: "74147" })).rejects.toThrow(/Loteria Federal/i);
  });

  it("prêmio da Federal inválido → erro de negócio", async () => {
    const rid = await mkRaffle({ prizes: 1, entries: [{ tag: "ana", number: 47 }] });
    await expect(drawNextPrizeAuditable(rid, userId, { federalContest: "5947", federalPrize: "abc" })).rejects.toThrow();
  });
});
