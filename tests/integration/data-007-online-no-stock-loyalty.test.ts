import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
vi.mock("@/server/services/asaas.service", () => ({
  mapAsaasStatus: (s: string) => s.toUpperCase(),
  isAsaasConfigured: () => true,
  createAsaasCustomer: vi.fn(),
  createAsaasPayment: vi.fn(),
  getAsaasPixQrCode: vi.fn(),
  payAsaasPaymentWithCreditCard: vi.fn(),
  updateAsaasCustomer: vi.fn(),
  updateAsaasPaymentBillingType: vi.fn(),
}));
vi.mock("@/server/services/raffle.service", () => ({
  confirmRaffleEntriesFromPayment: vi.fn(),
  releasePendingRaffleEntries: vi.fn(),
}));
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn().mockResolvedValue({ ok: true }),
}));

import { prisma } from "@/lib/prisma";
import { handlePaymentWebhook } from "@/server/services/payment.service";

/**
 * DATA-007 — Pedido pago ONLINE (webhook Asaas) NÃO baixa estoque nem credita
 * fidelidade. O webhook marca a Sale como CONCLUIDA mas nunca chama
 * concludeSale/computeIngredientConsumption/applyEarnForSale.
 *
 * As asserções abaixo afirmam o comportamento DESEJADO (igual ao balcão).
 * DEVEM FALHAR hoje (estoque não baixado, pontos zerados), confirmando a lacuna.
 */
let ingredientId: string;
let productId: string;
let customerId: string;
let saleId: string;

async function clearAll() {
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany().catch(() => {}); // R1 (schema62): provider SP referencia OnlinePayment (FK RESTRICT) → antes.
  await prisma.onlinePayment.deleteMany();
  await prisma.stockMovement.deleteMany();
  await prisma.saleItem.deleteMany();
  await prisma.sale.deleteMany();
  await prisma.recipeItem.deleteMany();
  await prisma.recipe.deleteMany();
  await prisma.product.deleteMany();
  await prisma.ingredient.deleteMany();
  await prisma.loyaltyTransaction.deleteMany().catch(() => {});
  await prisma.customer.deleteMany();
}

describe("DATA-007 · online concluído deve baixar estoque + dar fidelidade", () => {
  beforeAll(async () => {
    await clearAll();

    const ing = await prisma.ingredient.create({
      data: { name: "Farinha 007", category: "OUTRO" as any, unit: "KG" as any, unitCost: "10.0000" },
      select: { id: true },
    });
    const prod = await prisma.product.create({
      data: { name: "Produto 007", category: "EXTRAS" as any },
      select: { id: true },
    });
    const recipe = await prisma.recipe.create({ data: { productId: prod.id }, select: { id: true } });
    await prisma.recipeItem.create({
      data: { recipeId: recipe.id, ingredientId: ing.id, quantity: "1.0000", unit: "KG" as any, unitCostSnapshot: "10.0000", totalCost: "10.00" },
    });
    const customer = await prisma.customer.create({
      data: { name: "Cliente 007", phone: "+5514900000777", loyaltyPoints: 0 },
      select: { id: true },
    });
    const sale = await prisma.sale.create({
      data: { status: "ABERTA", customerId: customer.id, customerName: "Cliente 007", totalRevenue: "50.00" },
      select: { id: true },
    });
    await prisma.saleItem.create({
      data: { saleId: sale.id, productId: prod.id, quantity: "1.0000", unitPrice: "50.00", unitCost: "10.00", totalPrice: "50.00", totalCost: "10.00" },
    });
    await prisma.onlinePayment.create({
      data: { asaasPaymentId: "pay_007", asaasCustomerId: "cus_007", customerId: customer.id, billingType: "PIX", value: "50.00", status: "PENDING", dueDate: new Date(), saleId: sale.id },
    });
    ingredientId = ing.id; productId = prod.id; customerId = customer.id; saleId = sale.id;
  });
  afterAll(async () => {
    await clearAll();
    await prisma.$disconnect();
  });

  it("webhook PAYMENT_CONFIRMED deve concluir E baixar estoque E creditar pontos", async () => {
    await handlePaymentWebhook({ event: "PAYMENT_CONFIRMED", payment: { id: "pay_007", status: "CONFIRMED", value: 50 } });

    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId } });
    const saidas = await prisma.stockMovement.count({
      where: { referenceType: "SALE", referenceId: saleId, type: "SAIDA" },
    });
    const customer = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });

    // Comportamento que o balcão tem — e o online deveria ter:
    expect(sale.status).toBe("CONCLUIDA"); // o webhook até conclui...
    expect(saidas).toBe(1);                // ...mas NÃO baixa estoque (hoje = 0) ❌
    expect(customer.loyaltyPoints).toBeGreaterThan(0); // ...e NÃO dá pontos (hoje = 0) ❌
  });
});
