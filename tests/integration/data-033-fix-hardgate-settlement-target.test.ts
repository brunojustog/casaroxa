import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
// DATA-033 FIX — HARD GATE §1/§2 (doc 144): o "valor devido" NÃO é único no domínio. Caracterização (sem fix):
//  - F1.2 `assertSaleSettledForCompletion`: restante = totalRevenue − totalPaid − descontoExplícito  (IGNORA couponDiscount)
//  - `initiateSalePayment` (cobrança online) e fidelidade: devido = totalRevenue − couponDiscount
// Enquanto os dois discordarem, um invariante `Σ pagos ≤ devido` teria de escolher um lado. GO §2: STOP + finding.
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
  // Venda de site com cupom (como `createPublicOrder` grava): itens 50.00, couponDiscount 10.00 → cliente deve 40.00
  const s = await prisma.sale.create({
    data: {
      source: "SITE", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s`, customerId, totalRevenue: "50.00", couponDiscount: "10.00", couponCode: `${PFX}CUPOM`,
      items: { create: [{ productId, quantity: "1.0000", unitPrice: "50.00", unitCost: "1.0000", totalPrice: "50.00", totalCost: "1.0000" }] },
    },
    select: { id: true, number: true },
  });
  return s;
}

beforeAll(async () => {
  userId = (await prisma.user.upsert({ where: { email: `${PFX}u@t.local` }, update: { active: true }, create: { email: `${PFX}u@t.local`, name: `${PFX}u`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "50.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: "5514900000334", loyaltyPoints: 0, asaasCustomerId: "cus_test" } as never, select: { id: true } })).id;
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

describe("HARD GATE — valor devido canônico: cobrança online × quitação F1.2 discordam quando há cupom", () => {
  it("cobrança online (`initiateOnlinePayment`) cobra totalRevenue − couponDiscount = 40.00", async () => {
    const s = await couponSale();
    asaas.createAsaasPayment.mockResolvedValueOnce({ ok: true, payment: { id: `pay_${s.id}`, status: "PENDING", invoiceUrl: null, dueDate: new Date().toISOString() } });
    const err = await initiateOnlinePayment({ kind: "sale", saleId: s.id, billingType: "PIX", cpfCnpj: "52998224725" } as never).then(() => null, (e: Error) => e.message); if (err) console.log("initiate threw:", err);
    const call = asaas.createAsaasPayment.mock.calls.at(-1)?.[0] as { value?: number } | undefined;
    expect(call?.value).toBe(40);
  });
  it("quitação manual F1.2: pagar exatamente o que o cliente deve (40.00) → conclusão NEGADA ('faltam R$ 10,00'): o gate usa totalRevenue bruto e ignora o cupom", async () => {
    const s = await couponSale();
    await addSalePayment(s.id, { method: "PIX", amount: 40 } as never);
    await expect(completeSaleManually(s.id, userId)).rejects.toThrow(/faltam R\$ 10,00/);
  });
  it("consequência: para quitar manualmente uma venda com cupom hoje é preciso pagar o BRUTO (50.00) — 10.00 acima do devido — ou informar o cupom de novo como 'desconto explícito'", async () => {
    const s = await couponSale();
    await addSalePayment(s.id, { method: "PIX", amount: 50 } as never);
    await completeSaleManually(s.id, userId);
    const t = await prisma.sale.findUniqueOrThrow({ where: { id: s.id }, select: { status: true, totalPaid: true, totalRevenue: true, couponDiscount: true } });
    expect(t.status).toBe("CONCLUIDA"); expect(String(t.totalPaid)).toBe("50"); expect(String(t.couponDiscount)).toBe("10");
    const s2 = await couponSale();
    await addSalePayment(s2.id, { method: "PIX", amount: 40 } as never);
    await completeSaleManually(s2.id, userId, { explicitDiscount: 10 });
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: s2.id }, select: { status: true } })).status).toBe("CONCLUIDA");
  });
});
