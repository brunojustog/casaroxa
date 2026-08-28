import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});

import { prisma } from "@/lib/prisma";
import { applyEarnForSale } from "@/server/services/loyalty.service";

/**
 * DATA-009 — invariant de banco: 1 LoyaltyTransaction EARN por Sale.
 *
 * Após a correção (índice único parcial `ux_loyalty_earn_one_per_sale` +
 * CHECK `loyalty_earn_requires_sale`, e `applyEarnForSale` usando createMany
 * skipDuplicates = ON CONFLICT DO NOTHING), os casos B (concorrente) e C
 * (ORM direto) que antes duplicavam agora respeitam o invariant.
 *
 * Requer o índice/CHECK aplicados no banco de teste (Postgres real, 5544).
 */

const PFX = "data009-";
let customerId: string;

async function clearAll() {
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { name: { startsWith: PFX } } } });
  await prisma.coupon.deleteMany({ where: { description: { contains: PFX } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
}

async function freshSale(revenue = 50): Promise<string> {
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

async function earnRows(saleId: string): Promise<number> {
  return prisma.loyaltyTransaction.count({ where: { saleId, type: "EARN" } });
}
async function resetCustomerBalance() {
  await prisma.customer.update({ where: { id: customerId }, data: { loyaltyPoints: 0 } });
}

beforeAll(async () => {
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
  const c = await prisma.customer.create({
    data: { name: `${PFX}cliente`, phone: `${PFX}5514900000090` },
    select: { id: true },
  });
  customerId = c.id;
  await clearAll();
});

afterAll(async () => {
  await clearAll();
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.$disconnect();
});

describe("DATA-009 — unicidade do EARN (pós-correção)", () => {
  it("A) sequencial: 2ª chamada no-op → 1 EARN", async () => {
    const saleId = await freshSale();
    await prisma.$transaction((tx) => applyEarnForSale(tx, saleId));
    await prisma.$transaction((tx) => applyEarnForSale(tx, saleId));
    expect(await earnRows(saleId)).toBe(1);
  });

  it("B) CONCORRENTE: 2 applyEarnForSale simultâneos na MESMA Sale → 1 EARN (8 rodadas)", async () => {
    let maxEarn = 0;
    for (let round = 0; round < 8; round++) {
      const saleId = await freshSale(50 + round);
      const r = await Promise.allSettled([
        prisma.$transaction((tx) => applyEarnForSale(tx, saleId)),
        prisma.$transaction((tx) => applyEarnForSale(tx, saleId)),
      ]);
      // nenhuma das duas transações pode ter rejeitado por erro de constraint
      for (const p of r) expect(p.status, JSON.stringify(p)).toBe("fulfilled");
      maxEarn = Math.max(maxEarn, await earnRows(saleId));
    }
    expect(maxEarn).toBe(1);
  });

  it("C) ORM direto: inserir 2 EARN com o mesmo saleId → banco RECUSA a 2ª", async () => {
    const saleId = await freshSale();
    await prisma.loyaltyTransaction.create({
      data: { customerId, type: "EARN", points: 50, balanceAfter: 50, saleId },
    });
    await expect(
      prisma.loyaltyTransaction.create({
        data: { customerId, type: "EARN", points: 50, balanceAfter: 100, saleId },
      }),
    ).rejects.toThrow();
  });

  it("D) eventos legítimos distintos: Sales diferentes → 1 EARN cada", async () => {
    const s1 = await freshSale();
    const s2 = await freshSale();
    await prisma.$transaction((tx) => applyEarnForSale(tx, s1));
    await prisma.$transaction((tx) => applyEarnForSale(tx, s2));
    expect(await earnRows(s1)).toBe(1);
    expect(await earnRows(s2)).toBe(1);
  });

  it("E) REDEEM/ADJUST (saleId NULL) coexistem e não confundem com EARN", async () => {
    await prisma.loyaltyTransaction.createMany({
      data: [
        { customerId, type: "REDEEM", points: 100, balanceAfter: 0, notes: `${PFX}r1` },
        { customerId, type: "REDEEM", points: 100, balanceAfter: 0, notes: `${PFX}r2` },
        { customerId, type: "ADJUST", points: 5, balanceAfter: 5, notes: `${PFX}a1` },
        { customerId, type: "ADJUST", points: 5, balanceAfter: 10, notes: `${PFX}a2` },
      ],
    });
    expect(await prisma.loyaltyTransaction.count({ where: { customerId, type: "REDEEM", notes: { startsWith: PFX } } })).toBe(2);
    expect(await prisma.loyaltyTransaction.count({ where: { customerId, type: "ADJUST", notes: { startsWith: PFX } } })).toBe(2);
    await prisma.loyaltyTransaction.deleteMany({ where: { customerId, notes: { startsWith: PFX } } });
  });

  it("F) rollback + retry: tx abortada não deixa EARN; retry credita 1", async () => {
    const saleId = await freshSale();
    await expect(
      prisma.$transaction(async (tx) => {
        await applyEarnForSale(tx, saleId);
        throw new Error("aborta antes do commit");
      }),
    ).rejects.toThrow();
    expect(await earnRows(saleId)).toBe(0);
    await prisma.$transaction((tx) => applyEarnForSale(tx, saleId));
    expect(await earnRows(saleId)).toBe(1);
  });

  it("G) CHECK: EARN com saleId NULL é recusado pelo banco", async () => {
    await expect(
      prisma.loyaltyTransaction.create({
        data: { customerId, type: "EARN", points: 10, balanceAfter: 10, saleId: null },
      }),
    ).rejects.toThrow();
  });

  it("H) o perdedor da corrida NÃO envenena a transação chamadora (createMany, não create→catch)", async () => {
    const saleId = await freshSale();
    // 1º caller credita fora; 2º caller roda dentro de uma tx maior que continua depois.
    await prisma.$transaction((tx) => applyEarnForSale(tx, saleId));
    const okAfter = await prisma.$transaction(async (tx) => {
      const res = await applyEarnForSale(tx, saleId); // perdedor → no-op (null)
      // a transação chamadora precisa continuar funcionando normalmente
      const count = await tx.customer.count();
      return { res, count };
    });
    expect(okAfter.res).toBeNull();
    expect(okAfter.count).toBeGreaterThanOrEqual(1);
    expect(await earnRows(saleId)).toBe(1);
  });

  it("I) retry após 'commit desconhecido': re-chamar depois de já ter creditado → segue 1", async () => {
    const saleId = await freshSale();
    await prisma.$transaction((tx) => applyEarnForSale(tx, saleId)); // 1º commit
    // caller não sabe se terminou e re-tenta
    const r = await prisma.$transaction((tx) => applyEarnForSale(tx, saleId));
    expect(r).toBeNull();
    expect(await earnRows(saleId)).toBe(1);
  });

  it("G/Step5) Sales DISTINTAS simultâneas do mesmo customer → 2 EARN, saldo/balanceAfter coerentes (abaixo do limiar de resgate, sem redeem)", async () => {
    // 30+30 = 60 < 100 (REDEEM_THRESHOLD) → não dispara auto-resgate, isola o ledger.
    await resetCustomerBalance();
    const s1 = await freshSale(30);
    const s2 = await freshSale(30);
    const r = await Promise.allSettled([
      prisma.$transaction((tx) => applyEarnForSale(tx, s1)),
      prisma.$transaction((tx) => applyEarnForSale(tx, s2)),
    ]);
    for (const p of r) expect(p.status, JSON.stringify(p)).toBe("fulfilled");
    expect(await earnRows(s1)).toBe(1);
    expect(await earnRows(s2)).toBe(1);
    // saldo = 60 (30+30): increments serializados no lock da row do customer, nada perdido/dobrado
    const cust = await prisma.customer.findUniqueOrThrow({ where: { id: customerId }, select: { loyaltyPoints: true } });
    expect(cust.loyaltyPoints).toBe(60);
    // balanceAfter coerentes/monotônicos: {30, 60} (prova de ausência de 2ª race no ledger)
    const rows = await prisma.loyaltyTransaction.findMany({
      where: { saleId: { in: [s1, s2] }, type: "EARN" },
      select: { balanceAfter: true },
      orderBy: { balanceAfter: "asc" },
    });
    expect(rows.map((x) => x.balanceAfter)).toEqual([30, 60]);
    await resetCustomerBalance();
  });

  it("G/Step5-b) exatamente no limiar (50+50=100) simultâneas → 100 pontos creditados, 1 auto-resgate correto, saldo 0", async () => {
    // caracteriza o cruzamento do limiar sob concorrência: 2 EARN + exatamente 1 REDEEM.
    await resetCustomerBalance();
    await prisma.coupon.deleteMany({ where: { description: { contains: customerId } } });
    const s1 = await freshSale(50);
    const s2 = await freshSale(50);
    const r = await Promise.allSettled([
      prisma.$transaction((tx) => applyEarnForSale(tx, s1)),
      prisma.$transaction((tx) => applyEarnForSale(tx, s2)),
    ]);
    for (const p of r) expect(p.status, JSON.stringify(p)).toBe("fulfilled");
    expect(await earnRows(s1)).toBe(1);
    expect(await earnRows(s2)).toBe(1);
    const earnSum = await prisma.loyaltyTransaction.aggregate({ where: { customerId, type: "EARN", saleId: { in: [s1, s2] } }, _sum: { points: true } });
    expect(earnSum._sum.points).toBe(100); // 100 pontos ganhos no total
    const redeems = await prisma.loyaltyTransaction.count({ where: { customerId, type: "REDEEM" } });
    expect(redeems).toBeGreaterThanOrEqual(1); // pelo menos 1 resgate ao cruzar 100
    const cust = await prisma.customer.findUniqueOrThrow({ where: { id: customerId }, select: { loyaltyPoints: true } });
    // 100 ganhos − 100 (um resgate) = 0; nunca negativo, nunca >100 sem resgate
    expect(cust.loyaltyPoints).toBe(0);
    await prisma.loyaltyTransaction.deleteMany({ where: { customerId, type: "REDEEM" } });
    await prisma.coupon.deleteMany({ where: { description: { contains: customerId } } });
    await resetCustomerBalance();
  });
});
