import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

// Prisma REAL (staging). Só efeitos externos são mockados.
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
import { sendText } from "@/server/services/whatsapp.service";
import { reserveSalesEventItems, cleanupExpiredReservations } from "@/server/services/sales-event.service";
import { handlePaymentWebhook } from "@/server/services/payment.service";

/**
 * DATA-013 (Opção 1) — cleanup de reserva × pagamento externo tardio: PÓS-FIX.
 *
 * Prospectivamente pré-vendas NÃO iniciam pagamento online (guard em
 * initiateSalePayment — ver data-013-presale-payment-guard.test.ts). Além disso,
 * defense-in-depth: o cleanup NÃO libera/cancela reserva com OnlinePayment não
 * comprovadamente não-pago. Aqui provamos que o estado perigoso PAID+CANCELADA
 * NÃO é mais alcançável PELO CLEANUP.
 *
 * O RED histórico (cleanup→late PIX→RECEIVED+CANCELADA) está preservado em git
 * (commit 2abeeaf) e no doc 71. O resíduo genérico do webhook (marcar RECEIVED
 * sobre Sale já CANCELADA por OUTROS meios) é registrado como PAY-10 (latente,
 * NÃO corrigido neste lote) — ver doc 72.
 */
const PFX = "data013lp-";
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
async function makeReservedSaleWithPayment(eventId: string, windowId: string, productId: string, opts: { withPayment: boolean; expiresInMs: number; paymentStatus?: string }) {
  return prisma.$transaction(async (tx) => {
    await reserveSalesEventItems(tx, { salesEventId: eventId, salesEventWindowId: windowId, items: [{ productId, quantity: 1 }] });
    const s = await tx.sale.create({ data: { status: "ABERTA", customerName: `${PFX}s`, customerId, salesEventId: eventId, salesEventWindowId: windowId, reservationExpiresAt: new Date(Date.now() + opts.expiresInMs), totalRevenue: "10.00", couponDiscount: "0.00" }, select: { id: true } });
    await tx.saleItem.create({ data: { saleId: s.id, productId, quantity: "1.0000", unitPrice: "10.00", unitCost: "1.00", totalPrice: "10.00", totalCost: "1.00" } });
    let asaasPaymentId: string | null = null;
    if (opts.withPayment) {
      asaasPaymentId = `${PFX}pay-${s.id}`;
      await tx.onlinePayment.create({ data: { saleId: s.id, customerId, asaasPaymentId, asaasCustomerId: `${PFX}acust`, billingType: "PIX", value: "10.00", status: (opts.paymentStatus ?? "PENDING") as any, dueDate: new Date(Date.now() + 60 * 60 * 1000) } });
    }
    return { saleId: s.id, asaasPaymentId };
  });
}
function paidWebhook(asaasPaymentId: string, status = "RECEIVED") {
  return handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasPaymentId, status, value: 10 } });
}
async function saidas(ingredientId: string) { return prisma.stockMovement.count({ where: { ingredientId, type: "SAIDA" } }); }
async function reservedQty(eventId: string, productId: string) { return (await prisma.salesEventProduct.findFirstOrThrow({ where: { salesEventId: eventId, productId }, select: { reservedQty: true } })).reservedQty; }

async function clearAll() {
  await prisma.stockMovement.deleteMany({ where: { ingredient: { name: { startsWith: PFX } } } });
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { onlinePaymentId: { not: null } } }).catch(() => {}); // R1: SP provider antes de OnlinePayment (FK RESTRICT).
  await prisma.onlinePayment.deleteMany({ where: { asaasPaymentId: { startsWith: PFX } } });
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
  await clearAll(); await dropCatalog();
  // DATA/CUSTOMER-DELETE-01: FK Restrict → apagar filhos antes do Customer (inclui resíduo de runs anteriores).
  const ph = { customer: { phone: "5514900000013" } };
  await prisma.loyaltyTransaction.deleteMany({ where: ph }).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { onlinePaymentId: { not: null } } }).catch(() => {}); // R1: SP provider antes de OnlinePayment (FK RESTRICT).
  await prisma.onlinePayment.deleteMany({ where: ph }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { sale: ph } }).catch(() => {});
  await prisma.sale.deleteMany({ where: ph }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: ph }).catch(() => {});
  await prisma.customer.deleteMany({ where: { phone: "5514900000013" } });
  const c = await prisma.customer.create({ data: { name: `${PFX}cliente`, phone: "5514900000013" }, select: { id: true } });
  customerId = c.id;
});
afterAll(async () => {
  await clearAll(); await dropCatalog();
  // DATA/CUSTOMER-DELETE-01: FK Restrict → apagar filhos antes do Customer.
  await prisma.loyaltyTransaction.deleteMany({ where: { customerId } }).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { onlinePaymentId: { not: null } } }).catch(() => {}); // R1: SP provider antes de OnlinePayment (FK RESTRICT).
  await prisma.onlinePayment.deleteMany({ where: { customerId } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { sale: { customerId } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { customerId } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerId } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { id: customerId } });
  await prisma.$disconnect();
});
beforeEach(async () => { await clearAll(); await dropCatalog(); vi.mocked(sendText).mockClear(); });

describe("DATA-013 — cleanup × pagamento tardio (pós-fix: estado perigoso não alcançável via cleanup)", () => {
  it("(3/payment-wins) PIX pago ANTES do cleanup → Sale CONCLUIDA, cleanup no-op, capacidade consumida", async () => {
    const p = await createProduct("pw");
    const { eventId, windowId } = await mkEvent(p.productId, 1, 5);
    const { asaasPaymentId } = await makeReservedSaleWithPayment(eventId, windowId, p.productId, { withPayment: true, expiresInMs: -60e3 });
    const r = await paidWebhook(asaasPaymentId!);
    expect(r.processed).toBe(true);
    const sale = await prisma.sale.findFirstOrThrow({ where: { customerName: { startsWith: PFX } }, select: { status: true } });
    expect(sale.status).toBe("CONCLUIDA");
    expect(await cleanupExpiredReservations()).toBe(0);
    expect(await reservedQty(eventId, p.productId)).toBe(1);
  });

  it("(CORE pós-fix) reserva expirada COM PIX PENDING → cleanup NÃO libera; PIX tardio conclui normal (sem PAID+CANCELADA)", async () => {
    const p = await createProduct("core");
    const { eventId, windowId } = await mkEvent(p.productId, 1, 5);
    const { saleId, asaasPaymentId } = await makeReservedSaleWithPayment(eventId, windowId, p.productId, { withPayment: true, expiresInMs: -60e3 });
    // cleanup NÃO age (defense-in-depth: OnlinePayment PENDING)
    expect(await cleanupExpiredReservations()).toBe(0);
    let sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { status: true } });
    expect(sale.status).toBe("ABERTA"); // não cancelada
    expect(await reservedQty(eventId, p.productId)).toBe(1); // capacidade preservada
    // PIX tardio chega → conclui normalmente (Sale ainda ABERTA)
    await paidWebhook(asaasPaymentId!);
    sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { status: true } });
    expect(sale.status).toBe("CONCLUIDA");        // vira venda válida, não CANCELADA
    expect(await saidas(p.ingredientId)).toBe(1);  // estoque baixado (conclusão real)
    expect(await reservedQty(eventId, p.productId)).toBe(1); // capacidade consumida (não devolvida)
  });

  it("(defense) OVERDUE também bloqueia o cleanup (RED provou OVERDUE→PAID)", async () => {
    const p = await createProduct("od");
    const { eventId, windowId } = await mkEvent(p.productId, 1, 5);
    await makeReservedSaleWithPayment(eventId, windowId, p.productId, { withPayment: true, expiresInMs: -60e3, paymentStatus: "OVERDUE" });
    expect(await cleanupExpiredReservations()).toBe(0);
    expect(await reservedQty(eventId, p.productId)).toBe(1);
  });

  it("(no-provider) reserva expira SEM pagamento (pickup/dinheiro) → cleanup libera normalmente", async () => {
    const p = await createProduct("np");
    const { eventId, windowId } = await mkEvent(p.productId, 1, 5);
    await makeReservedSaleWithPayment(eventId, windowId, p.productId, { withPayment: false, expiresInMs: -60e3 });
    expect(await cleanupExpiredReservations()).toBe(1);
    expect(await reservedQty(eventId, p.productId)).toBe(0);
  });

  it("(PAY-10 — corrigido em F0.5, doc 114) Sale CANCELADA por OUTROS meios + PIX tardio → webhook marca RECEIVED (fato) mas NÃO envia sucesso ao cliente", async () => {
    // NÃO passa pelo cleanup (que agora pula pagamento pendente). Simula uma Sale
    // cancelada por outra via e um PAID tardio: documenta o gap GENÉRICO do webhook
    // (PAY-10), separado de DATA-013.
    const p = await createProduct("pay10");
    const { eventId, windowId } = await mkEvent(p.productId, 1, 5);
    const { saleId, asaasPaymentId } = await makeReservedSaleWithPayment(eventId, windowId, p.productId, { withPayment: true, expiresInMs: 3600e3 });
    await prisma.sale.update({ where: { id: saleId }, data: { status: "CANCELADA", cancelReason: "cancelada manualmente (fora do cleanup)" } });
    const r = await paidWebhook(asaasPaymentId!);
    const pay = await prisma.onlinePayment.findFirstOrThrow({ where: { asaasPaymentId: asaasPaymentId! }, select: { status: true } });
    expect(pay.status).toBe("RECEIVED");            // PAY-10: pagamento marcado pago
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { status: true } });
    expect(sale.status).toBe("CANCELADA");          // venda segue cancelada
    expect(await saidas(p.ingredientId)).toBe(0);
    expect(vi.mocked(sendText)).not.toHaveBeenCalled(); // PAY-10 fix: zero sucesso ao cliente com venda cancelada
    expect(r.processed).toBe(true);
  });
});
