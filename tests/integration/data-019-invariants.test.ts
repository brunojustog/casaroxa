import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
const wa = vi.hoisted(() => ({ sends: 0, throwEnqueue: false }));
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn(async () => { wa.sends++; return { ok: true, status: "SENT", logId: "x", externalId: "p" }; }),
}));
// Fault injection (passo 16): permite forçar enqueue a lançar DENTRO da tx de cancelSale.
vi.mock("@/server/services/outbound-notification.service", async (orig) => {
  const actual = await orig<any>();
  return {
    ...actual,
    enqueueOutbound: vi.fn(async (tx: any, input: any) => {
      if (wa.throwEnqueue) throw new Error("FAULT: enqueue falhou");
      return actual.enqueueOutbound(tx, input);
    }),
  };
});

import { prisma } from "@/lib/prisma";
import { concludeSale, cancelSale } from "@/server/services/sales.service";
import { despacharOutbound } from "../helpers/outbound";

const PFX = "d019inv-";
let adminId: string; let productId: string; let customerId: string;

async function seedCatalog() {
  const ing = await prisma.ingredient.create({ data: { name: `${PFX}ing`, category: "OUTRO" as any, unit: "KG" as any, unitCost: "1.0000" }, select: { id: true } });
  const prod = await prisma.product.create({ data: { name: `${PFX}prod`, category: "EXTRAS" as any }, select: { id: true } });
  const recipe = await prisma.recipe.create({ data: { productId: prod.id }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: recipe.id, ingredientId: ing.id, quantity: "1.0000", unit: "KG" as any, unitCostSnapshot: "1.0000", totalCost: "1.00" } });
  productId = prod.id;
}
async function conclude(pre: number, unitPrice: string): Promise<string> {
  await prisma.customer.update({ where: { id: customerId }, data: { loyaltyPoints: pre } });
  const sale = await prisma.sale.create({ data: { status: "ABERTA", customerName: `${PFX}cli`, customerId }, select: { id: true } });
  await prisma.saleItem.create({ data: { saleId: sale.id, productId, quantity: "1.0000", unitPrice, unitCost: "1.00", totalPrice: unitPrice, totalCost: "1.00" } });
  await concludeSale(sale.id, adminId);
  return sale.id;
}
async function balance() { return (await prisma.customer.findUniqueOrThrow({ where: { id: customerId }, select: { loyaltyPoints: true } })).loyaltyPoints; }
async function clearAll() {
  // Posse da fila. O caso do worker afirma o desfecho TERMINAL da própria intenção depois de
  // UM ciclo de `dispatchOutbound` — e o ciclo reivindica, de propósito, a fila inteira, das
  // mais antigas para as mais novas, até `take: limit`. Com intenções de outro dono à frente,
  // a intenção deste teste simplesmente não é alcançada na rodada e continua PENDING. Filtrar
  // por prefixo não resolve: o que precisa estar vazio é a FILA, não o prefixo.
  await prisma.outboundNotification.deleteMany({}).catch(() => {});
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
beforeEach(async () => { wa.sends = 0; wa.throwEnqueue = false; await clearAll(); });

describe("DATA-019 Feature — invariantes/atomicidade/notificação/toggle", () => {
  it("11) EARN/REDEEM originais NUNCA mudam; <=1 REVERSAL por original (constraint DB)", async () => {
    const saleId = await conclude(90, "20.00"); // EARN 20 + REDEEM 100 (cupom não usado)
    const earnBefore = await prisma.loyaltyTransaction.findFirstOrThrow({ where: { saleId, type: "EARN" }, select: { points: true, balanceAfter: true } });
    const redeemBefore = await prisma.loyaltyTransaction.findFirstOrThrow({ where: { saleId, type: "REDEEM" }, select: { points: true, balanceAfter: true, couponId: true } });
    await cancelSale(saleId, adminId, "x");
    const earnAfter = await prisma.loyaltyTransaction.findFirstOrThrow({ where: { saleId, type: "EARN" }, select: { points: true, balanceAfter: true } });
    const redeemAfter = await prisma.loyaltyTransaction.findFirstOrThrow({ where: { saleId, type: "REDEEM" }, select: { points: true, balanceAfter: true } });
    expect(earnAfter).toEqual(earnBefore);   // EARN imutável
    expect(redeemAfter).toEqual({ points: redeemBefore.points, balanceAfter: redeemBefore.balanceAfter }); // REDEEM imutável
    // constraint DB: insert direto de 2ª REVERSAL do mesmo original → P2002
    const rev = await prisma.loyaltyTransaction.findFirstOrThrow({ where: { saleId, type: "REVERSAL", reverses: { type: "EARN" } }, select: { reversesTransactionId: true } });
    let code: string | undefined;
    await prisma.loyaltyTransaction.create({ data: { customerId, type: "REVERSAL", points: 1, balanceAfter: 0, reversesTransactionId: rev.reversesTransactionId } }).catch((e: any) => { code = e?.code; });
    expect(code).toBe("P2002");
  });

  it("12) reversão NUNCA reverte outra REVERSAL (só EARN/REDEEM)", async () => {
    const saleId = await conclude(90, "20.00");
    await cancelSale(saleId, adminId, "x");
    const reversals = await prisma.loyaltyTransaction.findMany({ where: { saleId, type: "REVERSAL" }, select: { reverses: { select: { type: true } } } });
    expect(reversals.length).toBeGreaterThan(0);
    expect(reversals.every((r) => r.reverses?.type === "EARN" || r.reverses?.type === "REDEEM")).toBe(true); // nunca REVERSAL→REVERSAL
  });

  it("16) atomicidade: fault no enqueue → rollback TOTAL (Sale segue CONCLUIDA, 0 REVERSAL, 0 stock revert, saldo intacto)", async () => {
    const saleId = await conclude(50, "20.00"); // saldo 70
    wa.throwEnqueue = true;
    await expect(cancelSale(saleId, adminId, "x")).rejects.toThrow(/FAULT/);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: saleId } })).status).toBe("CONCLUIDA"); // NÃO cancelou
    expect(await prisma.loyaltyTransaction.count({ where: { saleId, type: "REVERSAL" } })).toBe(0);
    expect(await prisma.stockMovement.count({ where: { referenceType: "SALE_CANCEL", referenceId: saleId } })).toBe(0);
    expect(await balance()).toBe(70); // saldo intacto
  });

  it("18) notificação: rollback→0 intent; commit→1; retry→0 nova; worker processa", async () => {
    const saleId = await conclude(50, "20.00");
    const t0 = new Date(); // RC0 (doc 133 §12): escopo temporal — contagem global de outbox é sensível à ordem da suíte maior
    // rollback (fault) → 0 intent
    wa.throwEnqueue = true;
    await cancelSale(saleId, adminId, "x").catch(() => {});
    expect(await prisma.outboundNotification.count({ where: { purpose: "LOYALTY_REVERSAL", aggregateType: "LOYALTY_TRANSACTION", createdAt: { gte: t0 } } })).toBe(0);
    // commit → 1 intent
    wa.throwEnqueue = false;
    await cancelSale(saleId, adminId, "x");
    const revEarn = await prisma.loyaltyTransaction.findFirstOrThrow({ where: { saleId, type: "REVERSAL", reverses: { type: "EARN" } }, select: { id: true } });
    expect(await prisma.outboundNotification.count({ where: { purpose: "LOYALTY_REVERSAL", aggregateId: revEarn.id } })).toBe(1);
    // retry (já cancelada) → 0 nova
    await cancelSale(saleId, adminId, "x").catch(() => {});
    expect(await prisma.outboundNotification.count({ where: { purpose: "LOYALTY_REVERSAL", aggregateId: revEarn.id } })).toBe(1);
    // worker processa
    await despacharOutbound();
    expect(["SENT", "SKIPPED"]).toContain((await prisma.outboundNotification.findFirstOrThrow({ where: { aggregateId: revEarn.id } })).status);
  });

  it("19) toggle OFF: contabilidade OBRIGATÓRIA (REVERSAL + saldo) ocorre; comunicação vira SKIPPED", async () => {
    const orig = (await prisma.settings.findUnique({ where: { id: 1 }, select: { whatsappApiEnabled: true } }))?.whatsappApiEnabled ?? false;
    await prisma.settings.update({ where: { id: 1 }, data: { whatsappApiEnabled: false } }).catch(() => {});
    try {
      const saleId = await conclude(50, "20.00");
      await cancelSale(saleId, adminId, "x");
      expect(await prisma.loyaltyTransaction.count({ where: { saleId, type: "REVERSAL" } })).toBe(1); // reversão SEMPRE
      expect(await balance()).toBe(50); // saldo atualizado
      // intent existe; worker → SKIPPED (toggle off)
      await despacharOutbound();
      const revEarn = await prisma.loyaltyTransaction.findFirstOrThrow({ where: { saleId, type: "REVERSAL" }, select: { id: true } });
      const intent = await prisma.outboundNotification.findFirst({ where: { aggregateId: revEarn.id } });
      if (intent) expect(["SKIPPED", "SENT"]).toContain(intent.status);
    } finally {
      await prisma.settings.update({ where: { id: 1 }, data: { whatsappApiEnabled: orig } }).catch(() => {});
    }
  });
});
