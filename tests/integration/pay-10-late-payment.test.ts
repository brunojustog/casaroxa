import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
// Prisma REAL (staging). Só efeitos externos são mockados.
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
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
vi.mock("@/server/services/raffle.service", () => ({ confirmRaffleEntriesFromPayment: vi.fn(), releasePendingRaffleEntries: vi.fn() }));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn().mockResolvedValue({ ok: true }) }));
vi.mock("@/server/services/push.service", () => ({ sendPushToAllUsers: vi.fn().mockResolvedValue(undefined), isPushConfigured: () => true }));

import { prisma } from "@/lib/prisma";
import { sendText } from "@/server/services/whatsapp.service";
import { sendPushToAllUsers } from "@/server/services/push.service";
import { handlePaymentWebhook } from "@/server/services/payment.service";
import { cancelSale } from "@/server/services/sales.service";

/**
 * PAY-10 — late payment after cancelled Sale (F0.5, doc 114).
 * Invariante: o FATO financeiro do provider (OnlinePayment RECEIVED) é sempre registrado; a transição de negócio da Sale só acontece
 * pela claim atômica de `concludeSaleCore` (status ABERTA); Sale cancelada NUNCA é ressuscitada/concluída pelo webhook; sem
 * estoque, sem loyalty, sem mensagem de sucesso ao cliente; exceção de reconciliação visível ao administrativo (push admin),
 * derivável mecanicamente = (OnlinePayment ∈ {RECEIVED,CONFIRMED}) ∧ (Sale = CANCELADA). Replay ×N = 1 transição financeira, 0 duplicatas.
 */
const PFX = "pay10-";
let customerId = "";
let userId = "";
let ingredientId = "";
let productId = "";

const successMsgs = () => vi.mocked(sendText).mock.calls.filter((c) => /Pagamento recebido/.test(String(c[0]?.message ?? "")));
const depositMsgs = () => vi.mocked(sendText).mock.calls.filter((c) => /Sinal recebido/.test(String(c[0]?.message ?? "")));
const adminAlerts = () => vi.mocked(sendPushToAllUsers).mock.calls;
const saidas = (saleId: string) => prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: saleId, type: "SAIDA" } });
const ajustes = (saleId: string) => prisma.stockMovement.count({ where: { referenceType: "SALE_CANCEL", referenceId: saleId } });
const earns = (saleId: string) => prisma.loyaltyTransaction.count({ where: { saleId, type: "EARN" } });
const reversals = (customer: string) => prisma.loyaltyTransaction.count({ where: { customerId: customer, type: "REVERSAL" } });
const outbox = (saleId: string) => prisma.outboundNotification.count({ where: { aggregateId: saleId } });
const sale = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id }, select: { status: true, closedAt: true, cancelledAt: true, progress: true } });
const payment = (asaasId: string) => prisma.onlinePayment.findUniqueOrThrow({ where: { asaasPaymentId: asaasId }, select: { status: true, paidAt: true, lastEventRaw: true } });
const paidWebhook = (asaasId: string, status = "RECEIVED") => handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasId, status, value: 10 } });

async function mkSale(tag: string) {
  const s = await prisma.sale.create({ data: { status: "ABERTA", customerName: `${PFX}${tag}`, customerId, totalRevenue: "10.00" }, select: { id: true } });
  await prisma.saleItem.create({ data: { saleId: s.id, productId, quantity: "1.0000", unitPrice: "10.00", unitCost: "1.00", totalPrice: "10.00", totalCost: "1.00" } });
  const asaasPaymentId = `${PFX}pay-${s.id}`;
  await prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasPaymentId, asaasCustomerId: `${PFX}acust`, billingType: "PIX", value: "10.00", status: "PENDING", dueDate: new Date(Date.now() + 86400e3) } });
  return { saleId: s.id, asaasPaymentId };
}

beforeAll(async () => {
  await cleanup();
  const u = await prisma.user.create({ data: { email: `${PFX}admin@test.local`, name: `${PFX}admin`, passwordHash: "x", role: "ADMIN" }, select: { id: true } });
  userId = u.id;
  const c = await prisma.customer.create({ data: { name: `${PFX}cliente`, phone: "+5514900000910" }, select: { id: true } });
  customerId = c.id;
  const ing = await prisma.ingredient.create({ data: { name: `${PFX}ing`, category: "OUTRO" as never, unit: "UNIDADE" as never, unitCost: "1.0000" }, select: { id: true } });
  ingredientId = ing.id;
  const prod = await prisma.product.create({ data: { name: `${PFX}prod`, category: "EXTRAS" as never, salePrice: "10.00" }, select: { id: true } });
  productId = prod.id;
  const rec = await prisma.recipe.create({ data: { productId: prod.id }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: rec.id, ingredientId: ing.id, quantity: "1.0000", unit: "UNIDADE" as never, unitCostSnapshot: "1.0000", totalCost: "1.0000" } });
});
beforeEach(() => { vi.mocked(sendText).mockClear(); vi.mocked(sendPushToAllUsers).mockClear(); });
afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

async function cleanup() {
  const sales = await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } });
  const ids = sales.map((s) => s.id);
  await prisma.outboundNotification.deleteMany({ where: { aggregateId: { in: ids } } });
  await prisma.stockMovement.deleteMany({ where: { referenceId: { in: ids } } });
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {}); // R1 (schema62): provider SP → antes de OnlinePayment (FK RESTRICT).
  await prisma.onlinePayment.deleteMany({ where: { asaasPaymentId: { startsWith: PFX } } });
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { phone: "+5514900000910" } } });
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } });
  await prisma.sale.deleteMany({ where: { id: { in: ids } } });
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerPhone: "+5514900000911" } } });
  await prisma.orderRequest.deleteMany({ where: { customerPhone: "+5514900000911" } });
  await prisma.recipeItem.deleteMany({ where: { ingredient: { name: { startsWith: PFX } } } });
  await prisma.recipe.deleteMany({ where: { product: { name: { startsWith: PFX } } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.customer.deleteMany({ where: { phone: "+5514900000910" } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } });
}

describe("PAY-10 · matriz", () => {
  it("caso normal (não pode quebrar): PENDING + Sale ABERTA + RECEIVED → CONCLUIDA, estoque 1, EARN 1, 1 mensagem de sucesso, 0 alerta admin", async () => {
    const { saleId, asaasPaymentId } = await mkSale("normal");
    const r = await paidWebhook(asaasPaymentId);
    expect(r.processed).toBe(true);
    expect((await sale(saleId)).status).toBe("CONCLUIDA");
    expect((await payment(asaasPaymentId)).status).toBe("RECEIVED");
    expect(await saidas(saleId)).toBe(1);
    expect(await earns(saleId)).toBe(1);
    expect(successMsgs().length).toBe(1);
    expect(adminAlerts().length).toBe(0);
  });

  it("same provider event replay ×2 no caso normal → 1 conclusão, 1 mensagem", async () => {
    const { saleId, asaasPaymentId } = await mkSale("replay-normal");
    await paidWebhook(asaasPaymentId); await paidWebhook(asaasPaymentId);
    expect(await saidas(saleId)).toBe(1); expect(await earns(saleId)).toBe(1); expect(successMsgs().length).toBe(1);
  });

  it("PAY-10: Sale CANCELADA (cancelSale real) + RECEIVED tardio → payment RECEIVED (fato registrado, paidAt), Sale segue CANCELADA, estoque 0, EARN 0, 0 mensagem de sucesso, 1 alerta admin, processed", async () => {
    const { saleId, asaasPaymentId } = await mkSale("late");
    await cancelSale(saleId, userId, "cliente desistiu");
    expect((await sale(saleId)).status).toBe("CANCELADA");
    const r = await paidWebhook(asaasPaymentId);
    expect(r.processed).toBe(true);
    const p = await payment(asaasPaymentId);
    expect(p.status).toBe("RECEIVED"); expect(p.paidAt).not.toBeNull(); expect(p.lastEventRaw).toBeTruthy();
    const s = await sale(saleId);
    expect(s.status).toBe("CANCELADA"); expect(s.closedAt).toBeNull();
    expect(await saidas(saleId)).toBe(0); expect(await earns(saleId)).toBe(0); expect(await outbox(saleId)).toBe(0);
    expect(successMsgs().length).toBe(0);
    expect(adminAlerts().length).toBe(1);
    // exceção derivável mecanicamente (sem campo novo, sem texto livre)
    const exc = await prisma.onlinePayment.count({ where: { saleId, status: { in: ["RECEIVED", "CONFIRMED"] }, sale: { status: "CANCELADA" } } });
    expect(exc).toBe(1);
  });

  it("PAY-10 replay ×5: 1 transição financeira, paidAt estável, 0 mensagens, 0 estoque/loyalty, alerta admin no máximo 1", async () => {
    const { saleId, asaasPaymentId } = await mkSale("late5");
    await cancelSale(saleId, userId, "x");
    for (let i = 0; i < 5; i++) expect((await paidWebhook(asaasPaymentId)).processed).toBe(true);
    const p = await payment(asaasPaymentId);
    expect(p.status).toBe("RECEIVED");
    const paidAt1 = p.paidAt;
    await paidWebhook(asaasPaymentId);
    expect((await payment(asaasPaymentId)).paidAt?.getTime()).toBe(paidAt1?.getTime());
    expect((await sale(saleId)).status).toBe("CANCELADA");
    expect(await saidas(saleId)).toBe(0); expect(await earns(saleId)).toBe(0);
    expect(successMsgs().length).toBe(0);
    expect(adminAlerts().length).toBeLessThanOrEqual(1);
  });

  it("RECEIVED antes do CANCEL (venda paga, depois admin cancela): compensação normal; payment permanece RECEIVED (sem refund) — caracterização §12", async () => {
    const { saleId, asaasPaymentId } = await mkSale("paid-then-cancel");
    await paidWebhook(asaasPaymentId);
    expect((await sale(saleId)).status).toBe("CONCLUIDA");
    await cancelSale(saleId, userId, "arrependimento");
    expect((await sale(saleId)).status).toBe("CANCELADA");
    expect(await saidas(saleId)).toBe(1); expect(await ajustes(saleId)).toBe(1);
    expect(await earns(saleId)).toBe(1);
    expect((await payment(asaasPaymentId)).status).toBe("RECEIVED"); // fato financeiro preservado; estorno é decisão administrativa (F1)
    expect(successMsgs().length).toBe(1); // a mensagem legítima do pagamento (antes do cancel)
  });

  it("CANCEL × RECEIVED concorrentes (5 rodadas): resultado determinístico — ou exceção PAY-10 (CANCELADA, 0 efeitos, 0 sucesso) ou conclusão + cancel compensado; nunca CONCLUIDA com cancel bem-sucedido, nunca estoque líquido ≠ 0 numa CANCELADA", async () => {
    for (let round = 0; round < 5; round++) {
      vi.mocked(sendText).mockClear(); vi.mocked(sendPushToAllUsers).mockClear();
      const { saleId, asaasPaymentId } = await mkSale(`race${round}`);
      const [c, w] = await Promise.allSettled([cancelSale(saleId, userId, "race"), paidWebhook(asaasPaymentId)]);
      expect(w.status).toBe("fulfilled");
      const s = await sale(saleId); const p = await payment(asaasPaymentId);
      expect(p.status).toBe("RECEIVED"); // fato financeiro sempre registrado
      const out = await saidas(saleId); const adj = await ajustes(saleId);
      if (s.status === "CANCELADA") {
        expect(out - adj).toBe(0); // líquido zero: ou 0/0 (cancel primeiro) ou 1/1 (webhook concluiu, cancel compensou)
        if (out === 0) { expect(successMsgs().length).toBe(0); expect(await earns(saleId)).toBe(0); }
        else { expect(successMsgs().length).toBe(1); expect(await earns(saleId)).toBe(1); }
      } else {
        expect(s.status).toBe("CONCLUIDA");
        expect(c.status).toBe("rejected"); // cancel perdeu a claim (venda mudou de estado)
        expect(out).toBe(1); expect(adj).toBe(0); expect(successMsgs().length).toBe(1);
      }
    }
  });

  it("unknown payment → processed=false, nada escrito; payload sem payment.id → processed=false", async () => {
    const r = await handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: `${PFX}nao-existe`, status: "RECEIVED" } });
    expect(r.processed).toBe(false);
    expect(successMsgs().length).toBe(0); expect(adminAlerts().length).toBe(0);
    expect((await handlePaymentWebhook({ event: "PAYMENT_RECEIVED" })).processed).toBe(false);
  });

  it("sinal de encomenda: OrderRequest CANCELADA + depósito RECEIVED tardio → depositPaidAt registrado, 0 'Sinal recebido', 1 alerta admin", async () => {
    const or = await prisma.orderRequest.create({ data: { customerName: `${PFX}OR`, customerPhone: "+5514900000911", requestedFor: new Date(Date.now() + 86400e3), status: "CANCELADA", depositRequiredCents: 1000, customerId } as never, select: { id: true } });
    const asaasPaymentId = `${PFX}pay-or-${or.id}`;
    await prisma.onlinePayment.create({ data: { orderRequestId: or.id, customerId, asaasPaymentId, asaasCustomerId: `${PFX}acust`, billingType: "PIX", value: "10.00", status: "PENDING", dueDate: new Date(Date.now() + 86400e3) } });
    const r = await paidWebhook(asaasPaymentId);
    expect(r.processed).toBe(true);
    expect((await payment(asaasPaymentId)).status).toBe("RECEIVED");
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: or.id }, select: { depositPaidAt: true, status: true } })).depositPaidAt).not.toBeNull();
    expect(depositMsgs().length).toBe(0);
    expect(adminAlerts().length).toBe(1);
  });
});
