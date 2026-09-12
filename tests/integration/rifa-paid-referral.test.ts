import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
// RIFA PAGA (feat/rifa-paga) — indicação em rifa paga: bônus ao indicador SÓ quando o pagamento confirma.
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
});
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn().mockResolvedValue({ ok: true }) }));

import { prisma } from "@/lib/prisma";
import { confirmRaffleEntriesFromPayment } from "@/server/services/raffle.service";

const PFX = "rifapref-";
let referrer = "", referred = "", loner = "";
let n = 0;

async function mkCustomer(tag: string) {
  return (await prisma.customer.create({ data: { name: `${PFX}${tag}`, phone: `55149${Math.floor(1e7 + Math.random() * 8e7)}` }, select: { id: true } })).id;
}
async function mkPaidRaffle() {
  return (await prisma.raffle.create({
    data: {
      name: `${PFX}r${n++}`, opensAt: new Date(Date.now() - 86400000), closesAt: new Date(Date.now() + 86400000),
      ticketPriceCents: 2000, totalNumbers: 100, status: "OPEN",
      prizes: { create: [{ position: 1, description: "Cesta" }] },
    },
    select: { id: true },
  })).id;
}
// simula o que o initiate faz: cria o OnlinePayment (com indicador) + entries pendentes vinculadas.
async function mkPendingPurchase(raffleId: string, customerId: string, numbers: number[], refId: string | null) {
  const pay = await prisma.onlinePayment.create({
    data: {
      raffleId, customerId, raffleReferrerCustomerId: refId && refId !== customerId ? refId : null,
      asaasCustomerId: "cus_t", asaasPaymentId: `pay_${PFX}${n++}`, billingType: "PIX",
      value: (numbers.length * 20).toFixed(2), status: "PENDING", initiationState: "ACTIVE",
      dueDate: new Date(Date.now() + 86400000),
    },
    select: { id: true },
  });
  for (const num of numbers) {
    await prisma.raffleEntry.create({ data: { raffleId, customerId, number: num, confirmed: false, onlinePaymentId: pay.id } });
  }
  return pay.id;
}
const confirmedFor = (raffleId: string, customerId: string) => prisma.raffleEntry.count({ where: { raffleId, customerId, confirmed: true } });

beforeAll(async () => {
  referrer = await mkCustomer("indicador");
  referred = await mkCustomer("amigo");
  loner = await mkCustomer("sozinho");
});
afterAll(async () => {
  const rs = await prisma.raffle.findMany({ where: { name: { startsWith: PFX } }, select: { id: true } });
  const ids = rs.map((r) => r.id);
  await prisma.raffleReferral.deleteMany({ where: { raffleId: { in: ids } } }).catch(() => {});
  await prisma.raffleEntry.deleteMany({ where: { raffleId: { in: ids } } }).catch(() => {});
  await prisma.onlinePayment.deleteMany({ where: { raffleId: { in: ids } } }).catch(() => {});
  await prisma.rafflePrize.deleteMany({ where: { raffleId: { in: ids } } }).catch(() => {});
  await prisma.raffle.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

describe("indicação em rifa paga", () => {
  it("pagamento confirma → indicado quita seus números E indicador ganha 1 número-bônus", async () => {
    const rid = await mkPaidRaffle();
    const pay = await mkPendingPurchase(rid, referred, [10, 11], referrer);
    await confirmRaffleEntriesFromPayment(pay);
    expect(await confirmedFor(rid, referred)).toBe(2); // seus 2 números confirmados
    expect(await confirmedFor(rid, referrer)).toBe(1); // bônus
    const ref = await prisma.raffleReferral.findUnique({ where: { raffleId_referredCustomerId: { raffleId: rid, referredCustomerId: referred } } });
    expect(ref?.awardedEntryId).toBeTruthy();
  });

  it("idempotente: reprocessar o webhook não dá bônus em dobro", async () => {
    const rid = await mkPaidRaffle();
    const pay = await mkPendingPurchase(rid, referred, [10], referrer);
    await confirmRaffleEntriesFromPayment(pay);
    await confirmRaffleEntriesFromPayment(pay); // replay
    expect(await confirmedFor(rid, referrer)).toBe(1); // ainda 1
  });

  it("sem indicador → nenhum bônus", async () => {
    const rid = await mkPaidRaffle();
    const pay = await mkPendingPurchase(rid, referred, [10], null);
    await confirmRaffleEntriesFromPayment(pay);
    expect(await confirmedFor(rid, referrer)).toBe(0);
    expect(await confirmedFor(rid, referred)).toBe(1);
  });

  it("auto-indicação é ignorada (indicador = comprador)", async () => {
    const rid = await mkPaidRaffle();
    const pay = await mkPendingPurchase(rid, loner, [10], loner);
    await confirmRaffleEntriesFromPayment(pay);
    expect(await confirmedFor(rid, loner)).toBe(1); // só o número comprado, sem bônus extra
  });
});
