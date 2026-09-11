import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";

// Mantemos o Prisma REAL (staging). Mockamos só efeitos externos do webhook.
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
import { handlePaymentWebhook } from "@/server/services/payment.service";

/**
 * DATA-006 — Webhook PAYMENT_CONFIRMED duplicado.
 *
 * handlePaymentWebhook (payment.service.ts:746) faz:
 *   findUnique(local)  →  calcula isReceivedNow = a partir do status LIDO
 *                      →  update + (se isReceivedNow) conclui venda + sendText
 * A leitura e a escrita NÃO estão na mesma transação, e a guarda de idempotência
 * (wasReceived) depende do valor LIDO. Logo:
 *   A) SEQUENCIAL: 2º webhook lê status já RECEIVED → no-op (idempotente). ✅
 *   B) CONCORRENTE: ambos leem PENDING → ambos concluem + ambos notificam. ❌
 *
 * Efeito contável = nº de chamadas de sendText (notificação "pagamento recebido").
 */
const CONFIRMED = (asaasPaymentId: string) => ({
  event: "PAYMENT_CONFIRMED",
  payment: { id: asaasPaymentId, status: "CONFIRMED", value: 50 },
});

async function makePayableSale(idx: number) {
  const customer = await prisma.customer.create({
    data: { name: `Cliente ${idx}`, phone: `+55149${String(idx).padStart(8, "0")}` },
    select: { id: true },
  });
  const sale = await prisma.sale.create({
    data: { status: "ABERTA", customerId: customer.id, customerName: "Fulano" },
    select: { id: true },
  });
  // ≥1 item: a conclusão passa pela abstração concludeSaleCore (que valida item).
  // Produto sem ficha → sem baixa de estoque; valor baixo → sem resgate fidelidade.
  await prisma.saleItem.create({
    data: {
      saleId: sale.id,
      productId,
      quantity: "1.0000",
      unitPrice: "50.00",
      unitCost: "0.00",
      totalPrice: "50.00",
      totalCost: "0.00",
    },
  });
  const asaasPaymentId = `pay_${idx}_${Math.floor(idx * 7 + 3)}`;
  await prisma.onlinePayment.create({
    data: {
      asaasPaymentId,
      asaasCustomerId: `cus_${idx}`,
      customerId: customer.id,
      billingType: "PIX",
      value: "50.00", // PAY-13 (doc 149): cobrança = valor da venda (item 50) — o contrato de auto-quitação exige localChargeAmount == currentPayable
      status: "PENDING",
      dueDate: new Date(),
      saleId: sale.id,
    },
  });
  return { asaasPaymentId, saleId: sale.id };
}

let productId: string;

async function clearAll() {
  // DATA/CUSTOMER-DELETE-01: FK Restrict → apagar filhos ANTES do Customer.
  await prisma.loyaltyTransaction.deleteMany();
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany().catch(() => {}); // R1 (schema62): provider SP referencia OnlinePayment (FK RESTRICT) → antes.
  await prisma.onlinePayment.deleteMany();
  await prisma.saleItem.deleteMany();
  await prisma.sale.deleteMany();
  await prisma.customer.deleteMany();
}

describe("DATA-006 · webhook PAYMENT_CONFIRMED duplicado", () => {
  beforeAll(async () => {
    await clearAll();
    await prisma.product.deleteMany({ where: { name: "Produto 006" } });
    const prod = await prisma.product.create({
      data: { name: "Produto 006", category: "EXTRAS" as any },
      select: { id: true },
    });
    productId = prod.id;
  });
  beforeEach(() => {
    vi.mocked(sendText).mockClear();
  });
  afterAll(async () => {
    await clearAll();
    await prisma.$disconnect();
  });

  it("A) SEQUENCIAL é idempotente: 2 webhooks em série → 1 notificação, venda concluída 1x", async () => {
    await clearAll();
    const { asaasPaymentId, saleId } = await makePayableSale(1);

    await handlePaymentWebhook(CONFIRMED(asaasPaymentId));
    await handlePaymentWebhook(CONFIRMED(asaasPaymentId)); // duplicata sequencial

    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId } });
    expect(sale.status).toBe("CONCLUIDA");
    // Idempotente: a 2ª passada é no-op.
    expect(vi.mocked(sendText).mock.calls.length).toBe(1);
  });

  it("B) CONCORRENTE reproduz a corrida: 2 webhooks simultâneos NÃO devem notificar 2x (5 rodadas)", async () => {
    let maxNotifs = 0;

    for (let round = 0; round < 5; round++) {
      await clearAll();
      const { asaasPaymentId } = await makePayableSale(100 + round);
      vi.mocked(sendText).mockClear();

      // dois eventos idênticos chegando ao mesmo tempo
      await Promise.allSettled([
        handlePaymentWebhook(CONFIRMED(asaasPaymentId)),
        handlePaymentWebhook(CONFIRMED(asaasPaymentId)),
      ]);

      maxNotifs = Math.max(maxNotifs, vi.mocked(sendText).mock.calls.length);
    }

    // Invariante desejado: no máximo 1 notificação de "pagamento recebido".
    expect(maxNotifs).toBe(1);
  });
});
