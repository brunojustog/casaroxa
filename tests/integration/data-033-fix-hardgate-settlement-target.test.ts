import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
// DATA-034 — HARD GATE do doc 144 → GREEN sob a semântica aprovada (doc 145 §29):
//   basePayable = totalRevenue − couponDiscount ; effectiveSettlementTarget = basePayable − explicitDiscount.
// HISTÓRICO (RED em ee312f1): F1.2 ignorava o cupom — pagar 40 numa venda 50 c/ cupom 10 era negado ("faltam R$ 10,00").
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
});
const asaas = vi.hoisted(() => ({ createAsaasPayment: vi.fn() }));
vi.mock("@/server/services/asaas.service", () => ({
  mapAsaasStatus: (s: string) => s.toUpperCase(),
  isAsaasConfigured: () => true,
  createAsaasCustomer: vi.fn().mockResolvedValue({ ok: true, id: "cus_test" }),
  createAsaasPayment: asaas.createAsaasPayment,
  getAsaasPixQrCode: vi.fn().mockResolvedValue({ ok: true, payload: "pix", encodedImage: "img" }),
  payAsaasPaymentWithCreditCard: vi.fn(), updateAsaasCustomer: vi.fn().mockResolvedValue({ ok: true }), updateAsaasPaymentBillingType: vi.fn().mockResolvedValue({ ok: true }),
}));
vi.mock("@/server/services/raffle.service", () => ({ confirmRaffleEntriesFromPayment: vi.fn(), releasePendingRaffleEntries: vi.fn() }));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn().mockResolvedValue({ ok: true }) }));
vi.mock("@/server/services/push.service", () => ({ sendPushToAllUsers: vi.fn().mockResolvedValue(undefined), isPushConfigured: () => true }));

import { prisma } from "@/lib/prisma";
import { addSalePayment, completeSaleManually } from "@/server/services/sales.service";
import { initiateOnlinePayment } from "@/server/services/payment.service";

const PFX = "d033hg-";
let productId = "", userId = "", customerId = "";

async function couponSale() {
  return prisma.sale.create({
    data: {
      source: "SITE", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s`, customerId, totalRevenue: "50.00", couponDiscount: "10.00", couponCode: `${PFX}CUPOM`,
      items: { create: [{ productId, quantity: "1.0000", unitPrice: "50.00", unitCost: "1.0000", totalPrice: "50.00", totalCost: "1.0000" }] },
    },
    select: { id: true, number: true },
  });
}
const sale = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id }, select: { status: true, totalPaid: true, totalRevenue: true, couponDiscount: true, totalDiscount: true } });

beforeAll(async () => {
  // schema58 kill switch (doc 156): iniciação exige Settings.asaasEnabled=true no staging.
  await prisma.settings.upsert({ where: { id: 1 }, update: { asaasEnabled: true }, create: { id: 1, asaasEnabled: true } });
  userId = (await prisma.user.upsert({ where: { email: `${PFX}u@t.local` }, update: { active: true }, create: { email: `${PFX}u@t.local`, name: `${PFX}u`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "50.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: "5514900000334", loyaltyPoints: 0, asaasCustomerId: "cus_test" } as never, select: { id: true } })).id;
});
afterAll(async () => {
  const ids = (await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((s) => s.id);
  await prisma.outboundNotification.deleteMany({ where: { aggregateId: { in: ids } } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { OR: [{ saleId: { in: ids } }, { customerId }] } }).catch(() => {});
  await prisma.stockMovement.deleteMany({ where: { referenceType: "SALE", referenceId: { in: ids } } }).catch(() => {});
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {}); // R1: SP provider antes de OnlinePayment (FK RESTRICT).
  await prisma.onlinePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

describe("DATA-034 — valor devido canônico: cobrança, cap e quitação F1.2 concordam (cupom contado exatamente uma vez)", () => {
  it("§7/§29: cobrança online (`initiateOnlinePayment`) = basePayable = 40 (revenue 50 − cupom 10)", async () => {
    const s = await couponSale();
    asaas.createAsaasPayment.mockResolvedValueOnce({ ok: true, payment: { id: `pay_${s.id}`, status: "PENDING", invoiceUrl: null, dueDate: new Date().toISOString() } });
    const err = await initiateOnlinePayment({ kind: "sale", saleId: s.id, billingType: "PIX", cpfCnpj: "52998224725" } as never).then(() => null, (e: Error) => e.message);
    if (err) console.log("pós-cobrança (mock parcial do Asaas):", err); // o ponto do teste é o VALOR enviado à cobrança
    const call = asaas.createAsaasPayment.mock.calls.at(-1)?.[0] as { value?: number } | undefined;
    expect(call?.value).toBe(40);
  });
  it("§3/§29: revenue 50, cupom 10, pago 40, explicit 0 → quitação ALLOW (era RED: 'faltam R$ 10,00')", async () => {
    const s = await couponSale();
    await addSalePayment(s.id, { method: "PIX", amount: 40 } as never);
    await completeSaleManually(s.id, userId);
    const t = await sale(s.id);
    expect(t.status).toBe("CONCLUIDA"); expect(String(t.totalPaid)).toBe("40"); expect(String(t.couponDiscount)).toBe("10");
  });
  it("§29: revenue 50, cupom 10 → pagar 50 (o bruto) é NEGADO pelo cap (saldo restante 40)", async () => {
    const s = await couponSale();
    await expect(addSalePayment(s.id, { method: "PIX", amount: 50 } as never)).rejects.toThrow(/saldo restante de R\$ 40,00/);
    expect(String((await sale(s.id)).totalPaid)).toBe("0");
  });
  it("§4/§29: revenue 50, cupom 10, pago 40, explicit 10 → target 30 < pago → conclusão NEGADA com erro humano", async () => {
    const s = await couponSale();
    await addSalePayment(s.id, { method: "PIX", amount: 40 } as never);
    await expect(completeSaleManually(s.id, userId, { explicitDiscount: 10 })).rejects.toThrow(/desconto informado \(R\$ 10,00\) reduziria o valor devido para R\$ 30,00, menos do que o total já pago \(R\$ 40,00\)/);
    expect((await sale(s.id)).status).toBe("ABERTA");
  });
  it("§29: revenue 50, cupom 10, pago 30, explicit 10 → target 30 = pago → ALLOW", async () => {
    const s = await couponSale();
    await addSalePayment(s.id, { method: "PIX", amount: 30 } as never);
    await completeSaleManually(s.id, userId, { explicitDiscount: 10 });
    expect((await sale(s.id)).status).toBe("CONCLUIDA");
  });
  it("§2: sem cupom, revenue 50, explicit 10 → target 40; pago 40 → ALLOW; pago 45 + explicit 10 → NEGADA (45 > 40); explicit 5 → ALLOW", async () => {
    const mk = () => prisma.sale.create({ data: { source: "LOJA", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s`, totalRevenue: "50.00", items: { create: [{ productId, quantity: "1.0000", unitPrice: "50.00", unitCost: "1.0000", totalPrice: "50.00", totalCost: "1.0000" }] } }, select: { id: true } });
    const a = await mk();
    await addSalePayment(a.id, { method: "DINHEIRO", amount: 40 } as never);
    await completeSaleManually(a.id, userId, { explicitDiscount: 10 });
    expect((await sale(a.id)).status).toBe("CONCLUIDA");
    const b = await mk();
    await addSalePayment(b.id, { method: "DINHEIRO", amount: 45 } as never);
    await expect(completeSaleManually(b.id, userId, { explicitDiscount: 10 })).rejects.toThrow(/menos do que o total já pago \(R\$ 45,00\)/);
    await completeSaleManually(b.id, userId, { explicitDiscount: 5 });
    expect((await sale(b.id)).status).toBe("CONCLUIDA");
  });
});
