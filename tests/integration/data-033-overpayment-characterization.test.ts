import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
// DATA-033 — CARACTERIZAÇÃO (sem fix) da semântica de sobrepagamento. Prisma REAL (staging); só efeitos externos mockados.
// Convenção: `it(...)` = comportamento ATUAL (verde = documenta o que o runtime faz hoje);
//            `it.fails(...)` = INVARIANT CANDIDATO ainda não implementado (RED registrado: passa enquanto o runtime viola;
//            quando o fix entrar, o teste passa a falhar e deve ser promovido a `it`).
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
  // totais canônicos via a MESMA função que o runtime usa (recomputeSaleTotals é interna: disparamos por um pagamento zero? não existe).
  // Simulamos o estado pós-recompute gravando totalRevenue = Σ itens (é exatamente o que recomputeSaleTotals faz).
  const sum = items.reduce((a, i) => a + Number(i.quantity ?? 1) * Number(i.unitPrice), 0).toFixed(2);
  await prisma.sale.update({ where: { id: s.id }, data: { totalRevenue: sum } });
  return s;
}
const totals = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id }, select: { status: true, totalRevenue: true, totalPaid: true, totalDiscount: true, totalFees: true, totalNet: true } });
const payments = (id: string) => prisma.salePayment.findMany({ where: { saleId: id }, orderBy: { createdAt: "asc" }, select: { amount: true, receivedAmount: true, method: true } });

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
  await prisma.onlinePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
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
  it("pagamento ABAIXO do restante → totalDiscount derivado = diferença (não é desconto explícito); conclusão negada sem desconto explícito; aceita com desconto explícito = diferença", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 45 } as never);
    let t = await totals(s.id);
    expect(D(t.totalPaid)).toBe("45"); expect(D(t.totalDiscount)).toBe("5");
    await expect(completeSaleManually(s.id, userId)).rejects.toThrow(/faltam R\$ 5,00/);
    await completeSaleManually(s.id, userId, { explicitDiscount: 5 });
    t = await totals(s.id);
    expect(t.status).toBe("CONCLUIDA"); expect(D(t.totalDiscount)).toBe("5"); // o desconto explícito NÃO é persistido em separado; só o derivado
  });
});

describe("DATA-033 §7/§8 — addSalePayment hoje: sem validação de restante, sem claim; gate de conclusão aceita sobrepagamento", () => {
  it("ATUAL: pagamento ACIMA do restante é aceito (47.95 → paga 48.00): totalPaid > totalRevenue, totalDiscount 0, conclusão passa (é o perfil dos 4 casos de prod)", async () => {
    const s = await mkSale([{ unitPrice: "47.95" }]);
    await addSalePayment(s.id, { method: "CARTAO_CREDITO", amount: 48, feePercent: 0 } as never);
    const t = await totals(s.id);
    expect(D(t.totalPaid)).toBe("48"); expect(D(t.totalRevenue)).toBe("47.95"); expect(D(t.totalDiscount)).toBe("0");
    await completeSaleManually(s.id, userId);
    expect((await totals(s.id)).status).toBe("CONCLUIDA");
  });
  it.fails("INVARIANT CANDIDATO S1 (manual): pagamento acima do restante deve ser NEGADO", async () => {
    const s = await mkSale([{ unitPrice: "47.95" }]);
    await expect(addSalePayment(s.id, { method: "PIX", amount: 48 } as never)).rejects.toThrow();
  });
  it("ATUAL: segundo pagamento excedendo o total acumulado é aceito (50 = 30 + 30 → totalPaid 60)", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 30 } as never);
    await addSalePayment(s.id, { method: "PIX", amount: 30 } as never);
    const t = await totals(s.id);
    expect(D(t.totalPaid)).toBe("60"); expect((await payments(s.id)).length).toBe(2);
  });
  it.fails("INVARIANT CANDIDATO S1 (cumulativo): segundo pagamento que ultrapassa o restante deve ser NEGADO", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 30 } as never);
    await expect(addSalePayment(s.id, { method: "PIX", amount: 30 } as never)).rejects.toThrow();
  });
  it("ATUAL: pagamento em venda JÁ QUITADA é aceito (quitada 50 → +50 → totalPaid 100)", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    await addSalePayment(s.id, { method: "PIX", amount: 50 } as never);
    await addSalePayment(s.id, { method: "PIX", amount: 50 } as never);
    expect(D((await totals(s.id)).totalPaid)).toBe("100");
  });
  it("ATUAL: CONCORRÊNCIA — restante 50, A=50 ∥ B=50 (Promise.all) → AMBOS persistidos, totalPaid 100 (sem claim atômico; subfinding de atomicidade)", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    const r = await Promise.allSettled([
      addSalePayment(s.id, { method: "PIX", amount: 50 } as never),
      addSalePayment(s.id, { method: "DINHEIRO", amount: 50 } as never),
    ]);
    expect(r.filter((x) => x.status === "fulfilled").length).toBe(2);
    expect((await payments(s.id)).length).toBe(2);
    expect(D((await totals(s.id)).totalPaid)).toBe("100");
  });
  it.fails("INVARIANT CANDIDATO (atomicidade): de dois pagamentos concorrentes que cobrem o mesmo restante, só um deve persistir", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    const r = await Promise.allSettled([
      addSalePayment(s.id, { method: "PIX", amount: 50 } as never),
      addSalePayment(s.id, { method: "DINHEIRO", amount: 50 } as never),
    ]);
    expect(r.filter((x) => x.status === "fulfilled").length).toBe(1);
    expect(D((await totals(s.id)).totalPaid)).toBe("50");
  });
  it("ATUAL: removeSalePayment recalcula (60 → remove 30 → 30) — única forma de corrigir excesso hoje, só com venda ABERTA", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 30 } as never);
    const p2 = await addSalePayment(s.id, { method: "PIX", amount: 30 } as never);
    await removeSalePayment(p2.id);
    expect(D((await totals(s.id)).totalPaid)).toBe("30");
    await completeSaleManually(s.id, userId, { explicitDiscount: 20 });
    await expect(removeSalePayment((await payments(s.id)) && (await prisma.salePayment.findFirstOrThrow({ where: { saleId: s.id } })).id)).rejects.toThrow(/não pode ser editada/);
  });
});

describe("DATA-033 §9 — PDV / troco (S2 já é a semântica do PDV): SalePayment.amount = restante, receivedAmount = entregue, troco derivado", () => {
  it("dinheiro: custa 33, cliente entrega 50 → amount 33, receivedAmount 50, totalPaid 33 (não 50), troco = 17 derivado; caixa (computeCashSales) soma amount, não o entregue", async () => {
    const s = await mkSale([{ unitPrice: "33.00" }], { openedInPdv: true });
    const from = new Date(Date.now() - 1000);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 33, receivedAmount: 50 } as never);
    const [p] = await payments(s.id);
    expect(D(p.amount)).toBe("33"); expect(D(p.receivedAmount)).toBe("50");
    expect(D((await totals(s.id)).totalPaid)).toBe("33");
    await completeSaleManually(s.id, userId);
    const cash = await computeCashSales(prisma, from, null);
    expect(cash.gte(33)).toBe(true); // inclui esta venda com 33 (não 50); outras vendas da suíte/DB podem somar
  });
  it("ATUAL: o servidor NÃO impede receivedAmount < amount nem amount > restante vindos de um cliente que não seja o PdvClient (a proteção do troco é só client-side)", async () => {
    const s = await mkSale([{ unitPrice: "33.00" }], { openedInPdv: true });
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 50, receivedAmount: 20 } as never);
    const [p] = await payments(s.id);
    expect(D(p.amount)).toBe("50"); expect(D(p.receivedAmount)).toBe("20");
    expect(D((await totals(s.id)).totalPaid)).toBe("50"); // > 33
  });
});

describe("DATA-033 §13 — desconto/edição de itens DEPOIS do pagamento (venda ABERTA): totalRevenue cai, pagamento fica → sobrepagamento retroativo", () => {
  it("ATUAL: pago 50 → item reprecificado para 40 → totalPaid 50 > totalRevenue 40 (aceito; conclusão passa)", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    await addSalePayment(s.id, { method: "PIX", amount: 50 } as never);
    const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: s.id } });
    await updateSaleItem(item.id, { quantity: 1, unitPrice: 40 } as never);
    const t = await totals(s.id);
    expect(D(t.totalRevenue)).toBe("40"); expect(D(t.totalPaid)).toBe("50");
    await completeSaleManually(s.id, userId);
    expect((await totals(s.id)).status).toBe("CONCLUIDA");
  });
  it("ATUAL: pago 60 (2 itens) → item removido → totalRevenue 50, totalPaid 60", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }, { unitPrice: "10.00" }]);
    await addSalePayment(s.id, { method: "PIX", amount: 60 } as never);
    const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: s.id, unitPrice: "10.00" } });
    await removeSaleItem(item.id);
    const t = await totals(s.id);
    expect(D(t.totalRevenue)).toBe("50"); expect(D(t.totalPaid)).toBe("60");
  });
  it.fails("INVARIANT CANDIDATO (retroativo): reduzir totalRevenue abaixo do já pago deve ser NEGADO ou exigir ajuste do pagamento", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    await addSalePayment(s.id, { method: "PIX", amount: 50 } as never);
    const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: s.id } });
    await expect(updateSaleItem(item.id, { quantity: 1, unitPrice: 40 } as never)).rejects.toThrow();
  });
});

describe("DATA-033 §11 — provider (webhook Asaas): fato financeiro externo × alocação na Sale", () => {
  it("ATUAL: webhook RECEIVED com value MAIOR que o esperado (9.90 esperado, 12.00 no evento) → OnlinePayment.value permanece 9.90, lastEventRaw guarda 12.00, NENHUM SalePayment é criado, totalPaid fica 0, Sale CONCLUIDA com totalDiscount derivado = 9.90 (fato externo preservado, alocação inexistente)", async () => {
    const s = await mkSale([{ unitPrice: "9.90" }], { source: "SITE", customerId });
    const asaasPaymentId = `${PFX}pay-${s.id}`;
    await prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasPaymentId, asaasCustomerId: `${PFX}acust`, billingType: "PIX", value: "9.90", status: "PENDING", dueDate: new Date(Date.now() + 86400e3) } });
    const r = await handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasPaymentId, status: "RECEIVED", value: 12 } });
    expect(r.processed).toBe(true);
    const op = await prisma.onlinePayment.findUniqueOrThrow({ where: { asaasPaymentId } });
    expect(op.status).toBe("RECEIVED"); expect(D(op.value)).toBe("9.9");
    expect((op.lastEventRaw as { payment?: { value?: number } })?.payment?.value).toBe(12);
    expect((await payments(s.id)).length).toBe(0);
    const t = await totals(s.id);
    expect(t.status).toBe("CONCLUIDA"); expect(D(t.totalPaid)).toBe("0"); expect(D(t.totalDiscount)).toBe("9.9");
  });
  it("ATUAL: webhook duplicado (mesmo id, 2ª vez) → claim DATA-006 nega a re-transição; nada é somado (não há duplo crédito por replay)", async () => {
    const s = await mkSale([{ unitPrice: "9.90" }], { source: "SITE", customerId });
    const asaasPaymentId = `${PFX}pay-${s.id}`;
    await prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasPaymentId, asaasCustomerId: `${PFX}acust`, billingType: "PIX", value: "9.90", status: "PENDING", dueDate: new Date(Date.now() + 86400e3) } });
    await handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasPaymentId, status: "RECEIVED", value: 9.9 } });
    const r2 = await handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasPaymentId, status: "RECEIVED", value: 9.9 } });
    expect(r2.processed).toBe(true);
    expect((await payments(s.id)).length).toBe(0); expect(D((await totals(s.id)).totalPaid)).toBe("0");
  });
  it("ATUAL: webhook + pagamento manual (operador registra PIX em /vendas após o webhook) → venda CONCLUIDA não é editável → pagamento manual NEGADO (não há dupla contagem por esse caminho)", async () => {
    const s = await mkSale([{ unitPrice: "9.90" }], { source: "SITE", customerId });
    const asaasPaymentId = `${PFX}pay-${s.id}`;
    await prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasPaymentId, asaasCustomerId: `${PFX}acust`, billingType: "PIX", value: "9.90", status: "PENDING", dueDate: new Date(Date.now() + 86400e3) } });
    await handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasPaymentId, status: "RECEIVED", value: 9.9 } });
    await expect(addSalePayment(s.id, { method: "PIX", amount: 9.9 } as never)).rejects.toThrow(/não pode ser editada/);
  });
  it("ATUAL: pagamento manual ANTES do webhook (venda ABERTA) é aceito e depois o webhook conclui → totalPaid 9.90 + fato online RECEIVED (mesmo dinheiro contado duas vezes se ambos forem reais)", async () => {
    const s = await mkSale([{ unitPrice: "9.90" }], { source: "SITE", customerId });
    const asaasPaymentId = `${PFX}pay-${s.id}`;
    await prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasPaymentId, asaasCustomerId: `${PFX}acust`, billingType: "PIX", value: "9.90", status: "PENDING", dueDate: new Date(Date.now() + 86400e3) } });
    await addSalePayment(s.id, { method: "PIX", amount: 9.9 } as never);
    await handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasPaymentId, status: "RECEIVED", value: 9.9 } });
    const t = await totals(s.id);
    expect(t.status).toBe("CONCLUIDA"); expect(D(t.totalPaid)).toBe("9.9");
    expect((await prisma.onlinePayment.findUniqueOrThrow({ where: { asaasPaymentId } })).status).toBe("RECEIVED");
  });
});

describe("DATA-033 §15 — precisão", () => {
  it("Decimal(14,2) no ledger: 0.005 não sobrevive (arredonda no toFixed(2)); comparações do servidor são Decimal exatas", async () => {
    const s = await mkSale([{ unitPrice: "10.00" }]);
    await addSalePayment(s.id, { method: "PIX", amount: 10.004 } as never);
    expect(D((await payments(s.id))[0].amount)).toBe("10");
    expect(D((await totals(s.id)).totalPaid)).toBe("10");
    const s2 = await mkSale([{ unitPrice: "10.00" }]);
    await addSalePayment(s2.id, { method: "PIX", amount: 10.005 } as never);
    expect(["10", "10.01"]).toContain(D((await payments(s2.id))[0].amount)); // toFixed(2) de 10.005 em JS depende do binário; documentado
  });
});
