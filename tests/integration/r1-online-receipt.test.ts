import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
// R1 ONLINE RECEIPT (schema62, docs 190/191) — SalePayment canônico para settlement do provedor aceito.
// Prisma REAL (staging); Asaas MOCKADO. Cobre: writer PROVIDER, split, wrong-amount, idempotência, concorrência,
// removal source-aware, detector MANUAL-only, #37/#104 replay, segurança (não forjar), DB CHECK/FK.
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
});
vi.mock("@/server/services/asaas.service", () => ({
  mapAsaasStatus: (s: string) => s.toUpperCase(),
  isAsaasConfigured: () => true,
  getAsaasPayment: vi.fn(), updateAsaasPaymentValue: vi.fn(), getAsaasPixQrCode: vi.fn(),
}));
vi.mock("@/server/services/push.service", () => ({ sendPushToAllUsers: vi.fn().mockResolvedValue(undefined), isPushConfigured: () => true }));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn().mockResolvedValue({ ok: true }) }));
vi.mock("@/server/services/raffle.service", () => ({ confirmRaffleEntriesFromPayment: vi.fn(), releasePendingRaffleEntries: vi.fn() }));

import { prisma } from "@/lib/prisma";
import { addSalePayment, removeSalePayment, cancelSaleCore, reopenSale, concludeSaleCore } from "@/server/services/sales.service";
import { handlePaymentWebhook } from "@/server/services/payment.service";

const PFX = "r1recv-";
let productId = "", customerId = "", ingredientId = "", userId = "";
let n = 0;

async function mkSale(revenue: number) {
  return prisma.sale.create({
    data: { source: "SITE", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s${n++}`, customerId, totalRevenue: revenue.toFixed(2),
      items: { create: [{ productId, quantity: "1.0000", unitPrice: revenue.toFixed(2), unitCost: "1.0000", totalPrice: revenue.toFixed(2), totalCost: "1.0000" }] } },
    select: { id: true, number: true },
  });
}
async function mkOnlinePayment(saleId: string, value: number, billingType = "PIX"): Promise<{ id: string; asaasPaymentId: string }> {
  const asaasPaymentId = `pay_${PFX}${n++}`;
  const op = await prisma.onlinePayment.create({ data: { saleId, customerId, asaasCustomerId: "cus_t", asaasPaymentId, billingType: billingType as never, value: value.toFixed(2), status: "PENDING", initiationState: "ACTIVE", dueDate: new Date(Date.now()+86400000) }, select: { id: true } });
  return { id: op.id, asaasPaymentId };
}
async function webhookReceived(asaasPaymentId: string, value: number) {
  return handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasPaymentId, status: "RECEIVED", value } } as never);
}
const sps = (saleId: string) => prisma.salePayment.findMany({ where: { saleId }, orderBy: { createdAt: "asc" } });
const providerSPs = (saleId: string) => prisma.salePayment.count({ where: { saleId, source: "PROVIDER" } });
const saleStatus = async (id: string) => (await prisma.sale.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;

beforeAll(async () => {
  await prisma.settings.upsert({ where: { id: 1 }, update: { asaasEnabled: true }, create: { id: 1, asaasEnabled: true } });
  ingredientId = (await prisma.ingredient.create({ data: { name: `${PFX}i`, category: "OUTRO" as never, unit: "UNIDADE" as never, unitCost: "1.0000" }, select: { id: true } })).id;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "10.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  const rec = await prisma.recipe.create({ data: { productId }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: rec.id, ingredientId, quantity: "1.0000", unit: "UNIDADE" as never, unitCostSnapshot: "1.0000", totalCost: "1.0000" } });
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: "5514900000913", asaasCustomerId: "cus_t" } as never, select: { id: true } })).id;
  userId = (await prisma.user.create({ data: { name: `${PFX}u`, email: `${PFX}u@x.local`, passwordHash: "x", role: "ADMIN" } as never, select: { id: true } })).id;
});
beforeEach(() => { vi.clearAllMocks(); });
afterAll(async () => {
  const ids = (await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((s) => s.id);
  await prisma.paymentReconciliationCase.deleteMany({ where: { subjectSaleId: { in: ids } } }).catch(()=>{});
  await prisma.salePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(()=>{});
  await prisma.onlinePayment.deleteMany({ where: { OR: [{ saleId: { in: ids } }, { customerId }] } }).catch(()=>{});
  await prisma.stockMovement.deleteMany({ where: { OR: [{ referenceId: { in: ids } }, { ingredientId }] } }).catch(()=>{});
  await prisma.loyaltyTransaction.deleteMany({ where: { customerId } }).catch(()=>{});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } }).catch(()=>{});
  await prisma.sale.deleteMany({ where: { id: { in: ids } } }).catch(()=>{});
  await prisma.recipeItem.deleteMany({ where: { ingredientId } }).catch(()=>{});
  await prisma.recipe.deleteMany({ where: { productId } }).catch(()=>{});
  await prisma.product.deleteMany({ where: { id: productId } }).catch(()=>{});
  await prisma.ingredient.deleteMany({ where: { id: ingredientId } }).catch(()=>{});
  await prisma.user.deleteMany({ where: { id: userId } }).catch(()=>{});
  await prisma.customer.deleteMany({ where: { id: customerId } }).catch(()=>{});
  await prisma.$disconnect();
});

describe("R1 §19 — pagamento online normal cria SalePayment PROVIDER", () => {
  it("full payment: RECEIVED == payable → 1 provider SP (amount=value, fee/net NULL), Sale CONCLUIDA, totalPaid=value", async () => {
    const s = await mkSale(50);
    const op = await mkOnlinePayment(s.id, 50);
    await webhookReceived(op.asaasPaymentId, 50);
    expect(await saleStatus(s.id)).toBe("CONCLUIDA");
    const rows = await sps(s.id);
    expect(rows.length).toBe(1);
    expect(rows[0].source).toBe("PROVIDER");
    expect(rows[0].onlinePaymentId).toBe(op.id);
    expect(rows[0].method).toBe("PIX");
    expect(Number(rows[0].amount)).toBe(50);
    expect(rows[0].feeAmount).toBeNull();
    expect(rows[0].netAmount).toBeNull();
    expect(rows[0].feePercent).toBeNull();
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: s.id }, select: { totalPaid: true } });
    expect(Number(sale.totalPaid)).toBe(50);
  });
});

// PAY-13-REMAINING (doc 193): a antiga suíte "R1 §18/§20 split-online NÃO suportado hoje" foi REMOVIDA —
// aquela asserção codificava o bug (readCurrentPayableLocked = basePayable cheio). O split do remanescente
// agora é aceito e coberto por "PAY-13-REMAINING §19" abaixo.

describe("PAY-13-REMAINING §20 — double-receipt NÃO aceito como settlement normal (integridade)", () => {
  it("manual 100 + provider 100 (target 100) → provider 0, sem conclusão pelo recibo, totalPaid NÃO vira 200", async () => {
    const s = await mkSale(100);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 100 } as never);
    // manual já quitou → a Sale continua ABERTA (addSalePayment não conclui); remaining = 0
    const op = await mkOnlinePayment(s.id, 100);
    await webhookReceived(op.asaasPaymentId, 100);
    expect(await providerSPs(s.id)).toBe(0);
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: s.id }, select: { totalPaid: true } });
    expect(Number(sale.totalPaid)).toBe(100); // NÃO 200
    expect(await prisma.paymentReconciliationCase.count({ where: { subjectSaleId: s.id, type: "PROVIDER_AMOUNT_MISMATCH" } })).toBe(1);
  });
});

describe("PAY-13-REMAINING §19 — split remainder aceito contra o remanescente", () => {
  it("manual 40 + provider 60 (target 100) → provider SP 60, totalPaid 100, CONCLUIDA", async () => {
    const s = await mkSale(100);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 40 } as never);
    const op = await mkOnlinePayment(s.id, 60);
    await webhookReceived(op.asaasPaymentId, 60);
    expect(await saleStatus(s.id)).toBe("CONCLUIDA");
    expect(await providerSPs(s.id)).toBe(1);
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: s.id }, select: { totalPaid: true } });
    expect(Number(sale.totalPaid)).toBe(100);
  });
});

describe("PAY-13-REMAINING §9 — stale full charge após manual parcial → fail-closed", () => {
  it("manual 40 + provider recebe 100 (remaining 60) → mismatch, 0 provider SP, ABERTA", async () => {
    const s = await mkSale(100);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 40 } as never);
    const op = await mkOnlinePayment(s.id, 100);
    await webhookReceived(op.asaasPaymentId, 100);
    expect(await saleStatus(s.id)).toBe("ABERTA");
    expect(await providerSPs(s.id)).toBe(0);
  });
});

describe("R1 §21 — valor errado (PAY-13 mismatch)", () => {
  it("provider 60 vs basePayable 100 → mismatch, 0 provider SP, Sale ABERTA", async () => {
    const s = await mkSale(100);
    const op = await mkOnlinePayment(s.id, 60);
    await webhookReceived(op.asaasPaymentId, 60);
    expect(await saleStatus(s.id)).toBe("ABERTA");
    expect(await providerSPs(s.id)).toBe(0);
    expect(await prisma.paymentReconciliationCase.count({ where: { subjectSaleId: s.id, type: "PROVIDER_AMOUNT_MISMATCH" } })).toBe(1);
  });
});

describe("R1 §23 — idempotência", () => {
  it("RECEIVED ×10 + CONFIRMED → exatamente 1 provider SP", async () => {
    const s = await mkSale(30);
    const op = await mkOnlinePayment(s.id, 30);
    for (let i = 0; i < 10; i++) await webhookReceived(op.asaasPaymentId, 30);
    await handlePaymentWebhook({ event: "PAYMENT_CONFIRMED", payment: { id: op.asaasPaymentId, status: "CONFIRMED", value: 30 } } as never);
    expect(await providerSPs(s.id)).toBe(1);
    expect(await saleStatus(s.id)).toBe("CONCLUIDA");
  });
  it("concorrência ×20 do mesmo webhook → 1 provider SP, sem P2002 vazado", async () => {
    const s = await mkSale(25);
    const op = await mkOnlinePayment(s.id, 25);
    const r = await Promise.allSettled(Array.from({ length: 20 }, () => webhookReceived(op.asaasPaymentId, 25)));
    expect(r.every((x) => x.status === "fulfilled")).toBe(true);
    expect(await providerSPs(s.id)).toBe(1);
  });
});

describe("R1 §26/§27 — removal source-aware + detector MANUAL-only", () => {
  it("removeSalePayment de provider SP → BusinessError; SP preservado", async () => {
    const s = await mkSale(40);
    const op = await mkOnlinePayment(s.id, 40);
    await webhookReceived(op.asaasPaymentId, 40);
    const row = (await sps(s.id))[0];
    await expect(removeSalePayment(row.id)).rejects.toThrow(/provedor|online/i);
    expect(await prisma.salePayment.count({ where: { id: row.id } })).toBe(1);
  });
  it("manual draft (ABERTA) segue removível", async () => {
    const s = await mkSale(30);
    const sp = await addSalePayment(s.id, { method: "DINHEIRO", amount: 30 } as never) as { id: string };
    await removeSalePayment(sp.id);
    expect(await prisma.salePayment.count({ where: { id: sp.id } })).toBe(0);
  });
  it("provider PIX NÃO gera MANUAL_RECEIPT_UNVERIFIED; manual PIX (sem online) gera ao concluir", async () => {
    const sPix = await mkSale(30);
    const opPix = await mkOnlinePayment(sPix.id, 30);
    await webhookReceived(opPix.asaasPaymentId, 30);
    expect(await prisma.paymentReconciliationCase.count({ where: { subjectSaleId: sPix.id, type: "MANUAL_RECEIPT_UNVERIFIED" } })).toBe(0);
    const sMan = await mkSale(30);
    await addSalePayment(sMan.id, { method: "PIX", amount: 30 } as never);
    await prisma.$transaction((tx) => concludeSaleCore(tx, sMan.id, { byUserId: userId }));
    expect(await prisma.paymentReconciliationCase.count({ where: { subjectSaleId: sMan.id, type: "MANUAL_RECEIPT_UNVERIFIED" } })).toBe(1);
  });
});

describe("R1 §29 — #37-style double-entry bloqueado pelo cap", () => {
  it("provider 98.50 → reopen → addSalePayment PIX 98.50 negado (venda quitada)", async () => {
    const s = await mkSale(98.5);
    const op = await mkOnlinePayment(s.id, 98.5);
    await webhookReceived(op.asaasPaymentId, 98.5);
    expect(await providerSPs(s.id)).toBe(1);
    await reopenSale(s.id);
    await expect(addSalePayment(s.id, { method: "PIX", amount: 98.5 } as never)).rejects.toThrow(/quitada|maior que o saldo/i);
    expect(await providerSPs(s.id)).toBe(1);
  });
});

describe("R1 §30/§31 — replay histórico não faz backfill/link implícito", () => {
  it("#104-style: OnlinePayment RECEIVED + Sale já CONCLUIDA + 0 SalePayment → replay mantém 0 provider SP", async () => {
    const s = await mkSale(9.9);
    const op = await mkOnlinePayment(s.id, 9.9);
    // conclui a venda por fora (sem passar pelo provider-receipt writer), simulando histórico
    await prisma.$transaction((tx) => concludeSaleCore(tx, s.id, { byUserId: userId }));
    await prisma.onlinePayment.update({ where: { id: op.id }, data: { status: "RECEIVED", paidAt: new Date() } });
    expect(await providerSPs(s.id)).toBe(0);
    // replay do webhook: Sale não-ABERTA → concludeSaleCore no-op → sem provider SP
    await webhookReceived(op.asaasPaymentId, 9.9);
    expect(await providerSPs(s.id)).toBe(0);
  });
  it("#37-style: Sale CONCLUIDA com SalePayment MANUAL PIX + replay webhook → não auto-linka, não cria 2ª row", async () => {
    const s = await mkSale(98.5);
    await addSalePayment(s.id, { method: "PIX", amount: 98.5 } as never);
    const op = await mkOnlinePayment(s.id, 98.5);
    await prisma.$transaction((tx) => concludeSaleCore(tx, s.id, { byUserId: userId }));
    await prisma.onlinePayment.update({ where: { id: op.id }, data: { status: "RECEIVED", paidAt: new Date() } });
    await webhookReceived(op.asaasPaymentId, 98.5);
    const rows = await sps(s.id);
    expect(rows.length).toBe(1);
    expect(rows[0].source).toBe("MANUAL");
    expect(rows[0].onlinePaymentId).toBeNull();
  });
});

describe("R1 §8/§47 — DB CHECK/FK/segurança", () => {
  it("CHECK sp_source_shape rejeita combinações inválidas; aceita válidas", async () => {
    const s = await mkSale(10);
    const op = await mkOnlinePayment(s.id, 10);
    // MANUAL + onlinePaymentId → reject
    await expect(prisma.salePayment.create({ data: { saleId: s.id, source: "MANUAL", onlinePaymentId: op.id, method: "PIX", amount: "10.00" } as never })).rejects.toThrow();
    // PROVIDER + null → reject (CHECK)
    await expect(prisma.salePayment.create({ data: { saleId: s.id, source: "PROVIDER", method: "PIX", amount: "10.00" } as never })).rejects.toThrow();
    // PROVIDER + id → accept
    const okRow = await prisma.salePayment.create({ data: { saleId: s.id, source: "PROVIDER", onlinePaymentId: op.id, method: "PIX", amount: "10.00" } as never, select: { id: true } });
    expect(okRow.id).toBeTruthy();
    // 2ª PROVIDER no mesmo onlinePaymentId → UNIQUE reject
    const op2sale = await mkSale(5); const op2 = await mkOnlinePayment(op2sale.id, 5);
    await expect(prisma.salePayment.create({ data: { saleId: s.id, source: "PROVIDER", onlinePaymentId: op.id, method: "PIX", amount: "10.00" } as never })).rejects.toThrow();
    void op2;
    // DELETE do OnlinePayment ancorado → FK RESTRICT
    await expect(prisma.onlinePayment.delete({ where: { id: op.id } })).rejects.toThrow();
  });
});
