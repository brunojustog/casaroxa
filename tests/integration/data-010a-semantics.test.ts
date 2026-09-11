import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error { }
  return { BusinessError };
});

import { prisma } from "@/lib/prisma";
import { cancelSale } from "@/server/services/sales.service";
import { cancelPurchase } from "@/server/services/purchase.service";

/**
 * DATA-010A — micro-gate SEMÂNTICO: simetria dos efeitos por estado de origem.
 * Reversão só do que realmente aconteceu, uma única vez, por ingrediente.
 * Postgres real. Cleanup no finally.
 */
const PFX = "d010asem-";
let adminId: string;

async function conns(): Promise<number> {
  const r = await prisma.$queryRawUnsafe<{ c: bigint }[]>("SELECT count(*)::int AS c FROM pg_stat_activity");
  return Number(r[0].c);
}
async function ingredient(): Promise<string> {
  const i = await prisma.ingredient.create({ data: { name: `${PFX}${Math.random().toString(36).slice(2, 8)}`, category: "OUTRO" as any, unit: "KG" as any, unitCost: "1.0000" }, select: { id: true } });
  return i.id;
}
async function cleanup() {
  await prisma.stockMovement.deleteMany({ where: { OR: [{ referenceType: "SALE_CANCEL" }, { referenceType: "PURCHASE_CANCEL" }, { notes: { contains: PFX } }, { ingredient: { name: { startsWith: PFX } } }] } }).catch(() => { });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => { });
  await prisma.purchaseItem.deleteMany({ where: { purchase: { invoiceNumber: { startsWith: PFX } } } }).catch(() => { });
  await prisma.purchase.deleteMany({ where: { invoiceNumber: { startsWith: PFX } } }).catch(() => { });
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => { });
}

let connBefore = 0;
beforeAll(async () => {
  const u = await prisma.user.upsert({ where: { email: `${PFX}a@t.local` }, update: {}, create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" }, select: { id: true } });
  adminId = u.id;
  await cleanup();
  connBefore = await conns();
});
afterAll(async () => {
  await cleanup();
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => { });
  const c = await conns();
  await prisma.$disconnect();
  expect(c).toBeLessThanOrEqual(connBefore + 3);
});

function ajustesByIngredient(saleId: string) {
  return prisma.stockMovement.groupBy({ by: ["ingredientId"], where: { referenceType: "SALE_CANCEL", referenceId: saleId, type: "AJUSTE" }, _count: { _all: true } });
}
function perdasByIngredient(purchaseId: string) {
  return prisma.stockMovement.groupBy({ by: ["ingredientId"], where: { referenceType: "PURCHASE_CANCEL", referenceId: purchaseId, type: "PERDA" }, _count: { _all: true } });
}

describe("DATA-010A semântica — cancelSale por estado", () => {
  it("1) Sale ABERTA cancelada → NENHUMA reversão de estoque (não houve SAIDA)", async () => {
    const sale = await prisma.sale.create({ data: { status: "ABERTA", customerName: `${PFX}s` }, select: { id: true } });
    const before = await prisma.stockMovement.count({ where: { referenceId: sale.id } });
    await cancelSale(sale.id, adminId, "cancelamento simetria");
    const ajustes = await prisma.stockMovement.count({ where: { referenceType: "SALE_CANCEL", referenceId: sale.id } });
    expect(before).toBe(0);
    expect(ajustes).toBe(0); // ABERTA não tinha SAIDA → nada a reverter
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } })).status).toBe("CANCELADA");
  });

  it("2) Sale CONCLUIDA cancelada → estoque reverte EXATAMENTE 1× por ingrediente (multi-ingrediente)", async () => {
    const sale = await prisma.sale.create({ data: { status: "CONCLUIDA", customerName: `${PFX}s`, closedAt: new Date() }, select: { id: true } });
    const i1 = await ingredient(), i2 = await ingredient();
    await prisma.stockMovement.createMany({ data: [
      { ingredientId: i1, type: "SAIDA", quantity: "1.0000", referenceType: "SALE", referenceId: sale.id },
      { ingredientId: i2, type: "SAIDA", quantity: "2.0000", referenceType: "SALE", referenceId: sale.id },
    ] });
    await cancelSale(sale.id, adminId, "cancelamento simetria");
    const g = await ajustesByIngredient(sale.id);
    expect(g.length).toBe(2); // 2 ingredientes distintos
    expect(g.every((x) => x._count._all === 1)).toBe(true); // 1 AJUSTE por ingrediente (não confundir com duplicação)
  });

  it("3) Sale CONCLUIDA cancelada 2× concorrente → 1 reversão por ingrediente (5 rodadas)", async () => {
    let bad = 0;
    for (let r = 0; r < 5; r++) {
      const sale = await prisma.sale.create({ data: { status: "CONCLUIDA", customerName: `${PFX}s`, closedAt: new Date() }, select: { id: true } });
      const i1 = await ingredient();
      await prisma.stockMovement.create({ data: { ingredientId: i1, type: "SAIDA", quantity: "1.0000", referenceType: "SALE", referenceId: sale.id } });
      await Promise.allSettled([cancelSale(sale.id, adminId, "x"), cancelSale(sale.id, adminId, "x")]);
      const g = await ajustesByIngredient(sale.id);
      if (g.some((x) => x._count._all !== 1)) bad++;
    }
    expect(bad).toBe(0);
  });
});

describe("DATA-010A semântica — cancelPurchase por estado", () => {
  async function purchase(status: "RASCUNHO" | "CONFIRMADA"): Promise<string> {
    const i1 = await ingredient();
    const p = await prisma.purchase.create({ data: { invoiceNumber: `${PFX}${Math.random().toString(36).slice(2, 8)}`, invoiceDate: new Date(), totalAmount: "10.00", status, confirmedAt: status === "CONFIRMADA" ? new Date() : null, items: { create: [{ ingredientId: i1, quantity: "5.0000", unitCost: "2.0000", totalCost: "10.00" }] } }, select: { id: true } });
    return p.id;
  }
  it("4) Purchase RASCUNHO cancelada → NENHUMA reversão (entrada não aconteceu)", async () => {
    const id = await purchase("RASCUNHO");
    await cancelPurchase(id, adminId);
    expect(await prisma.stockMovement.count({ where: { referenceType: "PURCHASE_CANCEL", referenceId: id } })).toBe(0);
    expect((await prisma.purchase.findUniqueOrThrow({ where: { id } })).status).toBe("CANCELADA");
  });
  it("5) Purchase CONFIRMADA cancelada → EXATAMENTE 1 PERDA por item", async () => {
    const id = await purchase("CONFIRMADA");
    await cancelPurchase(id, adminId);
    const g = await perdasByIngredient(id);
    expect(g.length).toBe(1);
    expect(g[0]._count._all).toBe(1);
  });
  it("6) Purchase CONFIRMADA cancelada 2× concorrente → 1 PERDA por item (5 rodadas)", async () => {
    let bad = 0;
    for (let r = 0; r < 5; r++) {
      const id = await purchase("CONFIRMADA");
      await Promise.allSettled([cancelPurchase(id, adminId), cancelPurchase(id, adminId)]);
      const g = await perdasByIngredient(id);
      if (g.some((x) => x._count._all !== 1)) bad++;
    }
    expect(bad).toBe(0);
  });
});

describe("DATA-010A semântica — loyalty é revertida no cancelSale (DATA-019 Regra D)", () => {
  it("CONCLUIDA com EARN cancelada → EARN preservado + REVERSAL(EARN) + saldo estornado", async () => {
    const cust = await prisma.customer.create({ data: { name: `${PFX}c`, phone: `${PFX}5514900000200`, loyaltyPoints: 10 }, select: { id: true } });
    const sale = await prisma.sale.create({ data: { status: "CONCLUIDA", customerName: `${PFX}s`, customerId: cust.id, closedAt: new Date() }, select: { id: true } });
    await prisma.loyaltyTransaction.create({ data: { customerId: cust.id, type: "EARN", points: 10, balanceAfter: 10, saleId: sale.id } });
    await cancelSale(sale.id, adminId, "cancelamento com loyalty");
    const earnStill = await prisma.loyaltyTransaction.count({ where: { saleId: sale.id, type: "EARN" } });
    const reversal = await prisma.loyaltyTransaction.count({ where: { saleId: sale.id, type: "REVERSAL" } });
    const pts = (await prisma.customer.findUniqueOrThrow({ where: { id: cust.id }, select: { loyaltyPoints: true } })).loyaltyPoints;
    expect(earnStill).toBe(1); // EARN histórico preservado (DATA-009)
    expect(reversal).toBe(1);  // DATA-019: 1 REVERSAL(EARN)
    expect(pts).toBe(0);       // 10 - 10 estornado
    await prisma.outboundNotification.deleteMany({ where: { purpose: "LOYALTY_REVERSAL", aggregateType: "LOYALTY_TRANSACTION" } }).catch(() => {});
    await prisma.loyaltyTransaction.deleteMany({ where: { customerId: cust.id } });
    // DATA/CUSTOMER-DELETE-01: FK Restrict → apagar Sale antes do Customer.
    await prisma.saleItem.deleteMany({ where: { sale: { customerId: cust.id } } }).catch(() => {});
    await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
    await prisma.salePayment.deleteMany({ where: { onlinePaymentId: { not: null } } }).catch(() => {}); // R1: SP provider antes de OnlinePayment (FK RESTRICT).
    await prisma.onlinePayment.deleteMany({ where: { customerId: cust.id } }).catch(() => {});
    await prisma.sale.deleteMany({ where: { customerId: cust.id } }).catch(() => {});
    await prisma.customer.deleteMany({ where: { id: cust.id } });
  });
});
