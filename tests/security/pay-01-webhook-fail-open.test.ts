import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  vi,
} from "vitest";

/**
 * PAY-01 — Webhook Asaas fail-open + compare de token não timing-safe.
 *
 * Superfície: src/app/api/public/webhook/asaas/route.ts (linhas 15-24).
 *
 *   const expectedToken = process.env.ASAAS_WEBHOOK_TOKEN?.trim();
 *   if (expectedToken) {                       // <- fail-OPEN: só valida SE houver env
 *     const received = req.headers.get("asaas-access-token")?.trim();
 *     if (received !== expectedToken) {        // <- compare NÃO timing-safe (!==)
 *       return 401;
 *     }
 *   }
 *   // ...segue e PROCESSA o evento (handlePaymentWebhook)
 *
 * Se `ASAAS_WEBHOOK_TOKEN` NÃO estiver setado (ou vazio), o bloco `if` inteiro é
 * pulado e QUALQUER POST — sem token ou com token errado — é ACEITO ("modo dev"
 * carregado em prod). Um POST forjado `PAYMENT_CONFIRMED` marcaria a Sale como
 * CONCLUIDA sem pagamento nenhum.
 *
 * Em prod hoje a env ESTÁ presente (risco agudo mitigado), mas o código é
 * fail-open BY DESIGN: apagar/esvaziar a env reabre o buraco silenciosamente.
 *
 * Este teste é de REPRODUÇÃO (red). Ele:
 *   - manipula process.env.ASAAS_WEBHOOK_TOKEN só dentro de cada caso (salva/restaura);
 *   - afirma o comportamento DESEJADO (fail-closed → 401 quando não há token),
 *     que HOJE FALHA porque o handler aceita (200 + venda concluída);
 *   - cobre o contraste: token errado COM env → 401 (ok) vs SEM env → aceita (bug).
 *
 * Efeitos externos (Asaas / WhatsApp / rifa) são mockados — nada externo dispara.
 * Prisma é REAL contra o banco de STAGING isolado (porta 5544, .env.staging).
 * Fixtures usam prefixo "pay01-" e são limpas no afterAll.
 */

// Mantemos o Prisma REAL (staging). Mockamos só os efeitos externos que o
// handler dispara (mesma abordagem do tests/integration/data-006).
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
// Handler REAL da rota do webhook (superfície do finding).
import { POST } from "@/app/api/public/webhook/asaas/route";

const PREFIX = "pay01-";
const PRODUCT_NAME = "Produto PAY-01";

/** Evento forjado — atacante SÓ conhece o asaasPaymentId (aparece na invoiceUrl). */
function forgedConfirmed(asaasPaymentId: string) {
  return {
    event: "PAYMENT_CONFIRMED",
    payment: { id: asaasPaymentId, status: "CONFIRMED", value: 50 },
  };
}

/** Monta um Request POST igual ao que o handler recebe. `token === undefined`
 *  = header `asaas-access-token` AUSENTE. */
function webhookRequest(body: unknown, token?: string): Request {
  const headers = new Headers({ "content-type": "application/json" });
  if (token !== undefined) headers.set("asaas-access-token", token);
  return new Request("http://localhost/api/public/webhook/asaas", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

let productId: string;
let seq = 0;

/** Cria uma venda pagável (ABERTA + 1 item) com uma cobrança PENDENTE.
 *  Retorna o asaasPaymentId que o atacante forjaria. */
async function makePayableSale() {
  seq += 1;
  const customer = await prisma.customer.create({
    data: {
      name: `${PREFIX}cliente-${seq}`,
      phone: `${PREFIX}phone-${seq}`,
    },
    select: { id: true },
  });
  const sale = await prisma.sale.create({
    data: {
      status: "ABERTA",
      customerId: customer.id,
      customerName: `${PREFIX}fulano`,
    },
    select: { id: true },
  });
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
  const asaasPaymentId = `${PREFIX}pay-${seq}`;
  await prisma.onlinePayment.create({
    data: {
      asaasPaymentId,
      asaasCustomerId: `${PREFIX}cus-${seq}`,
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

async function clearFixtures() {
  // R1 (schema62): SalePayment PROVIDER referencia OnlinePayment (FK RESTRICT) → apagar SalePayment ANTES do OnlinePayment.
  await prisma.salePayment.deleteMany({
    where: { sale: { customerName: `${PREFIX}fulano` } },
  }).catch(() => {});
  await prisma.onlinePayment.deleteMany({
    where: { asaasPaymentId: { startsWith: PREFIX } },
  });
  await prisma.saleItem.deleteMany({
    where: { sale: { customerName: `${PREFIX}fulano` } },
  });
  await prisma.sale.deleteMany({ where: { customerName: `${PREFIX}fulano` } });
  // DATA/CUSTOMER-DELETE-01: FK Restrict → apagar filhos (loyalty) antes do Customer.
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { name: { startsWith: PREFIX } } } }).catch(() => {});
  await prisma.customer.deleteMany({
    where: { name: { startsWith: PREFIX } },
  });
}

describe("PAY-01 · webhook Asaas fail-open + compare não timing-safe", () => {
  let savedToken: string | undefined;

  beforeAll(async () => {
    await clearFixtures();
    await prisma.product.deleteMany({ where: { name: PRODUCT_NAME } });
    const prod = await prisma.product.create({
      data: { name: PRODUCT_NAME, category: "EXTRAS" as never },
      select: { id: true },
    });
    productId = prod.id;
  });

  beforeEach(() => {
    // Salva o valor real (do .env.staging) pra restaurar depois de mexer.
    savedToken = process.env.ASAAS_WEBHOOK_TOKEN;
    vi.mocked(sendText).mockClear();
  });

  afterEach(() => {
    // Restaura a env exatamente como estava — não vaza entre casos.
    if (savedToken === undefined) delete process.env.ASAAS_WEBHOOK_TOKEN;
    else process.env.ASAAS_WEBHOOK_TOKEN = savedToken;
  });

  afterAll(async () => {
    await clearFixtures();
    await prisma.product.deleteMany({ where: { name: PRODUCT_NAME } });
    await prisma.$disconnect();
  });

  // -------------------------------------------------------------------------
  // RED — fail-open: SEM env, POST forjado é aceito e conclui a venda.
  // -------------------------------------------------------------------------
  it("FAIL-CLOSED · SEM ASAAS_WEBHOOK_TOKEN: POST forjado é RECUSADO (503) e a venda NÃO conclui", async () => {
    delete process.env.ASAAS_WEBHOOK_TOKEN; // env apagada

    const { asaasPaymentId, saleId } = await makePayableSale();

    // Atacante: POST forjado, SEM header de token.
    const res = await POST(webhookRequest(forgedConfirmed(asaasPaymentId)));

    // Fail-closed: sem token configurado → 503 (não processa).
    expect(res.status).toBe(503);
    const saleAfter = await prisma.sale.findUniqueOrThrow({
      where: { id: saleId },
    });
    expect(saleAfter.status).toBe("ABERTA"); // continua NÃO paga
    expect(vi.mocked(sendText).mock.calls.length).toBe(0);
  });

  // -------------------------------------------------------------------------
  // RED — variante: env VAZIA ("") também é fail-open (trim() vira falsy).
  // -------------------------------------------------------------------------
  it("FAIL-CLOSED · ASAAS_WEBHOOK_TOKEN VAZIO (\"\"): POST forjado é RECUSADO (503)", async () => {
    process.env.ASAAS_WEBHOOK_TOKEN = ""; // "".trim() === "" → sem token efetivo

    const { asaasPaymentId } = await makePayableSale();

    const res = await POST(webhookRequest(forgedConfirmed(asaasPaymentId)));

    // env vazia = sem token efetivo → 503 (fail-closed).
    expect(res.status).toBe(503);
  });

  // -------------------------------------------------------------------------
  // RED — variante: SEM env, até token ERRADO passa (o gate nem roda).
  // -------------------------------------------------------------------------
  it("FAIL-CLOSED · SEM env: mesmo com token no header, RECUSA (503) — não há token configurado", async () => {
    delete process.env.ASAAS_WEBHOOK_TOKEN;

    const { asaasPaymentId } = await makePayableSale();

    const res = await POST(
      webhookRequest(forgedConfirmed(asaasPaymentId), "qualquer-token-errado"),
    );

    // Sem env configurada → 503 antes de qualquer comparação.
    expect(res.status).toBe(503);
  });

  // -------------------------------------------------------------------------
  // CONTROLE (green) — COM env, token ERRADO é rejeitado (o gate funciona).
  // -------------------------------------------------------------------------
  it("OK · COM env setado: token ERRADO → 401 e a venda NÃO é concluída", async () => {
    process.env.ASAAS_WEBHOOK_TOKEN = "pay01-correct-token";

    const { asaasPaymentId, saleId } = await makePayableSale();

    const res = await POST(
      webhookRequest(forgedConfirmed(asaasPaymentId), "token-errado"),
    );

    expect(res.status).toBe(401);
    const saleAfter = await prisma.sale.findUniqueOrThrow({
      where: { id: saleId },
    });
    expect(saleAfter.status).toBe("ABERTA"); // continua não paga
    expect(vi.mocked(sendText).mock.calls.length).toBe(0);
  });

  // -------------------------------------------------------------------------
  // CONTROLE (green) — COM env, token CERTO → processa 1x (mitigação por env).
  // -------------------------------------------------------------------------
  it("OK · COM env setado: token CERTO → aceito e conclui a venda 1x", async () => {
    process.env.ASAAS_WEBHOOK_TOKEN = "pay01-correct-token";

    const { asaasPaymentId, saleId } = await makePayableSale();

    const res = await POST(
      webhookRequest(forgedConfirmed(asaasPaymentId), "pay01-correct-token"),
    );

    expect(res.status).toBe(200);
    const saleAfter = await prisma.sale.findUniqueOrThrow({
      where: { id: saleId },
    });
    expect(saleAfter.status).toBe("CONCLUIDA");
    expect(vi.mocked(sendText).mock.calls.length).toBe(1);
  });

  // -------------------------------------------------------------------------
  // CONTROLE (green) — replay do mesmo evento (token certo) → conclui 1x.
  // (idempotência do DATA-006 preservada; o fail-closed não a afeta.)
  // -------------------------------------------------------------------------
  it("OK · replay do MESMO evento com token certo → conclui/notifica 1x", async () => {
    process.env.ASAAS_WEBHOOK_TOKEN = "pay01-correct-token";
    const { asaasPaymentId, saleId } = await makePayableSale();

    await POST(
      webhookRequest(forgedConfirmed(asaasPaymentId), "pay01-correct-token"),
    );
    // Replay (novo Request, mesmo evento):
    await POST(
      webhookRequest(forgedConfirmed(asaasPaymentId), "pay01-correct-token"),
    );

    const saleAfter = await prisma.sale.findUniqueOrThrow({
      where: { id: saleId },
    });
    expect(saleAfter.status).toBe("CONCLUIDA");
    expect(vi.mocked(sendText).mock.calls.length).toBe(1); // 1x apesar do replay
  });
});
