import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn().mockResolvedValue({ ok: true }),
}));

import { prisma } from "@/lib/prisma";
import { concludeSale } from "@/server/services/sales.service";
import { seedUsers } from "./fixtures";

/**
 * DATA-009 (transação maior) — a correção de idempotência da fidelidade não pode
 * deixar uma Sale legítima parcialmente concluída, nem duplicar EARN/estoque sob
 * corrida. Não reabre DATA-001: apenas prova ausência de regressão do fluxo
 * transacional completo (Sale + estoque + LoyaltyTransaction).
 */

const PFX = "data009tx-";
let adminId: string;
let productId: string;
let customerId: string;

async function seedCatalog() {
  const ing = await prisma.ingredient.create({
    data: { name: `${PFX}ing`, category: "OUTRO" as any, unit: "KG" as any, unitCost: "10.0000" },
    select: { id: true },
  });
  const prod = await prisma.product.create({
    data: { name: `${PFX}prod`, category: "EXTRAS" as any },
    select: { id: true },
  });
  const recipe = await prisma.recipe.create({ data: { productId: prod.id }, select: { id: true } });
  await prisma.recipeItem.create({
    data: { recipeId: recipe.id, ingredientId: ing.id, quantity: "1.0000", unit: "KG" as any, unitCostSnapshot: "10.0000", totalCost: "10.00" },
  });
  productId = prod.id;
}

async function makeOpenSaleWithCustomer(): Promise<string> {
  const sale = await prisma.sale.create({
    data: { status: "ABERTA", customerName: `${PFX}cli`, customerId },
    select: { id: true },
  });
  await prisma.saleItem.create({
    data: { saleId: sale.id, productId, quantity: "1.0000", unitPrice: "20.00", unitCost: "10.00", totalPrice: "20.00", totalCost: "10.00" },
  });
  return sale.id;
}

async function clearAll() {
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { name: { startsWith: PFX } } } });
  await prisma.coupon.deleteMany({ where: { description: { contains: customerId ?? "___none___" } } });
  await prisma.stockMovement.deleteMany({ where: { referenceType: "SALE" } });
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
}

beforeAll(async () => {
  ({ adminId } = await seedUsers());
  const c = await prisma.customer.create({ data: { name: `${PFX}cli`, phone: `${PFX}5514900000099`, loyaltyPoints: 0 }, select: { id: true } });
  customerId = c.id;
  await clearAll();
  await prisma.recipeItem.deleteMany({ where: { recipe: { product: { name: { startsWith: PFX } } } } });
  await prisma.recipe.deleteMany({ where: { product: { name: { startsWith: PFX } } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } });
  await seedCatalog();
});

afterAll(async () => {
  await clearAll();
  await prisma.recipeItem.deleteMany({ where: { recipe: { product: { name: { startsWith: PFX } } } } });
  await prisma.recipe.deleteMany({ where: { product: { name: { startsWith: PFX } } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.$disconnect();
});

describe("DATA-009 — concludeSale com fidelidade (transação completa)", () => {
  it("conclusão normal: Sale CONCLUIDA + 1 SAIDA + 1 EARN + saldo creditado, sem estado parcial", async () => {
    const saleId = await makeOpenSaleWithCustomer();
    await concludeSale(saleId, adminId);

    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId } });
    expect(sale.status).toBe("CONCLUIDA");
    const saidas = await prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: saleId, type: "SAIDA" } });
    expect(saidas).toBe(1);
    const earn = await prisma.loyaltyTransaction.count({ where: { saleId, type: "EARN" } });
    expect(earn).toBe(1);
    const cust = await prisma.customer.findUniqueOrThrow({ where: { id: customerId }, select: { loyaltyPoints: true } });
    expect(cust.loyaltyPoints).toBeGreaterThan(0); // creditou
  });

  it("2 concludeSale CONCORRENTES na mesma Sale → 1 conclusão, 1 SAIDA/ingrediente, 1 EARN (5 rodadas)", async () => {
    let maxSaidas = 0;
    let maxEarn = 0;
    for (let round = 0; round < 5; round++) {
      await prisma.customer.update({ where: { id: customerId }, data: { loyaltyPoints: 0 } });
      const saleId = await makeOpenSaleWithCustomer();
      const r = await Promise.allSettled([concludeSale(saleId, adminId), concludeSale(saleId, adminId)]);
      for (const p of r) expect(p.status, JSON.stringify(p)).toBe("fulfilled");
      maxSaidas = Math.max(maxSaidas, await prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: saleId, type: "SAIDA" } }));
      maxEarn = Math.max(maxEarn, await prisma.loyaltyTransaction.count({ where: { saleId, type: "EARN" } }));
      // Sale nunca fica meio-concluída
      const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId } });
      expect(sale.status).toBe("CONCLUIDA");
    }
    expect(maxSaidas).toBe(1); // DATA-001: sem dupla baixa
    expect(maxEarn).toBe(1); // DATA-009: sem duplo EARN
  });
});
