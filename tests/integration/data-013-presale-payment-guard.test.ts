import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class NeedCpfError extends Error {}
  return { BusinessError, NeedCpfError };
});
const { createAsaasPayment, getAsaasPixQrCode } = vi.hoisted(() => ({
  createAsaasPayment: vi.fn(async (a: any) => ({ ok: true as const, payment: { id: `pay_${a.externalReference}`, status: "PENDING", invoiceUrl: "https://asaas/x" } })),
  getAsaasPixQrCode: vi.fn(async () => ({ ok: true as const, qr: { payload: "pixpayload", encodedImage: "b64" } })),
}));
vi.mock("@/server/services/asaas.service", () => ({
  mapAsaasStatus: (s: string) => s.toUpperCase(),
  isAsaasConfigured: () => true,
  createAsaasCustomer: vi.fn(async () => ({ ok: true, customer: { id: "cus_test" } })),
  createAsaasPayment,
  getAsaasPixQrCode,
  payAsaasPaymentWithCreditCard: vi.fn(async () => ({ ok: true, payment: { id: "pay_card", status: "CONFIRMED" } })),
  updateAsaasCustomer: vi.fn(async () => ({ ok: true, customer: { id: "cus_test" } })),
  updateAsaasPaymentBillingType: vi.fn(async () => ({ ok: true, payment: { id: "pay_x", invoiceUrl: "https://asaas/x" } })),
  isAsaasCpfError: () => false,
}));
vi.mock("@/server/services/raffle.service", () => ({ confirmRaffleEntriesFromPayment: vi.fn(), releasePendingRaffleEntries: vi.fn() }));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn().mockResolvedValue({ ok: true }) }));

import { prisma } from "@/lib/prisma";
import { reserveSalesEventItems, cleanupExpiredReservations } from "@/server/services/sales-event.service";
import { initiateOnlinePayment } from "@/server/services/payment.service";

/**
 * DATA-013 (Opção 1) — pré-venda = pagamento na retirada.
 * Guard server-side: Sale vinculada a SalesEvent NÃO inicia pagamento online
 * (qualquer método), rejeitando ANTES de tocar no provider. + defense-in-depth
 * no cleanup (não libera reserva com OnlinePayment não comprovadamente não-pago).
 */
const PFX = "data013g-";
const CPF = "11144477735"; // CPF válido (DV) p/ passar getOrCreateAsaasCustomer
let customerId: string;

async function createProduct(tag: string) {
  const ing = await prisma.ingredient.create({ data: { name: `${PFX}ing-${tag}`, category: "OUTRO" as any, unit: "UNIDADE" as any, unitCost: "1.0000" }, select: { id: true } });
  const prod = await prisma.product.create({ data: { name: `${PFX}prod-${tag}`, category: "EXTRAS" as any, salePrice: "10.00" }, select: { id: true } });
  const rec = await prisma.recipe.create({ data: { productId: prod.id }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: rec.id, ingredientId: ing.id, quantity: "1.0000", unit: "UNIDADE" as any, unitCostSnapshot: "1.0000", totalCost: "1.00" } });
  return { productId: prod.id, ingredientId: ing.id };
}
async function mkEvent(productId: string, limit: number, capacity: number) {
  const ev = await prisma.salesEvent.create({ data: { name: `${PFX}ev`, eventDate: new Date(), status: "OPEN", opensAt: new Date(Date.now() - 3600e3), closesAt: new Date(Date.now() + 3600e3), reservationTimeoutMinutes: 120 }, select: { id: true } });
  const win = await prisma.salesEventWindow.create({ data: { salesEventId: ev.id, kind: "PICKUP" as any, label: "w", startsAt: new Date(), endsAt: new Date(Date.now() + 3600e3), capacity, reservedCount: 0 }, select: { id: true } });
  await prisma.salesEventProduct.create({ data: { salesEventId: ev.id, productId, quantityLimit: limit, reservedQty: 0 } });
  return { eventId: ev.id, windowId: win.id };
}
async function reservedSale(eventId: string, windowId: string, productId: string, expiresInMs: number) {
  return prisma.$transaction(async (tx) => {
    await reserveSalesEventItems(tx, { salesEventId: eventId, salesEventWindowId: windowId, items: [{ productId, quantity: 1 }] });
    const s = await tx.sale.create({ data: { status: "ABERTA", customerName: `${PFX}s`, customerId, salesEventId: eventId, salesEventWindowId: windowId, reservationExpiresAt: new Date(Date.now() + expiresInMs), totalRevenue: "10.00", couponDiscount: "0.00" }, select: { id: true } });
    await tx.saleItem.create({ data: { saleId: s.id, productId, quantity: "1.0000", unitPrice: "10.00", unitCost: "1.00", totalPrice: "10.00", totalCost: "1.00" } });
    return s.id;
  });
}
async function commonSale(productId: string) {
  const s = await prisma.sale.create({ data: { status: "ABERTA", customerName: `${PFX}s`, customerId, totalRevenue: "10.00", couponDiscount: "0.00" }, select: { id: true } });
  await prisma.saleItem.create({ data: { saleId: s.id, productId, quantity: "1.0000", unitPrice: "10.00", unitCost: "1.00", totalPrice: "10.00", totalCost: "1.00" } });
  return s.id;
}
async function attachPayment(saleId: string, status: string) {
  await prisma.onlinePayment.create({ data: { saleId, customerId, asaasPaymentId: `${PFX}pay-${saleId}`, asaasCustomerId: "cus_test", billingType: "PIX", value: "10.00", status: status as any, dueDate: new Date(Date.now() + 3600e3) } });
}
async function reservedQty(eventId: string, productId: string) { return (await prisma.salesEventProduct.findFirstOrThrow({ where: { salesEventId: eventId, productId }, select: { reservedQty: true } })).reservedQty; }
async function paymentCount(saleId: string) { return prisma.onlinePayment.count({ where: { saleId } }); }

async function clearAll() {
  await prisma.stockMovement.deleteMany({ where: { ingredient: { name: { startsWith: PFX } } } });
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { onlinePaymentId: { not: null } } }).catch(() => {}); // R1: SP provider antes de OnlinePayment (FK RESTRICT).
  await prisma.onlinePayment.deleteMany({ where: { OR: [{ asaasPaymentId: { startsWith: PFX } }, { asaasPaymentId: { startsWith: "pay_" } }] } });
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.salesEventProduct.deleteMany({ where: { salesEvent: { name: { startsWith: PFX } } } });
  await prisma.salesEventWindow.deleteMany({ where: { salesEvent: { name: { startsWith: PFX } } } });
  await prisma.salesEvent.deleteMany({ where: { name: { startsWith: PFX } } });
}
async function dropCatalog() {
  await prisma.recipeItem.deleteMany({ where: { recipe: { product: { name: { startsWith: PFX } } } } });
  await prisma.recipe.deleteMany({ where: { product: { name: { startsWith: PFX } } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } });
}

beforeAll(async () => {
  // schema58 kill switch (doc 156): iniciação exige Settings.asaasEnabled=true no staging.
  await prisma.settings.upsert({ where: { id: 1 }, update: { asaasEnabled: true }, create: { id: 1, asaasEnabled: true } });
  await clearAll(); await dropCatalog();
  await prisma.customer.deleteMany({ where: { phone: "5514900000014" } });
  const c = await prisma.customer.create({ data: { name: `${PFX}cli`, phone: "5514900000014", cpfCnpj: CPF, asaasCustomerId: "cus_test" }, select: { id: true } });
  customerId = c.id;
});
afterAll(async () => {
  await clearAll(); await dropCatalog();
  await prisma.customer.deleteMany({ where: { id: customerId } });
  await prisma.$disconnect();
});
beforeEach(async () => { await clearAll(); await dropCatalog(); createAsaasPayment.mockClear(); });

describe("DATA-013 — guard de pagamento de pré-venda + defense-in-depth", () => {
  it("(5a) pré-venda + PIX → initiation REJEITADA, 0 provider call, 0 OnlinePayment", async () => {
    const p = await createProduct("pix");
    const { eventId, windowId } = await mkEvent(p.productId, 5, 10);
    const saleId = await reservedSale(eventId, windowId, p.productId, 3600e3);
    await expect(initiateOnlinePayment({ kind: "sale", saleId, billingType: "PIX" as any })).rejects.toThrow(/retirada/i);
    expect(createAsaasPayment).not.toHaveBeenCalled();
    expect(await paymentCount(saleId)).toBe(0);
  });

  it("(5b) pré-venda + CARTÃO → initiation REJEITADA (regra é da pré-venda, não do método)", async () => {
    const p = await createProduct("card");
    const { eventId, windowId } = await mkEvent(p.productId, 5, 10);
    const saleId = await reservedSale(eventId, windowId, p.productId, 3600e3);
    await expect(initiateOnlinePayment({ kind: "sale", saleId, billingType: "CREDIT_CARD" as any })).rejects.toThrow(/retirada/i);
    expect(createAsaasPayment).not.toHaveBeenCalled();
    expect(await paymentCount(saleId)).toBe(0);
  });

  it("(6a) Sale comum + PIX → PERMITIDA (regressão: não quebrar pagamento normal)", async () => {
    const p = await createProduct("np1");
    const saleId = await commonSale(p.productId);
    const r = await initiateOnlinePayment({ kind: "sale", saleId, billingType: "PIX" as any, cpfCnpj: CPF });
    expect(r.paymentId).toBeTruthy();
    expect(createAsaasPayment).toHaveBeenCalledTimes(1);
    expect(await paymentCount(saleId)).toBe(1);
  });

  it("(6b) Sale comum + CARTÃO → PERMITIDA (passa do guard e cria cobrança)", async () => {
    const p = await createProduct("np2");
    const saleId = await commonSale(p.productId);
    const r = await initiateOnlinePayment({ kind: "sale", saleId, billingType: "CREDIT_CARD" as any, cpfCnpj: CPF });
    expect(r.paymentId).toBeTruthy();
    expect(createAsaasPayment).toHaveBeenCalledTimes(1);
  });

  it("(7a) cleanup + zero payment → libera normalmente", async () => {
    const p = await createProduct("c0");
    const { eventId, windowId } = await mkEvent(p.productId, 1, 5);
    await reservedSale(eventId, windowId, p.productId, -60e3);
    expect(await cleanupExpiredReservations()).toBe(1);
    expect(await reservedQty(eventId, p.productId)).toBe(0);
  });

  it("(7b) cleanup + payment PENDING → NÃO libera, NÃO cancela", async () => {
    const p = await createProduct("cp");
    const { eventId, windowId } = await mkEvent(p.productId, 1, 5);
    const saleId = await reservedSale(eventId, windowId, p.productId, -60e3);
    await attachPayment(saleId, "PENDING");
    expect(await cleanupExpiredReservations()).toBe(0);
    expect(await reservedQty(eventId, p.productId)).toBe(1); // capacidade intacta
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { status: true } });
    expect(sale.status).toBe("ABERTA"); // não cancelada
  });

  it("(7c) cleanup + RECEIVED → NÃO libera", async () => {
    const p = await createProduct("cr");
    const { eventId, windowId } = await mkEvent(p.productId, 1, 5);
    const saleId = await reservedSale(eventId, windowId, p.productId, -60e3);
    await attachPayment(saleId, "RECEIVED");
    expect(await cleanupExpiredReservations()).toBe(0);
    expect(await reservedQty(eventId, p.productId)).toBe(1);
  });

  it("(7d) cleanup + OVERDUE → NÃO libera (RED provou OVERDUE→PAID; conservador)", async () => {
    const p = await createProduct("co");
    const { eventId, windowId } = await mkEvent(p.productId, 1, 5);
    const saleId = await reservedSale(eventId, windowId, p.productId, -60e3);
    await attachPayment(saleId, "OVERDUE");
    expect(await cleanupExpiredReservations()).toBe(0);
    expect(await reservedQty(eventId, p.productId)).toBe(1);
  });

  it("(8) cleanup + CANCELLED (terminal comprovadamente não-pago) → PODE liberar", async () => {
    const p = await createProduct("cc");
    const { eventId, windowId } = await mkEvent(p.productId, 1, 5);
    const saleId = await reservedSale(eventId, windowId, p.productId, -60e3);
    await attachPayment(saleId, "CANCELLED");
    expect(await cleanupExpiredReservations()).toBe(1);
    expect(await reservedQty(eventId, p.productId)).toBe(0);
  });
});
