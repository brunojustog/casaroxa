import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});

import { prisma } from "@/lib/prisma";
import { applyEarnForSale } from "@/server/services/loyalty.service";

/**
 * Regra do cupom de fidelidade (2026-09): validade 15 dias. O auto-redeem em
 * loop (várias faixas numa venda grande) é preservado.
 * (Mínimo de compra R$ 60 e "1 cupom ativo por cliente" ficaram pra um GO próprio.)
 */

const PFX = "loyrules-";
let customerId: string;

async function clearCoupons() {
  await prisma.loyaltyTransaction.deleteMany({ where: { customerId } });
  await prisma.coupon.deleteMany({
    where: { description: { contains: customerId } },
  });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
}

async function freshSale(revenue: number): Promise<string> {
  const s = await prisma.sale.create({
    data: {
      status: "CONCLUIDA",
      customerName: `${PFX}sale`,
      customerId,
      totalRevenue: revenue.toFixed(2),
      couponDiscount: "0.00",
    },
    select: { id: true },
  });
  return s.id;
}

async function fidCoupons() {
  return prisma.coupon.findMany({
    where: { description: { contains: customerId } },
    orderBy: { createdAt: "asc" },
  });
}

beforeAll(async () => {
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
  const c = await prisma.customer.create({
    data: { name: `${PFX}cliente`, phone: `${PFX}5514900000091` },
    select: { id: true },
  });
  customerId = c.id;
});

beforeEach(async () => {
  await clearCoupons();
  await prisma.customer.update({
    where: { id: customerId },
    data: { loyaltyPoints: 0 },
  });
});

afterAll(async () => {
  await clearCoupons();
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.$disconnect();
});

describe("Regras do cupom de fidelidade", () => {
  it("cupom gerado tem valor R$10 e validade ~15 dias", async () => {
    const saleId = await freshSale(100); // 100 pts → 1 resgate
    await prisma.$transaction((tx) => applyEarnForSale(tx, saleId));

    const coupons = await fidCoupons();
    expect(coupons.length).toBe(1);
    const cp = coupons[0];
    expect(Number(cp.value)).toBe(10);
    const days =
      (cp.validUntil!.getTime() - Date.now()) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(14);
    expect(days).toBeLessThan(16);
  });

  it("venda grande cruza várias faixas (auto-redeem em loop preservado)", async () => {
    const saleId = await freshSale(250); // 250 pts → 2 resgates (250→150→50)
    await prisma.$transaction((tx) => applyEarnForSale(tx, saleId));

    const coupons = await fidCoupons();
    expect(coupons.length).toBe(2);
    for (const cp of coupons) expect(Number(cp.value)).toBe(10);
  });
});
