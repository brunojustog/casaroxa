/**
 * PAY-03 — IDOR de escrita: `pay`/`initiate` sobrescrevem o CPF de um Customer
 * alheio (cpfCnpjOverride) sem validar posse do recurso.
 *
 * Superfície:
 *   - src/server/services/payment.service.ts
 *       getOrCreateAsaasCustomer() linhas ~97-102:
 *         if (cpfCnpjOverride && cpfCnpjOverride !== customer.cpfCnpj) {
 *           await prisma.customer.update({ where:{id}, data:{ cpfCnpj: override } });
 *         }
 *       Acionado por initiateOrderRequestDepositPayment() (order-request/pay)
 *       e initiateSalePayment()/initiateOnlinePayment() (payments/initiate).
 *   - src/app/api/public/order-request/[id]/pay/route.ts       (público, SEM auth)
 *   - src/app/api/public/payments/initiate/route.ts            (público, SEM auth)
 *
 * O serviço resolve o Customer a partir do id do RECURSO (orderRequestId/saleId)
 * — que vaza em links/WhatsApp — e grava o CPF fornecido no cadastro do dono do
 * recurso, sem exigir que quem chama seja o dono. Nenhuma das duas routes valida
 * posse. Resultado: um atacante grava CPF arbitrário no Customer de outra pessoa
 * e o propaga ao cadastro Asaas dela.
 *
 * Este teste REPRODUZ o furo (não corrige). As asserções expressam o
 * comportamento SEGURO desejado (posse exigida → CPF de B intacto), portanto
 * FALHAM (red) contra o código atual, que sobrescreve.
 *
 * Asaas é STUBADO via vi.mock — nenhuma chamada de rede real. Banco = staging
 * isolado (porta 5544, .env.staging). NUNCA produção.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Corta a cadeia de import de next-auth (auth-helpers → auth → next-auth) e o
// envio real de WhatsApp — igual às demais suítes. Não afeta o serviço sob
// teste, que resolve o Customer direto pelo id do recurso.
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  return { BusinessError, UnauthorizedError };
});
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn().mockResolvedValue({ ok: true }),
}));

// --- Stub do Asaas: nenhuma rede real; captura o que seria propagado. ---
// vi.hoisted → as spies existem antes do factory hoistado de vi.mock.
const { createAsaasCustomerMock, updateAsaasCustomerMock } = vi.hoisted(() => ({
  createAsaasCustomerMock: vi.fn(
    async (_input: { cpfCnpj?: string | null } & Record<string, unknown>) => ({
      ok: true as const,
      customerId: "pay03-asaas-cust",
    }),
  ),
  updateAsaasCustomerMock: vi.fn(
    async (_arg: Record<string, unknown>) => ({ ok: true as const }),
  ),
}));

vi.mock("@/server/services/asaas.service", () => ({
  isAsaasConfigured: () => true,
  createAsaasCustomer: createAsaasCustomerMock,
  updateAsaasCustomer: updateAsaasCustomerMock,
  createAsaasPayment: vi.fn(async () => ({
    ok: true as const,
    payment: {
      id: "pay03-asaas-pay",
      status: "PENDING",
      value: 10,
      billingType: "PIX",
      invoiceUrl: "https://sandbox.asaas.com/i/pay03",
      dueDate: new Date().toISOString().slice(0, 10),
    },
  })),
  getAsaasPixQrCode: vi.fn(async () => ({
    ok: true as const,
    qr: { payload: "pix-copia-e-cola", encodedImage: "base64==" },
  })),
  updateAsaasPaymentBillingType: vi.fn(async () => ({
    ok: false as const,
    error: "n/a",
  })),
  payAsaasPaymentWithCreditCard: vi.fn(async () => ({
    ok: false as const,
    error: "n/a",
  })),
  mapAsaasStatus: () => "PENDING",
}));

import { prisma } from "@/lib/prisma";
import { initiateOrderRequestDepositPayment } from "@/server/services/payment.service";

// CPFs válidos (passam no DV de src/lib/cpf-cnpj.ts) e distintos.
const VICTIM_CPF = "52998224725"; // CPF legítimo do cliente B
const ATTACKER_CPF = "11144477735"; // CPF arbitrário injetado pelo atacante

const PREFIX = "pay03-";
const VICTIM_PHONE = "pay03-5514900000001";

async function cleanup() {
  // OnlinePayment não tem o prefixo em campo próprio; apaga via relação.
  const reqs = await prisma.orderRequest.findMany({
    where: { customerPhone: { startsWith: PREFIX } },
    select: { id: true },
  });
  const reqIds = reqs.map((r) => r.id);
  if (reqIds.length) {
    await prisma.onlinePayment.deleteMany({
      where: { orderRequestId: { in: reqIds } },
    });
    await prisma.orderRequest.deleteMany({ where: { id: { in: reqIds } } });
  }
  await prisma.onlinePayment.deleteMany({
    where: { customer: { phone: { startsWith: PREFIX } } },
  });
  await prisma.customer.deleteMany({
    where: { phone: { startsWith: PREFIX } },
  });
}

describe("PAY-03 — IDOR de escrita: cpfCnpjOverride sobrescreve CPF de terceiro", () => {
  beforeAll(async () => {
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("NÃO deve sobrescrever o CPF do Customer B quando um terceiro (sem sessão de B) inicia o pagamento do recurso de B", async () => {
    // --- Arrange: Customer B, com CPF PRÓPRIO já cadastrado, dono de uma encomenda.
    const customerB = await prisma.customer.create({
      data: {
        name: "pay03-Cliente B (vitima)",
        phone: VICTIM_PHONE,
        cpfCnpj: VICTIM_CPF,
        // asaasCustomerId ausente de propósito → força createAsaasCustomer,
        // deixando visível a propagação do CPF injetado ao cadastro Asaas de B.
      },
    });

    const orderRequestB = await prisma.orderRequest.create({
      data: {
        customerName: "pay03-Cliente B (vitima)",
        customerPhone: VICTIM_PHONE,
        customerId: customerB.id,
        requestedFor: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        depositRequiredCents: 1000, // >= R$ 5,00 (mínimo Asaas)
      },
    });

    // --- Act: ATACANTE (sem sessão de B) só conhece o orderRequestId de B
    // (vaza em link/WhatsApp) e injeta um CPF arbitrário. É exatamente o que a
    // route pública POST /api/public/order-request/[id]/pay repassa ao serviço.
    let threw = false;
    try {
      await initiateOrderRequestDepositPayment({
        orderRequestId: orderRequestB.id,
        cpfCnpj: ATTACKER_CPF,
      });
    } catch {
      // Um serviço seguro rejeitaria (posse ausente). Se rejeitar, ótimo.
      threw = true;
    }

    // --- Assert: invariantes de SEGURANÇA (falham no código atual = red).
    const refreshed = await prisma.customer.findUnique({
      where: { id: customerB.id },
      select: { cpfCnpj: true, asaasCustomerId: true },
    });

    // Evidência do furo no log de falha:
    // eslint-disable-next-line no-console
    console.log(
      `[PAY-03] CPF de B antes=${VICTIM_CPF} | depois=${refreshed?.cpfCnpj} | ` +
        `override-atacante=${ATTACKER_CPF} | serviço rejeitou? ${threw} | ` +
        `createAsaasCustomer chamado com=${JSON.stringify(
          createAsaasCustomerMock.mock.calls[0]?.[0],
        )}`,
    );

    // 1) O CPF de B deve permanecer INTACTO (não pode ser sobrescrito por terceiro).
    expect(refreshed?.cpfCnpj).toBe(VICTIM_CPF);

    // 2) O CPF do atacante NÃO deve ter sido gravado no cadastro de B.
    expect(refreshed?.cpfCnpj).not.toBe(ATTACKER_CPF);

    // 3) O CPF arbitrário do atacante NÃO deve ser propagado ao Asaas de B.
    const propagatedCpf =
      createAsaasCustomerMock.mock.calls[0]?.[0]?.cpfCnpj ??
      updateAsaasCustomerMock.mock.calls[0]?.[0];
    expect(propagatedCpf).not.toBe(ATTACKER_CPF);
  });

  it("nega cliente AUTENTICADO que não é dono do recurso (posse explícita)", async () => {
    const owner = await prisma.customer.create({
      data: { name: "pay03-Owner", phone: "pay03-5514900000010", cpfCnpj: null },
    });
    const other = await prisma.customer.create({
      data: { name: "pay03-Other", phone: "pay03-5514900000011" },
    });
    const reqOwner = await prisma.orderRequest.create({
      data: {
        customerName: "pay03-Owner",
        customerPhone: "pay03-5514900000010",
        customerId: owner.id,
        requestedFor: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        depositRequiredCents: 1000,
      },
    });
    let threw = false;
    try {
      await initiateOrderRequestDepositPayment({
        orderRequestId: reqOwner.id,
        cpfCnpj: VICTIM_CPF,
        actingCustomerId: other.id, // autenticado como TERCEIRO
      });
    } catch {
      threw = true;
    }
    expect(threw, "deveria negar cliente autenticado não-dono").toBe(true);
    const o = await prisma.customer.findUnique({
      where: { id: owner.id },
      select: { cpfCnpj: true },
    });
    expect(o?.cpfCnpj).toBeNull(); // CPF do dono intacto
  });

  it("permite o DONO preencher o CPF quando está nulo (fill-if-null)", async () => {
    const owner = await prisma.customer.create({
      data: { name: "pay03-Owner2", phone: "pay03-5514900000012", cpfCnpj: null },
    });
    const reqOwner = await prisma.orderRequest.create({
      data: {
        customerName: "pay03-Owner2",
        customerPhone: "pay03-5514900000012",
        customerId: owner.id,
        requestedFor: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        depositRequiredCents: 1000,
      },
    });
    await initiateOrderRequestDepositPayment({
      orderRequestId: reqOwner.id,
      cpfCnpj: VICTIM_CPF,
      actingCustomerId: owner.id, // o próprio dono
    });
    const o = await prisma.customer.findUnique({
      where: { id: owner.id },
      select: { cpfCnpj: true },
    });
    expect(o?.cpfCnpj).toBe(VICTIM_CPF); // preenchido pois estava nulo
  });
});
