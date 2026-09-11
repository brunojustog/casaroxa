import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
// DATA-033 — caracterização (doc 143) → GREEN sob o fix (doc 145). Prisma REAL (staging); só efeitos externos mockados.
// HISTÓRICO (evidência RED preservada em texto): em ee312f1 o runtime ACEITAVA pagamento acima do restante (48 sobre 47.95),
// acumulado 30+30 sobre 50, pagamento em venda quitada, dois pagamentos concorrentes (totalPaid 100 sobre 50), redução de
// item após pagamento e receivedAmount < amount; os 4 `it.fails` (S1, S1 cumulativo, atomicidade, retroativo) passaram a `it`.
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
});
vi.mock("@/server/services/asaas.service", () => ({
  mapAsaasStatus: (s: string) => s.toUpperCase(),
  isAsaasConfigured: () => true,
  createAsaasCustomer: vi.fn(), createAsaasPayment: vi.fn(), getAsaasPixQrCode: vi.fn(),
  payAsaasPaymentWithCreditCard: vi.fn(), updateAsaasCustomer: vi.fn(), updateAsaasPaymentBillingType: vi.fn(),
}));
vi.mock("@/server/services/raffle.service", () => ({ confirmRaffleEntriesFromPayment: vi.fn(), releasePendingRaffleEntries: vi.fn() }));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn().mockResolvedValue({ ok: true }) }));
vi.mock("@/server/services/push.service", () => ({ sendPushToAllUsers: vi.fn().mockResolvedValue(undefined), isPushConfigured: () => true }));

import { prisma } from "@/lib/prisma";
import { addSalePayment, removeSalePayment, updateSaleItem, removeSaleItem, completeSaleManually } from "@/server/services/sales.service";
import { handlePaymentWebhook } from "@/server/services/payment.service";
import { computeCashSales } from "@/server/services/cash.service";

const PFX = "d033-";
let productId = "", userId = "", customerId = "";
let n = 0;

const D = (v: unknown) => String(v);
async function mkSale(items: Array<{ unitPrice: string; quantity?: string }>, extra: Record<string, unknown> = {}) {
  const s = await prisma.sale.create({
    data: {
      source: "LOJA", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s${n++}`, createdById: userId,
      items: { create: items.map((i) => ({ productId, quantity: i.quantity ?? "1.0000", unitPrice: i.unitPrice, unitCost: "1.0000", totalPrice: (Number(i.quantity ?? 1) * Number(i.unitPrice)).toFixed(2), totalCost: "1.0000" })) },
      ...extra,
    },
    select: { id: true, number: true },
  });
  const sum = items.reduce((a, i) => a + Number(i.quantity ?? 1) * Number(i.unitPrice), 0).toFixed(2);
  await prisma.sale.update({ where: { id: s.id }, data: { totalRevenue: sum } });
  return s;
}
const totals = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id }, select: { status: true, totalRevenue: true, totalPaid: true, totalDiscount: true, totalFees: true, totalNet: true } });
const payments = (id: string) => prisma.salePayment.findMany({ where: { saleId: id }, orderBy: { createdAt: "asc" }, select: { id: true, amount: true, receivedAmount: true, method: true } });

beforeAll(async () => {
  userId = (await prisma.user.upsert({ where: { email: `${PFX}u@t.local` }, update: { active: true }, create: { email: `${PFX}u@t.local`, name: `${PFX}u`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "10.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: "5514900000333", loyaltyPoints: 0 }, select: { id: true } })).id;
});
afterAll(async () => {
  const ids = (await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((s) => s.id);
  await prisma.outboundNotification.deleteMany({ where: { aggregateId: { in: ids } } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { OR: [{ saleId: { in: ids } }, { customerId }] } }).catch(() => {});
  await prisma.stockMovement.deleteMany({ where: { referenceType: "SALE", referenceId: { in: ids } } }).catch(() => {});
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  // R1 (schema62): SalePayment provider referencia OnlinePayment (FK RESTRICT) → apagar SalePayment ANTES.
  await prisma.salePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.onlinePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

describe("DATA-033 §2 — totais canônicos (recomputeSaleTotals): totalRevenue = Σ itens (bruto); totalPaid = Σ SalePayment.amount; totalDiscount = max(0, revenue − paid) DERIVADO", () => {
  it("pagamento EXATAMENTE o restante → totalPaid = totalRevenue, totalDiscount 0, gate de conclusão passa", async () => {
    const s = await mkSale([{ unitPrice: "47.95" }]);
    await addSalePayment(s.id, { method: "PIX", amount: 47.95 } as never);
    const t = await totals(s.id);
    expect(D(t.totalPaid)).toBe("47.95"); expect(D(t.totalRevenue)).toBe("47.95"); expect(D(t.totalDiscount)).toBe("0");
    await completeSaleManually(s.id, userId);
    expect((await totals(s.id)).status).toBe("CONCLUIDA");
  });
  it("pagamento ABAIXO do restante → totalDiscount derivado = diferença; conclusão negada sem desconto explícito; aceita com desconto explícito = diferença (não persistido em separado)", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 45 } as never);
    let t = await totals(s.id);
    expect(D(t.totalPaid)).toBe("45"); expect(D(t.totalDiscount)).toBe("5");
    await expect(completeSaleManually(s.id, userId)).rejects.toThrow(/faltam R\$ 5,00/);
    await completeSaleManually(s.id, userId, { explicitDiscount: 5 });
    t = await totals(s.id);
    expect(t.status).toBe("CONCLUIDA"); expect(D(t.totalDiscount)).toBe("5");
  });
});

describe("DATA-033 §7/§8 — addSalePayment sob o fix: cap cumulativo Decimal + lock (era: aceitava tudo)", () => {
  it("S1: pagamento ACIMA do restante é NEGADO com erro humano (47.95 → 48.00; antes aceito = perfil dos 4 casos de prod); 0 linhas criadas", async () => {
    const s = await mkSale([{ unitPrice: "47.95" }]);
    await expect(addSalePayment(s.id, { method: "CARTAO_CREDITO", amount: 48, feePercent: 0 } as never)).rejects.toThrow(/maior que o saldo restante de R\$ 47,95/);
    expect((await payments(s.id)).length).toBe(0);
    expect(D((await totals(s.id)).totalPaid)).toBe("0");
  });
  it("S1 cumulativo: 30 ok, +30 sobre restante 20 NEGADO (antes: totalPaid 60)", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 30 } as never);
    await expect(addSalePayment(s.id, { method: "PIX", amount: 30 } as never)).rejects.toThrow(/saldo restante de R\$ 20,00/);
    expect(D((await totals(s.id)).totalPaid)).toBe("30"); expect((await payments(s.id)).length).toBe(1);
  });
  it("venda JÁ QUITADA não aceita pagamento adicional (antes: 100 sobre 50)", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    await addSalePayment(s.id, { method: "PIX", amount: 50 } as never);
    await expect(addSalePayment(s.id, { method: "PIX", amount: 50 } as never)).rejects.toThrow(/já está quitada/);
    expect(D((await totals(s.id)).totalPaid)).toBe("50");
  });
  it("DATA-033a: CONCORRÊNCIA — restante 50, A=50 ∥ B=50 → exatamente 1 persiste, 1 nega, totalPaid 50 (antes: ambos, 100)", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    const r = await Promise.allSettled([
      addSalePayment(s.id, { method: "PIX", amount: 50 } as never),
      addSalePayment(s.id, { method: "DINHEIRO", amount: 50 } as never),
    ]);
    expect(r.filter((x) => x.status === "fulfilled").length).toBe(1);
    expect(r.filter((x) => x.status === "rejected").length).toBe(1);
    expect((await payments(s.id)).length).toBe(1);
    expect(D((await totals(s.id)).totalPaid)).toBe("50");
  });
  it("removeSalePayment continua recalculando (30 → remove → 0) e só com venda ABERTA (CONCLUIDA nega)", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    const p1 = await addSalePayment(s.id, { method: "DINHEIRO", amount: 30 } as never);
    await removeSalePayment(p1.id);
    expect(D((await totals(s.id)).totalPaid)).toBe("0");
    const p2 = await addSalePayment(s.id, { method: "PIX", amount: 30 } as never);
    await completeSaleManually(s.id, userId, { explicitDiscount: 20 });
    await expect(removeSalePayment(p2.id)).rejects.toThrow(/não pode ser editada/);
  });
});

describe("DATA-033 §9 — PDV / troco (S2) agora também no servidor", () => {
  it("dinheiro: custa 33, cliente entrega 50 → amount 33, receivedAmount 50, totalPaid 33 (não 50), troco 17 derivado; caixa soma amount", async () => {
    const s = await mkSale([{ unitPrice: "33.00" }], { openedInPdv: true });
    const from = new Date(Date.now() - 1000);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 33, receivedAmount: 50 } as never);
    const [p] = await payments(s.id);
    expect(D(p.amount)).toBe("33"); expect(D(p.receivedAmount)).toBe("50");
    expect(D((await totals(s.id)).totalPaid)).toBe("33");
    await completeSaleManually(s.id, userId);
    expect((await computeCashSales(prisma, from, null)).gte(33)).toBe(true);
  });
  it("servidor nega amount > restante e receivedAmount < amount vindos de qualquer cliente (antes: só o PdvClient protegia)", async () => {
    const s = await mkSale([{ unitPrice: "33.00" }], { openedInPdv: true });
    await expect(addSalePayment(s.id, { method: "DINHEIRO", amount: 50, receivedAmount: 20 } as never)).rejects.toThrow(/maior que o saldo restante/);
    await expect(addSalePayment(s.id, { method: "DINHEIRO", amount: 33, receivedAmount: 20 } as never)).rejects.toThrow(/Valor recebido .* menor que o valor do pagamento/);
    expect((await payments(s.id)).length).toBe(0);
  });
});

describe("DATA-033 §13 — redução do valor DEPOIS do pagamento (venda ABERTA): guarda retroativa", () => {
  it("pago 50 → reprecificar item para 40 é NEGADO (antes: totalPaid 50 > totalRevenue 40 e conclusão passava)", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    await addSalePayment(s.id, { method: "PIX", amount: 50 } as never);
    const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: s.id } });
    await expect(updateSaleItem(item.id, { quantity: 1, unitPrice: 40 } as never)).rejects.toThrow(/reduziria o valor da venda para R\$ 40,00, menos do que o total já pago \(R\$ 50,00\)/);
    const t = await totals(s.id);
    expect(D(t.totalRevenue)).toBe("50"); expect(D(t.totalPaid)).toBe("50");
  });
  it("pago 60 (2 itens) → remover item de 10 é NEGADO (antes: totalRevenue 50, totalPaid 60); remover após remover o pagamento passa", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }, { unitPrice: "10.00" }]);
    const p = await addSalePayment(s.id, { method: "PIX", amount: 60 } as never);
    const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: s.id, unitPrice: "10.00" } });
    await expect(removeSaleItem(item.id)).rejects.toThrow(/menos do que o total já pago/);
    await removeSalePayment(p.id);
    await removeSaleItem(item.id);
    expect(D((await totals(s.id)).totalRevenue)).toBe("50");
  });
});

describe("DATA-033 §11 — provider (webhook Asaas): fronteira INALTERADA neste slice (PAY-10; sem S4)", () => {
  it("webhook RECEIVED com value MAIOR que o esperado → value local mantido, lastEventRaw guarda o evento, 0 SalePayment, totalPaid 0; PAY-13 (doc 149): Sale NÃO conclui (PROVIDER_AMOUNT_MISMATCH → exceção administrativa) — era CONCLUIDA silenciosa no doc 143", async () => {
    const s = await mkSale([{ unitPrice: "9.90" }], { source: "SITE", customerId });
    const asaasPaymentId = `${PFX}pay-${s.id}`;
    await prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasPaymentId, asaasCustomerId: `${PFX}acust`, billingType: "PIX", value: "9.90", status: "PENDING", dueDate: new Date(Date.now() + 86400e3) } });
    const r = await handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasPaymentId, status: "RECEIVED", value: 12 } });
    expect(r).toEqual({ processed: true, amountMismatch: "PROVIDER_AMOUNT_MISMATCH" });
    const op = await prisma.onlinePayment.findUniqueOrThrow({ where: { asaasPaymentId } });
    expect(op.status).toBe("RECEIVED"); expect(D(op.value)).toBe("9.9");
    expect((op.lastEventRaw as { payment?: { value?: number } })?.payment?.value).toBe(12);
    expect((await payments(s.id)).length).toBe(0);
    const t = await totals(s.id);
    expect(t.status).toBe("ABERTA"); expect(D(t.totalPaid)).toBe("0");
  });
  it("webhook duplicado → claim DATA-006 nega; nada somado", async () => {
    const s = await mkSale([{ unitPrice: "9.90" }], { source: "SITE", customerId });
    const asaasPaymentId = `${PFX}pay-${s.id}`;
    await prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasPaymentId, asaasCustomerId: `${PFX}acust`, billingType: "PIX", value: "9.90", status: "PENDING", dueDate: new Date(Date.now() + 86400e3) } });
    await handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasPaymentId, status: "RECEIVED", value: 9.9 } });
    const r2 = await handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasPaymentId, status: "RECEIVED", value: 9.9 } });
    expect(r2.processed).toBe(true);
    // R1 (schema62): sucesso online cria 1 SalePayment PROVIDER; o 2º webhook (DATA-006) NÃO soma (idempotente).
    expect((await payments(s.id)).length).toBe(1); expect(D((await totals(s.id)).totalPaid)).toBe("9.9");
  });
  it("manual 9.90 antes do webhook (quita o remanescente) → recibo do provedor NÃO é aceito como settlement normal: 0 provider SP, totalPaid fica 9.90, 1 PROVIDER_AMOUNT_MISMATCH (expected = remaining 0), Sale ABERTA (PAY-13-REMAINING, doc 193)", async () => {
    const s = await mkSale([{ unitPrice: "9.90" }], { source: "SITE", customerId });
    const asaasPaymentId = `${PFX}pay-${s.id}`;
    await prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasCustomerId: `${PFX}acust`, asaasPaymentId, billingType: "PIX", value: "9.90", status: "PENDING", dueDate: new Date(Date.now() + 86400e3) } });
    await addSalePayment(s.id, { method: "PIX", amount: 9.9 } as never);
    await handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasPaymentId, status: "RECEIVED", value: 9.9 } });
    const t = await totals(s.id);
    // PAY-13-REMAINING (doc 193): o manual 9.90 já zerou o remanescente. O recibo do provedor de 9.90 seria um DOUBLE
    // contra o valor cheio (bug antigo: readCurrentPayableLocked = basePayable → aceitava, totalPaid virava 19.80).
    // Corrigido: PAY-13 valida contra o remaining (0) → 9.90 > 0 → mismatch → nenhum SalePayment PROVIDER, totalPaid 9.90.
    expect(t.status).toBe("ABERTA"); expect(D(t.totalPaid)).toBe("9.9");
    expect(await prisma.salePayment.count({ where: { saleId: s.id, source: "PROVIDER" } })).toBe(0);
    const mismatch = await prisma.paymentReconciliationCase.findFirst({ where: { subjectSaleId: s.id, type: "PROVIDER_AMOUNT_MISMATCH" }, select: { expectedAmountAtDetection: true } });
    expect(mismatch).not.toBeNull();
    expect(D(mismatch!.expectedAmountAtDetection)).toBe("0"); // §17: expected = preReceiptCurrentPayable (remaining)
    // remaining = 0 → novo pagamento manual estoura o cap.
    await expect(addSalePayment(s.id, { method: "PIX", amount: 1 } as never)).rejects.toThrow(/não pode ser editada|quitada|maior que o saldo/);
  });
});

describe("DATA-033 §15 — precisão", () => {
  it("cap é Decimal exato: 10.004 sobre 10.00 é NEGADO (não há tolerância 0.005 no servidor); 10.00 passa e grava 10.00", async () => {
    const s = await mkSale([{ unitPrice: "10.00" }]);
    await expect(addSalePayment(s.id, { method: "PIX", amount: 10.004 } as never)).rejects.toThrow(/maior que o saldo restante/);
    await addSalePayment(s.id, { method: "PIX", amount: 10 } as never);
    expect(D((await payments(s.id))[0].amount)).toBe("10");
  });
});
