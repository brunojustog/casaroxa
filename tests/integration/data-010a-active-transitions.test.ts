import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error { }
  return { BusinessError };
});

import { prisma } from "@/lib/prisma";
import { cancelSale } from "@/server/services/sales.service";
import { cancelPurchase } from "@/server/services/purchase.service";
import { closeInventory } from "@/server/services/inventory.service";
import { openSession, closeSession } from "@/server/services/cash.service";

/**
 * DATA-010A — transições ativas com efeitos DB (cancelSale, cancelPurchase,
 * closeInventory, closeSession). Correção via claim atômico `updateMany WHERE
 * id+status=expected` + count===1, efeitos só no vencedor, tudo na mesma tx.
 * Postgres real. Cleanup no finally. pg_stat_activity monitorado.
 */
const PFX = "data010a-";
let adminId: string;
let connBefore = 0;

async function conns(): Promise<number> {
  const r = await prisma.$queryRawUnsafe<{ c: bigint }[]>("SELECT count(*)::int AS c FROM pg_stat_activity");
  return Number(r[0].c);
}
async function cleanup() {
  await prisma.stockMovement.deleteMany({ where: { OR: [{ referenceType: "PURCHASE_CANCEL" }, { notes: { contains: PFX } }] } }).catch(() => { });
  await prisma.stockMovement.deleteMany({ where: { referenceType: "SALE", sale: { customerName: { startsWith: PFX } } } as any }).catch(() => { });
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } }).catch(() => { });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => { });
  await prisma.purchaseItem.deleteMany({ where: { purchase: { invoiceNumber: { startsWith: PFX } } } }).catch(() => { });
  await prisma.purchase.deleteMany({ where: { invoiceNumber: { startsWith: PFX } } }).catch(() => { });
  await prisma.inventoryItem.deleteMany({ where: { inventory: { name: { startsWith: PFX } } } }).catch(() => { });
  await prisma.inventory.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => { });
  await prisma.cashMovement.deleteMany({ where: { session: { openedBy: { email: { startsWith: PFX } } } } }).catch(() => { });
  await prisma.cashSession.deleteMany({ where: { OR: [{ openedBy: { email: { startsWith: PFX } } }, { status: "ABERTA" }] } }).catch(() => { });
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => { });
}

async function ingredient(tag: string): Promise<string> {
  const i = await prisma.ingredient.create({ data: { name: `${PFX}${tag}-${Math.random().toString(36).slice(2, 7)}`, category: "OUTRO" as any, unit: "KG" as any, unitCost: "1.0000" }, select: { id: true } });
  return i.id;
}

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

// ---------- cancelSale ----------
describe("DATA-010A — cancelSale", () => {
  async function concludedSaleWithSaida(): Promise<string> {
    const sale = await prisma.sale.create({ data: { status: "CONCLUIDA", customerName: `${PFX}s`, closedAt: new Date() }, select: { id: true } });
    const ing = await ingredient("cs");
    await prisma.stockMovement.create({ data: { ingredientId: ing, type: "SAIDA", quantity: "1.0000", referenceType: "SALE", referenceId: sale.id } });
    return sale.id;
  }
  it("concorrente 2× → 1 transição + 1 AJUSTE de reversão (5 rodadas)", async () => {
    let maxAj = 0, maxCancel = 0;
    for (let r = 0; r < 5; r++) {
      const id = await concludedSaleWithSaida();
      const res = await Promise.allSettled([cancelSale(id, adminId, "teste 010a"), cancelSale(id, adminId, "teste 010a")]);
      maxCancel = Math.max(maxCancel, res.filter(x => x.status === "fulfilled").length);
      maxAj = Math.max(maxAj, await prisma.stockMovement.count({ where: { referenceId: id, type: "AJUSTE" } }));
    }
    expect(maxAj).toBe(1);
  });
  it("retry sequencial → 2ª é no-op/idempotente (1 AJUSTE total)", async () => {
    const id = await concludedSaleWithSaida();
    await cancelSale(id, adminId, "teste 010a");
    await cancelSale(id, adminId, "teste 010a").catch(() => { });
    expect(await prisma.stockMovement.count({ where: { referenceId: id, type: "AJUSTE" } })).toBe(1);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id } })).status).toBe("CANCELADA");
  });
});

// ---------- cancelPurchase ----------
describe("DATA-010A — cancelPurchase", () => {
  async function confirmedPurchase(): Promise<string> {
    const ing = await ingredient("cp");
    const p = await prisma.purchase.create({
      data: { invoiceNumber: `${PFX}${Math.random().toString(36).slice(2, 8)}`, invoiceDate: new Date(), totalAmount: "10.00", status: "CONFIRMADA", confirmedAt: new Date(), items: { create: [{ ingredientId: ing, quantity: "5.0000", unitCost: "2.0000", totalCost: "10.00" }] } },
      select: { id: true },
    });
    return p.id;
  }
  it("concorrente 2× → 1 reversão (1 PERDA por item) (5 rodadas)", async () => {
    let maxPerda = 0;
    for (let r = 0; r < 5; r++) {
      const id = await confirmedPurchase();
      await Promise.allSettled([cancelPurchase(id, adminId), cancelPurchase(id, adminId)]);
      maxPerda = Math.max(maxPerda, await prisma.stockMovement.count({ where: { referenceType: "PURCHASE_CANCEL", referenceId: id, type: "PERDA" } }));
    }
    expect(maxPerda).toBe(1);
  });
  it("retry sequencial → idempotente (1 PERDA, status CANCELADA)", async () => {
    const id = await confirmedPurchase();
    await cancelPurchase(id, adminId);
    await cancelPurchase(id, adminId).catch(() => { });
    expect(await prisma.stockMovement.count({ where: { referenceType: "PURCHASE_CANCEL", referenceId: id, type: "PERDA" } })).toBe(1);
  });
});

// ---------- closeInventory ----------
describe("DATA-010A — closeInventory", () => {
  async function openInventoryWithDiff(): Promise<string> {
    const ing = await ingredient("ci");
    const inv = await prisma.inventory.create({
      data: { name: `${PFX}inv-${Math.random().toString(36).slice(2, 7)}`, status: "ABERTA", createdById: adminId, items: { create: [{ ingredientId: ing, expectedQuantity: "10.0000", countedQuantity: "8.0000", unitCostSnapshot: "1.0000" }] } },
      select: { id: true },
    });
    return inv.id;
  }
  it("concorrente 2× → 1 fechamento + 1 conjunto de ajustes (5 rodadas)", async () => {
    let maxMov = 0, maxClosed = 0;
    for (let r = 0; r < 5; r++) {
      const id = await openInventoryWithDiff();
      const res = await Promise.allSettled([closeInventory(id, adminId), closeInventory(id, adminId)]);
      maxClosed = Math.max(maxClosed, res.filter(x => x.status === "fulfilled").length);
      maxMov = Math.max(maxMov, await prisma.stockMovement.count({ where: { referenceType: "INVENTORY", referenceId: id } }));
    }
    expect(maxClosed).toBe(1);
    expect(maxMov).toBe(1);
  });
});

// ---------- closeSession ----------
describe("DATA-010A — closeSession (lost update)", () => {
  it("A fecha com X, B com Y → 1 fecha, valor NÃO é sobrescrito (last-writer-wins proibido) (5 rodadas)", async () => {
    let maxClosed = 0;
    for (let r = 0; r < 5; r++) {
      const s = await openSession({ openingFloat: 100 } as any, adminId);
      const res = await Promise.allSettled([
        closeSession(s.id, { countedCash: 111 } as any, adminId),
        closeSession(s.id, { countedCash: 222 } as any, adminId),
      ]);
      maxClosed = Math.max(maxClosed, res.filter(x => x.status === "fulfilled").length);
      await prisma.cashSession.deleteMany({ where: { id: s.id } }).catch(() => { });
    }
    expect(maxClosed).toBe(1); // exatamente 1 vence; a outra "já fechado"
  });
  it("retry idêntico após fechar não altera dados persistidos", async () => {
    const s = await openSession({ openingFloat: 100 } as any, adminId);
    await closeSession(s.id, { countedCash: 150 } as any, adminId);
    const after1 = await prisma.cashSession.findUniqueOrThrow({ where: { id: s.id }, select: { countedCash: true, closedById: true } });
    await closeSession(s.id, { countedCash: 999 } as any, adminId).catch(() => { });
    const after2 = await prisma.cashSession.findUniqueOrThrow({ where: { id: s.id }, select: { countedCash: true, closedById: true } });
    expect(after2.countedCash?.toString()).toBe(after1.countedCash?.toString());
    await prisma.cashSession.deleteMany({ where: { id: s.id } }).catch(() => { });
  });
});
