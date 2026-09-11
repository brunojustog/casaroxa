import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
// PAY-13 / R1 FINAL PAYABLE CANONICALIZATION (doc 194) — prova, contra o Postgres real (staging), o contrato exato
// do valor devido nos fluxos online e a semântica DELIBERADA do desconto explícito.
//
// Fórmulas canônicas (domain/payable.ts):
//   basePayable       = totalRevenue − couponDiscount               (computeBasePayable; inputs persistidos)
//   settlementTarget  = basePayable − explicitDiscount              (computeSettlementTarget; explicitDiscount é input
//                                                                    TRANSITÓRIO da conclusão MANUAL, NUNCA persistido)
//   currentPayable    = basePayable − Σ SalePayment.amount          (computeRemaining; = readCurrentPayableLocked)
//
// Os TRÊS fluxos online (initiate → :461, webhook PAY-13 → :1218, PAY-13b1 → :109) leem o valor de
// `readCurrentPayableLocked` — logo provar a saída dele prova o valor usado pelos três. O desconto explícito NÃO
// entra em NENHUM fluxo online (não é persistido nem passado); no contexto online settlementTarget ≡ basePayable.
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
import { addSalePayment, completeSaleManually, readCurrentPayableLocked } from "@/server/services/sales.service";
import { handlePaymentWebhook } from "@/server/services/payment.service";

const PFX = "p13disc-";
let productId = "", customerId = "", ingredientId = "", userId = "";
let n = 0;

async function mkSale(revenue: number, couponDiscount = 0) {
  return prisma.sale.create({
    data: {
      source: "SITE", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s${n++}`, customerId,
      totalRevenue: revenue.toFixed(2), couponDiscount: couponDiscount.toFixed(2),
      items: { create: [{ productId, quantity: "1.0000", unitPrice: revenue.toFixed(2), unitCost: "1.0000", totalPrice: revenue.toFixed(2), totalCost: "1.0000" }] },
    },
    select: { id: true, number: true },
  });
}
async function mkOnlinePayment(saleId: string, value: number, billingType = "PIX"): Promise<{ id: string; asaasPaymentId: string }> {
  const asaasPaymentId = `pay_${PFX}${n++}`;
  const op = await prisma.onlinePayment.create({ data: { saleId, customerId, asaasCustomerId: "cus_t", asaasPaymentId, billingType: billingType as never, value: value.toFixed(2), status: "PENDING", initiationState: "ACTIVE", dueDate: new Date(Date.now() + 86400000) }, select: { id: true } });
  return { id: op.id, asaasPaymentId };
}
async function webhookReceived(asaasPaymentId: string, value: number) {
  return handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasPaymentId, status: "RECEIVED", value } } as never);
}
// Valor devido online canônico = o que os 3 fluxos online usam (readCurrentPayableLocked, sob lock, a partir dos facts).
const onlinePayable = (saleId: string) => prisma.$transaction((tx) => readCurrentPayableLocked(tx, saleId));
const providerSPs = (saleId: string) => prisma.salePayment.count({ where: { saleId, source: "PROVIDER" } });
const saleStatus = async (id: string) => (await prisma.sale.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
const totalPaid = async (id: string) => (await prisma.sale.findUniqueOrThrow({ where: { id }, select: { totalPaid: true } })).totalPaid.toString();

beforeAll(async () => {
  await prisma.settings.upsert({ where: { id: 1 }, update: { asaasEnabled: true }, create: { id: 1, asaasEnabled: true } });
  ingredientId = (await prisma.ingredient.create({ data: { name: `${PFX}i`, category: "OUTRO" as never, unit: "UNIDADE" as never, unitCost: "1.0000" }, select: { id: true } })).id;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "10.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  const rec = await prisma.recipe.create({ data: { productId }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: rec.id, ingredientId, quantity: "1.0000", unit: "UNIDADE" as never, unitCostSnapshot: "1.0000", totalCost: "1.0000" } });
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: "5514900000194", asaasCustomerId: "cus_t" } as never, select: { id: true } })).id;
  userId = (await prisma.user.create({ data: { name: `${PFX}u`, email: `${PFX}u@x.local`, passwordHash: "x", role: "ADMIN" } as never, select: { id: true } })).id;
});
beforeEach(() => { vi.clearAllMocks(); });
afterAll(async () => {
  const ids = (await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((s) => s.id);
  await prisma.paymentReconciliationCase.deleteMany({ where: { subjectSaleId: { in: ids } } }).catch(() => {});
  // R1 (schema62): SalePayment provider referencia OnlinePayment (FK RESTRICT) → apagar SalePayment ANTES.
  await prisma.salePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.onlinePayment.deleteMany({ where: { OR: [{ saleId: { in: ids } }, { customerId }] } }).catch(() => {});
  await prisma.stockMovement.deleteMany({ where: { OR: [{ referenceId: { in: ids } }, { ingredientId }] } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { customerId } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
  await prisma.recipeItem.deleteMany({ where: { ingredientId } }).catch(() => {});
  await prisma.recipe.deleteMany({ where: { productId } }).catch(() => {});
  await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
  await prisma.ingredient.deleteMany({ where: { id: ingredientId } }).catch(() => {});
  await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => {});
  await prisma.$disconnect();
});

describe("doc 194 §4 — desconto explícito NÃO é honrado online (currentPayable = basePayable, correto); é cortesia de conclusão MANUAL", () => {
  it("revenue 100, coupon 0, paid 0 → online currentPayable = 100 (NÃO 90). O '90' do GO exigiria persistir o desconto (schema; fora de escopo).", async () => {
    const s = await mkSale(100);
    expect((await onlinePayable(s.id)).currentPayable.toFixed(2)).toBe("100.00");
  });
  it("webhook PAY-13: provider 100 == currentPayable → aceito (CONCLUIDA, 1 provider SP, totalPaid 100)", async () => {
    const s = await mkSale(100);
    const op = await mkOnlinePayment(s.id, 100);
    await webhookReceived(op.asaasPaymentId, 100);
    expect(await saleStatus(s.id)).toBe("CONCLUIDA");
    expect(await providerSPs(s.id)).toBe(1);
    expect(await totalPaid(s.id)).toBe("100");
  });
  it("webhook: provider 90 (como se o desconto fosse honrado online) ≠ currentPayable 100 → mismatch, 0 provider SP, ABERTA", async () => {
    const s = await mkSale(100);
    const op = await mkOnlinePayment(s.id, 90);
    await webhookReceived(op.asaasPaymentId, 90);
    expect(await saleStatus(s.id)).toBe("ABERTA");
    expect(await providerSPs(s.id)).toBe(0);
  });
  it("conclusão MANUAL com explicitDiscount 10 numa venda NÃO paga → recusada (faltam 90): o desconto só quita se 90 já foi recebido", async () => {
    const s = await mkSale(100);
    await expect(completeSaleManually(s.id, userId, { explicitDiscount: 10 })).rejects.toThrow(/ainda não paga|faltam/i);
    // colhendo 90 primeiro, o desconto de 10 conclui (cortesia): target 90 == pago 90.
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 90 } as never);
    await completeSaleManually(s.id, userId, { explicitDiscount: 10 });
    expect(await saleStatus(s.id)).toBe("CONCLUIDA");
    expect(await totalPaid(s.id)).toBe("90"); // desconto NÃO vira pagamento; totalPaid = Σ recebido
  });
});

describe("doc 194 §5 — cupom (persistido) é honrado online; desconto explícito (não persistido) não", () => {
  it("revenue 100, coupon 20 → basePayable 80; paid 0 → online 80; +manual 30 → online 50", async () => {
    const s = await mkSale(100, 20);
    expect((await onlinePayable(s.id)).currentPayable.toFixed(2)).toBe("80.00");
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 30 } as never);
    expect((await onlinePayable(s.id)).currentPayable.toFixed(2)).toBe("50.00");
  });
});

describe("doc 194 §6 — manual parcial + provedor liquidam o REMANESCENTE real (basePayable − pago), sem termo de desconto explícito", () => {
  it("revenue 100 (sem cupom), manual 40 → remaining 60; provider 60 → aceito, totalPaid 100, CONCLUIDA", async () => {
    const s = await mkSale(100);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 40 } as never);
    expect((await onlinePayable(s.id)).currentPayable.toFixed(2)).toBe("60.00");
    const op = await mkOnlinePayment(s.id, 60);
    await webhookReceived(op.asaasPaymentId, 60);
    expect(await saleStatus(s.id)).toBe("CONCLUIDA");
    expect(await providerSPs(s.id)).toBe(1);
    expect(await totalPaid(s.id)).toBe("100");
  });
  it("revenue 100, manual 40 → provider 50 (como se remaining fosse 50 pelo desconto) ≠ 60 → mismatch, 0 provider SP, ABERTA", async () => {
    const s = await mkSale(100);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 40 } as never);
    const op = await mkOnlinePayment(s.id, 50);
    await webhookReceived(op.asaasPaymentId, 50);
    expect(await saleStatus(s.id)).toBe("ABERTA");
    expect(await providerSPs(s.id)).toBe(0);
  });
});

describe("doc 194 §13/§14 — zero e negative remaining", () => {
  it("zero remaining: manual 100 quita → online currentPayable 0; recibo do provedor não é settlement normal (mismatch, 0 provider SP)", async () => {
    const s = await mkSale(100);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 100 } as never);
    expect((await onlinePayable(s.id)).currentPayable.toFixed(2)).toBe("0.00");
    const op = await mkOnlinePayment(s.id, 100);
    await webhookReceived(op.asaasPaymentId, 100);
    expect(await providerSPs(s.id)).toBe(0);
    expect(await totalPaid(s.id)).toBe("100");
  });
  it("negative remaining (histórico sobrepago 120 sobre 100): currentPayable = −20 (computeRemaining não faz floor; leitura); callers negam cobrança nova (≤0)", async () => {
    const s = await mkSale(100);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 100 } as never);
    // força um estado histórico sobrepago inserindo um SalePayment adicional direto (o cap DATA-034 bloquearia via addSalePayment).
    await prisma.salePayment.create({ data: { saleId: s.id, method: "DINHEIRO" as never, amount: "20.00", source: "MANUAL" } as never });
    expect((await onlinePayable(s.id)).currentPayable.toFixed(2)).toBe("-20.00");
  });
});
