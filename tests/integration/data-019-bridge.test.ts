import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn(async () => ({ ok: true, status: "SENT", logId: "x" })),
}));
vi.mock("@/server/services/outbound-notification.service", async (orig) => {
  const actual = await orig<any>();
  return { ...actual, enqueueOutbound: vi.fn().mockResolvedValue(undefined) };
});

import { prisma } from "@/lib/prisma";
import { concludeSale, cancelSale } from "@/server/services/sales.service";
import { getCustomerWithSales } from "@/server/services/customer.service";

/**
 * DATA-019 BRIDGE (RC-A) — COMPATIBILIDADE, ZERO comportamento novo.
 * Prova: (1) cancelSale ainda NÃO reverte fidelidade (invariância); (2) o auto-redeem grava
 * o linkage determinístico REDEEM.saleId + REDEEM.couponId; (3) o código lê/renderiza uma
 * LoyaltyTransaction type=REVERSAL sem crash (com reverses.type).
 */
const PFX = "d019bridge-";
let adminId: string;
let productId: string;
let customerId: string;

async function seedCatalog() {
  const ing = await prisma.ingredient.create({ data: { name: `${PFX}ing`, category: "OUTRO" as any, unit: "KG" as any, unitCost: "1.0000" }, select: { id: true } });
  const prod = await prisma.product.create({ data: { name: `${PFX}prod`, category: "EXTRAS" as any }, select: { id: true } });
  const recipe = await prisma.recipe.create({ data: { productId: prod.id }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: recipe.id, ingredientId: ing.id, quantity: "1.0000", unit: "KG" as any, unitCostSnapshot: "1.0000", totalCost: "1.00" } });
  productId = prod.id;
}
async function openSale(unitPrice: string): Promise<string> {
  const sale = await prisma.sale.create({ data: { status: "ABERTA", customerName: `${PFX}cli`, customerId }, select: { id: true } });
  await prisma.saleItem.create({ data: { saleId: sale.id, productId, quantity: "1.0000", unitPrice, unitCost: "1.00", totalPrice: unitPrice, totalCost: "1.00" } });
  return sale.id;
}
async function clearAll() {
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { name: { startsWith: PFX } } } });
  await prisma.coupon.deleteMany({ where: { description: { contains: customerId ?? "__none__" } } });
  await prisma.stockMovement.deleteMany({ where: { ingredient: { name: { startsWith: PFX } } } });
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.customer.update({ where: { id: customerId }, data: { loyaltyPoints: 0 } }).catch(() => {});
}

beforeAll(async () => {
  const { seedUsers } = await import("./fixtures");
  ({ adminId } = await seedUsers());
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  customerId = (await prisma.customer.create({ data: { name: `${PFX}cli`, phone: `5514${Math.floor(1e8 + Math.random() * 8e8)}`, loyaltyPoints: 0 }, select: { id: true } })).id;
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
beforeEach(clearAll);

describe("DATA-019 BRIDGE — compatibilidade sem comportamento", () => {
  it("INVARIÂNCIA: cancelSale de CONCLUIDA+EARN NÃO reverte (EARN e saldo permanecem, 0 REVERSAL)", async () => {
    await prisma.customer.update({ where: { id: customerId }, data: { loyaltyPoints: 50 } });
    const saleId = await openSale("20.00");
    await concludeSale(saleId, adminId); // EARN 20 → 70
    expect((await prisma.customer.findUniqueOrThrow({ where: { id: customerId }, select: { loyaltyPoints: true } })).loyaltyPoints).toBe(70);
    await cancelSale(saleId, adminId, "x");
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: saleId } })).status).toBe("CANCELADA");
    expect(await prisma.loyaltyTransaction.count({ where: { saleId, type: "EARN" } })).toBe(1); // preservado
    expect(await prisma.loyaltyTransaction.count({ where: { saleId, type: "REVERSAL" } })).toBe(0); // Bridge NÃO reverte
    expect((await prisma.customer.findUniqueOrThrow({ where: { id: customerId }, select: { loyaltyPoints: true } })).loyaltyPoints).toBe(70); // saldo intacto
  });

  it("LINKAGE: auto-redeem grava REDEEM.saleId + REDEEM.couponId (cadeia determinística)", async () => {
    await prisma.customer.update({ where: { id: customerId }, data: { loyaltyPoints: 90 } });
    const saleId = await openSale("20.00"); // 90+20=110 → 1 redeem
    await concludeSale(saleId, adminId);
    const redeem = await prisma.loyaltyTransaction.findFirstOrThrow({ where: { saleId, type: "REDEEM" }, select: { saleId: true, couponId: true } });
    expect(redeem.saleId).toBe(saleId); // vínculo REDEEM→Sale
    expect(redeem.couponId).not.toBeNull(); // vínculo REDEEM→Coupon (existente)
    const coupon = await prisma.coupon.findUniqueOrThrow({ where: { id: redeem.couponId! }, select: { code: true } });
    expect(coupon.code.startsWith("FID_")).toBe(true);
  });

  it("READ REVERSAL: código lê/renderiza uma LoyaltyTransaction type=REVERSAL com reverses.type (sem crash)", async () => {
    const earn = await prisma.loyaltyTransaction.create({ data: { customerId, type: "EARN", points: 20, balanceAfter: 20, saleId: null } as any, select: { id: true } }).catch(async () => {
      // EARN exige saleId (DATA-009 CHECK) — cria via Sale
      const sid = await openSale("20.00"); await concludeSale(sid, adminId);
      return prisma.loyaltyTransaction.findFirstOrThrow({ where: { saleId: sid, type: "EARN" }, select: { id: true } });
    });
    // insere uma REVERSAL apontando o EARN
    await prisma.loyaltyTransaction.create({ data: { customerId, type: "REVERSAL", points: 20, balanceAfter: 0, reversesTransactionId: earn.id, notes: "estorno teste" } });
    const c = await getCustomerWithSales(customerId);
    expect(c).not.toBeNull();
    const rev = c!.loyaltyTransactions.find((t) => t.type === "REVERSAL");
    expect(rev).toBeTruthy();
    expect((rev as any).reverses?.type).toBe("EARN"); // include traz o tipo revertido p/ o sinal correto
  });
});
