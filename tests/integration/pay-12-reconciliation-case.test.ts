import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
// PAY-12/DATA-030 (schema61) — PaymentReconciliationCase (slice v1 case-only). Prisma REAL (staging); Asaas MOCKADO.
// Cobre idempotência de ocorrência, integrações PAY-10/12/13, detecção manual + ambiguidade #37, concorrência, multi-condição.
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
import { cancelSaleCore, addSalePayment, concludeSaleCore, removeSalePayment, reopenSale } from "@/server/services/sales.service";
import { handlePaymentWebhook } from "@/server/services/payment.service";
import {
  ensureManualUnverifiedCase,
  ensureOverpaymentCase,
  ensureProviderMismatchCase,
} from "@/server/services/payment-reconciliation.service";

const PFX = "p12rc-";
let productId = "", customerId = "", ingredientId = "", userId = "";
let n = 0;

async function mkSale(opts: { revenue: number; status?: "ABERTA" | "CONCLUIDA" | "CANCELADA" }) {
  const { revenue, status = "ABERTA" } = opts;
  const s = await prisma.sale.create({
    data: { source: "SITE", status, progress: "NOVO", customerName: `${PFX}s${n++}`, customerId, totalRevenue: revenue.toFixed(2),
      items: { create: [{ productId, quantity: "1.0000", unitPrice: revenue.toFixed(2), unitCost: "1.0000", totalPrice: revenue.toFixed(2), totalCost: "1.0000" }] } },
    select: { id: true, number: true },
  });
  return s;
}
async function mkOnlinePayment(saleId: string, status: string, value: number) {
  return prisma.onlinePayment.create({ data: { saleId, customerId, asaasCustomerId: "cus_t", asaasPaymentId: `pay_${PFX}${n++}`, billingType: "PIX", value: value.toFixed(2), status: status as never, initiationState: "ACTIVE", dueDate: new Date(Date.now()+86400000), ...(status==="RECEIVED"?{paidAt:new Date()}:{}) }, select: { id: true } });
}
const cases = (saleId: string) => prisma.paymentReconciliationCase.findMany({ where: { subjectSaleId: saleId } });
const caseCount = async (saleId: string, type?: string) => (await prisma.paymentReconciliationCase.count({ where: { subjectSaleId: saleId, ...(type?{type: type as never}:{}) } }));

beforeAll(async () => {
  await prisma.settings.upsert({ where: { id: 1 }, update: { asaasEnabled: true }, create: { id: 1, asaasEnabled: true } });
  const ing = await prisma.ingredient.create({ data: { name: `${PFX}i`, category: "OUTRO" as never, unit: "UNIDADE" as never, unitCost: "1.0000" }, select: { id: true } }); ingredientId = ing.id;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "10.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  const rec = await prisma.recipe.create({ data: { productId }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: rec.id, ingredientId, quantity: "1.0000", unit: "UNIDADE" as never, unitCostSnapshot: "1.0000", totalCost: "1.0000" } });
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: "5514900000912", asaasCustomerId: "cus_t" } as never, select: { id: true } })).id;
  userId = (await prisma.user.create({ data: { name: `${PFX}u`, email: `${PFX}u@x.local`, passwordHash: "x", role: "ADMIN" } as never, select: { id: true } })).id;
});
beforeEach(() => { vi.clearAllMocks(); });
afterAll(async () => {
  const ids = (await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((s) => s.id);
  await prisma.paymentReconciliationCase.deleteMany({ where: { subjectSaleId: { in: ids } } }).catch(()=>{});
  await prisma.salePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(()=>{}); // R1: SP provider antes de OnlinePayment (FK RESTRICT).
  await prisma.onlinePayment.deleteMany({ where: { OR: [{ saleId: { in: ids } }, { customerId }] } }).catch(()=>{});
  await prisma.stockMovement.deleteMany({ where: { OR: [{ referenceType: "SALE", referenceId: { in: ids } }, { ingredientId }] } }).catch(()=>{});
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

describe("PAY-12 §25 — cancelSaleCore cria case idempotente", () => {
  it("cancelar venda com SalePayment local → CANCELLED_SALE_WITH_RECEIPT (CANCELLATION_SNAPSHOT); rerun cancel → 1 case", async () => {
    const s = await mkSale({ revenue: 79.90 });
    await addSalePayment(s.id, { method: "CARTAO_CREDITO", amount: 79.90 } as never);
    await prisma.$transaction((tx) => cancelSaleCore(tx, s.id, userId, "teste"));
    expect(await caseCount(s.id, "CANCELLED_SALE_WITH_RECEIPT")).toBe(1);
    // idempotente: cancelar de novo (no-op) não duplica
    await prisma.$transaction((tx) => cancelSaleCore(tx, s.id, userId, "teste"));
    expect(await caseCount(s.id, "CANCELLED_SALE_WITH_RECEIPT")).toBe(1);
    const c = (await cases(s.id))[0];
    expect(c.anchorKind).toBe("CANCELLATION_SNAPSHOT");
    expect(Number(c.observedAmountAtDetection)).toBe(79.90);
  });
  it("cancelar venda SEM recibo → nenhum case", async () => {
    const s = await mkSale({ revenue: 50 });
    await prisma.$transaction((tx) => cancelSaleCore(tx, s.id, userId, "teste"));
    expect(await caseCount(s.id)).toBe(0);
  });
});

describe("PAY-13 §27 — webhook mismatch cria PROVIDER_AMOUNT_MISMATCH idempotente", () => {
  it("RECEIVED valor divergente (venda ABERTA) → 1 case; webhook ×10 → 1 case; venda NÃO concluída", async () => {
    const s = await mkSale({ revenue: 70 });
    const op = await mkOnlinePayment(s.id, "PENDING", 100); // cobrança 100, venda vale 70
    for (let i = 0; i < 10; i++) {
      await handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: (await prisma.onlinePayment.findUniqueOrThrow({ where: { id: op.id }, select: { asaasPaymentId: true } })).asaasPaymentId, status: "RECEIVED", value: 100 } } as never);
    }
    expect(await caseCount(s.id, "PROVIDER_AMOUNT_MISMATCH")).toBe(1);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: s.id }, select: { status: true } })).status).toBe("ABERTA"); // fail-closed
    const c = (await cases(s.id))[0];
    expect(c.anchorKind).toBe("ONLINE_PAYMENT"); expect(c.anchorOnlinePaymentId).toBe(op.id);
  });
});

describe("PAY-10 §26 — webhook RECEIVED em venda CANCELADA cria CANCELLED/ONLINE_PAYMENT idempotente", () => {
  it("venda cancelada, recibo tardio ×10 → 1 case ONLINE_PAYMENT; venda continua CANCELADA", async () => {
    const s = await mkSale({ revenue: 40 });
    const op = await mkOnlinePayment(s.id, "PENDING", 40);
    await prisma.$transaction((tx) => cancelSaleCore(tx, s.id, userId, "teste")); // cancela (sem recibo local → 0 case ainda)
    const aid = (await prisma.onlinePayment.findUniqueOrThrow({ where: { id: op.id }, select: { asaasPaymentId: true } })).asaasPaymentId;
    for (let i = 0; i < 10; i++) await handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: aid, status: "RECEIVED", value: 40 } } as never);
    expect(await caseCount(s.id, "CANCELLED_SALE_WITH_RECEIPT")).toBe(1);
    expect((await cases(s.id))[0].anchorKind).toBe("ONLINE_PAYMENT");
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: s.id }, select: { status: true } })).status).toBe("CANCELADA");
  });
});

describe("DATA-030 §28 (doc 184) — MANUAL_RECEIPT_UNVERIFIED na FRONTEIRA DE COMPROMISSO (conclusão)", () => {
  it("PIX manual em venda ABERTA → NENHUM case (rascunho); só ao CONCLUIR → MANUAL_RECEIPT_UNVERIFIED", async () => {
    const s = await mkSale({ revenue: 30 });
    const sp = await addSalePayment(s.id, { method: "PIX", amount: 30 } as never) as { id: string };
    // ABERTA = rascunho corrigível → nenhum fato durável ainda
    expect(await caseCount(s.id, "MANUAL_RECEIPT_UNVERIFIED")).toBe(0);
    await prisma.$transaction((tx) => concludeSaleCore(tx, s.id, { byUserId: userId }));
    // fronteira de compromisso: recibo aceito como liquidação → case durável ancorado no SalePayment
    expect(await caseCount(s.id, "MANUAL_RECEIPT_UNVERIFIED")).toBe(1);
    expect((await cases(s.id))[0].anchorSalePaymentId).toBe(sp.id);
  });
  it("#37-like: PIX manual COM OnlinePayment RECEIVED, concluída → NÃO cria MANUAL (ambiguidade)", async () => {
    const s = await mkSale({ revenue: 98.50 });
    await mkOnlinePayment(s.id, "RECEIVED", 98.50);
    await addSalePayment(s.id, { method: "PIX", amount: 98.50 } as never);
    await prisma.$transaction((tx) => concludeSaleCore(tx, s.id, { byUserId: userId }));
    expect(await caseCount(s.id, "MANUAL_RECEIPT_UNVERIFIED")).toBe(0);
  });
  it("cartão manual, concluída → NÃO cria MANUAL (só PIX é não-verificável)", async () => {
    const s = await mkSale({ revenue: 20 });
    await addSalePayment(s.id, { method: "CARTAO_CREDITO", amount: 20 } as never);
    await prisma.$transaction((tx) => concludeSaleCore(tx, s.id, { byUserId: userId }));
    expect(await caseCount(s.id, "MANUAL_RECEIPT_UNVERIFIED")).toBe(0);
  });
  it("idempotente: concluir → reabrir → reconcluir NÃO duplica o MANUAL (1 case)", async () => {
    const s = await mkSale({ revenue: 25 });
    await addSalePayment(s.id, { method: "PIX", amount: 25 } as never);
    await prisma.$transaction((tx) => concludeSaleCore(tx, s.id, { byUserId: userId }));
    await reopenSale(s.id);
    await prisma.$transaction((tx) => concludeSaleCore(tx, s.id, { byUserId: userId }));
    expect(await caseCount(s.id, "MANUAL_RECEIPT_UNVERIFIED")).toBe(1);
  });
});

describe("DATA-016/DATA-030 (doc 184) — IMUTABILIDADE: removeSalePayment não apaga case durável", () => {
  it("remover pagamento rascunho (ABERTA, sem case) → some sem erro, 0 cases", async () => {
    const s = await mkSale({ revenue: 30 });
    const sp = await addSalePayment(s.id, { method: "PIX", amount: 30 } as never) as { id: string };
    expect(await caseCount(s.id)).toBe(0);
    await removeSalePayment(sp.id); // correção normal de rascunho — nada a apagar
    expect(await prisma.salePayment.count({ where: { id: sp.id } })).toBe(0);
    expect(await caseCount(s.id)).toBe(0);
  });
  it("case durável ancorado → reabrir → remover FALHA com erro de negócio; case preservado", async () => {
    const s = await mkSale({ revenue: 40 });
    const sp = await addSalePayment(s.id, { method: "PIX", amount: 40 } as never) as { id: string };
    await prisma.$transaction((tx) => concludeSaleCore(tx, s.id, { byUserId: userId })); // cria MANUAL ancorado
    expect(await caseCount(s.id, "MANUAL_RECEIPT_UNVERIFIED")).toBe(1);
    await reopenSale(s.id); // volta a ABERTA (ensureEditable passaria)
    await expect(removeSalePayment(sp.id)).rejects.toThrow(/conciliação/i);
    // audit imutável: o SalePayment e o case continuam lá (nada destruído)
    expect(await prisma.salePayment.count({ where: { id: sp.id } })).toBe(1);
    expect(await caseCount(s.id, "MANUAL_RECEIPT_UNVERIFIED")).toBe(1);
  });
  it("FK RESTRICT no nível do banco: delete cru de SalePayment com case ancorado é rejeitado", async () => {
    const s = await mkSale({ revenue: 40 });
    const sp = await addSalePayment(s.id, { method: "PIX", amount: 40 } as never) as { id: string };
    await prisma.$transaction((tx) => concludeSaleCore(tx, s.id, { byUserId: userId }));
    expect(await caseCount(s.id, "MANUAL_RECEIPT_UNVERIFIED")).toBe(1);
    // RESTRICT: o banco proíbe apagar a origem enquanto o case existe (DATA-016)
    await expect(prisma.salePayment.delete({ where: { id: sp.id } })).rejects.toThrow();
    expect(await prisma.salePayment.count({ where: { id: sp.id } })).toBe(1);
  });
});

describe("§9/§24 — idempotência de ocorrência + multi-condição + concorrência", () => {
  it("mesmo salePayment ensured ×10 → 1 case", async () => {
    const s = await mkSale({ revenue: 30 });
    const sp = await addSalePayment(s.id, { method: "PIX", amount: 30 } as never) as { id: string };
    for (let i = 0; i < 10; i++) await ensureManualUnverifiedCase(prisma, { saleId: s.id, salePaymentId: sp.id, observed: 30, occurredAt: new Date() });
    expect(await caseCount(s.id, "MANUAL_RECEIPT_UNVERIFIED")).toBe(1);
  });
  it("multi-condição: MANUAL (conclusão) + OVERPAYMENT (backfill-only) no mesmo SalePayment → 2 cases distintos (v1, sem reasons[])", async () => {
    const s = await mkSale({ revenue: 100 });
    const sp = await addSalePayment(s.id, { method: "PIX", amount: 100 } as never) as { id: string };
    await prisma.$transaction((tx) => concludeSaleCore(tx, s.id, { byUserId: userId })); // MANUAL na fronteira de compromisso
    // OVERPAYMENT é inalcançável ao vivo (cap DATA-034 + assert de conclusão) → só via backfill; simulamos a detecção direta
    await ensureOverpaymentCase(prisma, { saleId: s.id, triggerSalePaymentId: sp.id, observedAggregate: "100.01", settlementTarget: "100.00", occurredAt: new Date(), origin: "BACKFILL" });
    expect(await caseCount(s.id, "MANUAL_RECEIPT_UNVERIFIED")).toBe(1);
    expect(await caseCount(s.id, "OVERPAYMENT")).toBe(1);
    expect(await caseCount(s.id)).toBe(2);
  });
  it("concorrência: ensure ×20 concorrente da mesma ocorrência → 1 case, sem P2002 vazado", async () => {
    const s = await mkSale({ revenue: 70 });
    const op = await mkOnlinePayment(s.id, "PENDING", 100);
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => ensureProviderMismatchCase(prisma, { saleId: s.id, onlinePaymentId: op.id, observed: 100, expected: 70, occurredAt: new Date() })),
    );
    expect(results.every((r) => r.status === "fulfilled")).toBe(true); // sem P2002 vazado
    expect(await caseCount(s.id, "PROVIDER_AMOUNT_MISMATCH")).toBe(1);
  });
  it("new money: mesma Sale, snapshot local + provedor = 2 cases (âncoras distintas)", async () => {
    const s = await mkSale({ revenue: 50 });
    await addSalePayment(s.id, { method: "CARTAO_CREDITO", amount: 50 } as never);
    const op = await mkOnlinePayment(s.id, "RECEIVED", 50);
    await prisma.$transaction((tx) => cancelSaleCore(tx, s.id, userId, "teste")); // gera CANCELLATION_SNAPSHOT + ONLINE_PAYMENT
    expect(await caseCount(s.id, "CANCELLED_SALE_WITH_RECEIPT")).toBe(2); // 2 ocorrências, 1 tipo, âncoras diferentes
    const ks = (await cases(s.id)).map((c) => c.anchorKind).sort();
    expect(ks).toEqual(["CANCELLATION_SNAPSHOT", "ONLINE_PAYMENT"]);
    void op;
  });
});
