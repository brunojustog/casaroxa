import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
// PAY-13 + PAY-13a — FIX (doc 149) sobre a caracterização do doc 148. Prisma REAL (staging); Asaas MOCKADO (0 chamadas reais).
// Contrato: RECEIVED/CONFIRMED só conclui a Sale se localChargeAmount == currentPayable (e providerEventAmount == local
// quando presente); divergência → fato preservado, Sale ABERTA intocada, exceção administrativa 1×, cliente "em conferência".
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
});
const asaas = vi.hoisted(() => ({ create: vi.fn(), updateBilling: vi.fn(), qr: vi.fn(), seq: 0 }));
vi.mock("@/server/services/asaas.service", () => ({
  mapAsaasStatus: (s: string) => s.toUpperCase(),
  isAsaasConfigured: () => true,
  createAsaasCustomer: vi.fn().mockResolvedValue({ ok: true, id: "cus_test" }),
  createAsaasPayment: asaas.create,
  getAsaasPixQrCode: asaas.qr,
  payAsaasPaymentWithCreditCard: vi.fn(),
  updateAsaasCustomer: vi.fn().mockResolvedValue({ ok: true }),
  updateAsaasPaymentBillingType: asaas.updateBilling,
  getAsaasPayment: vi.fn(),
  listAsaasPaymentsByExternalReference: vi.fn().mockResolvedValue({ ok: true, payments: [] }),
}));
vi.mock("@/server/services/raffle.service", () => ({ confirmRaffleEntriesFromPayment: vi.fn(), releasePendingRaffleEntries: vi.fn() }));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn().mockResolvedValue({ ok: true }) }));
vi.mock("@/server/services/push.service", () => ({ sendPushToAllUsers: vi.fn().mockResolvedValue(undefined), isPushConfigured: () => true }));

import { prisma } from "@/lib/prisma";
import { updateSaleItem, removeSaleItem, addSaleItem, addSalePayment } from "@/server/services/sales.service";
import {
  initiateOnlinePayment,
  handlePaymentWebhook,
  StaleChargeError,
  PaymentUnderReviewError,
  PAY13_STALE_CHARGE_MESSAGE,
  PAY13_UNDER_REVIEW_MESSAGE,
} from "@/server/services/payment.service";
import { sendPushToAllUsers } from "@/server/services/push.service";
import { sendText } from "@/server/services/whatsapp.service";
import { computeBasePayable } from "@/domain/payable";

const PFX = "pay13-";
let productId = "", customerId = "", ingredientId = "";
let n = 0;
const D = (v: unknown) => String(v);
asaas.create.mockImplementation(async (input: { value: number }) => ({ ok: true, payment: { id: `pay_${PFX}${++asaas.seq}`, status: "PENDING", value: input.value, billingType: "PIX", invoiceUrl: null, dueDate: new Date().toISOString() } }));
asaas.updateBilling.mockResolvedValue({ ok: true, payment: { id: "x", status: "PENDING", value: 0, billingType: "PIX", dueDate: "" } });
asaas.qr.mockResolvedValue({ ok: true, qr: { payload: "pix-payload", encodedImage: "img" } });
const providerCalls = () => asaas.create.mock.calls.length + asaas.updateBilling.mock.calls.length + asaas.qr.mock.calls.length;

async function mkSale(unitPrices: string[]) {
  const s = await prisma.sale.create({
    data: {
      source: "SITE", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s${n++}`, customerId,
      items: { create: unitPrices.map((p) => ({ productId, quantity: "1.0000", unitPrice: p, unitCost: "1.0000", totalPrice: p, totalCost: "1.0000" })) },
    },
    select: { id: true, number: true },
  });
  await prisma.sale.update({ where: { id: s.id }, data: { totalRevenue: unitPrices.reduce((a, p) => a + Number(p), 0).toFixed(2) } });
  return s;
}
const initiate = (saleId: string, billingType: "PIX" | "CREDIT_CARD" = "PIX") => initiateOnlinePayment({ kind: "sale", saleId, billingType, cpfCnpj: "52998224725" } as never);
const op = (saleId: string) => prisma.onlinePayment.findUniqueOrThrow({ where: { saleId } });
const sale = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id }, select: { status: true, totalRevenue: true, totalPaid: true, totalDiscount: true, couponDiscount: true, closedAt: true } });
const base = async (id: string) => { const s = await sale(id); return computeBasePayable({ totalRevenue: s.totalRevenue, couponDiscount: s.couponDiscount }); };
const firstItem = (saleId: string) => prisma.saleItem.findFirstOrThrow({ where: { saleId }, orderBy: { createdAt: "asc" } });
// schema58: asaasPaymentId é nullable (claim antes do HTTP); nestes cenários a tentativa é sempre ACTIVE (id presente).
const webhook = (asaasId: string | null, value: number | undefined, status = "RECEIVED") => handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasId ?? "(sem id)", status, ...(value === undefined ? {} : { value }) } });
const saidas = (saleId: string) => prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: saleId, type: "SAIDA" } });
const earns = (saleId: string) => prisma.loyaltyTransaction.count({ where: { saleId, type: "EARN" } });
const salePayments = (saleId: string) => prisma.salePayment.count({ where: { saleId } });
const pushes = () => vi.mocked(sendPushToAllUsers).mock.calls;
const pay13Pushes = () => pushes().filter((c) => /valor divergente/.test(String(c[0]?.title)));
const pay10Pushes = () => pushes().filter((c) => /não concluída/.test(String(c[0]?.title)));
const successMsgs = () => vi.mocked(sendText).mock.calls.filter((c) => /Pagamento recebido/.test(String(c[0]?.message ?? "")));
/** Estado "exceção derivável" (doc 149 §9): OnlinePayment recebido ∧ Sale ABERTA ∧ value ≠ base. */
async function assertMismatchException(saleId: string, expectedLocal: string, expectedBase: string) {
  const t = await sale(saleId); const p = await op(saleId);
  expect(p.status).toBe("RECEIVED"); expect(p.paidAt).not.toBeNull(); expect(D(p.value)).toBe(expectedLocal);
  expect(t.status).toBe("ABERTA"); expect(t.closedAt).toBeNull();
  expect((await base(saleId)).toFixed(2)).toBe(expectedBase);
  expect(await saidas(saleId)).toBe(0); expect(await earns(saleId)).toBe(0); expect(await salePayments(saleId)).toBe(0);
  expect(successMsgs()).toHaveLength(0);
}

beforeAll(async () => {
  // schema58 kill switch (doc 156): iniciação exige Settings.asaasEnabled=true no staging.
  await prisma.settings.upsert({ where: { id: 1 }, update: { asaasEnabled: true }, create: { id: 1, asaasEnabled: true } });
  const ing = await prisma.ingredient.create({ data: { name: `${PFX}ing`, category: "OUTRO" as never, unit: "UNIDADE" as never, unitCost: "1.0000" }, select: { id: true } });
  ingredientId = ing.id;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "10.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  const rec = await prisma.recipe.create({ data: { productId }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: rec.id, ingredientId, quantity: "1.0000", unit: "UNIDADE" as never, unitCostSnapshot: "1.0000", totalCost: "1.0000" } });
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: "5514900000336", loyaltyPoints: 0, asaasCustomerId: "cus_test" } as never, select: { id: true } })).id;
});
beforeEach(() => { vi.mocked(sendPushToAllUsers).mockClear(); vi.mocked(sendText).mockClear(); });
afterAll(async () => {
  const ids = (await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((s) => s.id);
  await prisma.outboundNotification.deleteMany({ where: { aggregateId: { in: ids } } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { OR: [{ saleId: { in: ids } }, { customerId }] } }).catch(() => {});
  await prisma.stockMovement.deleteMany({ where: { OR: [{ referenceType: "SALE", referenceId: { in: ids } }, { ingredientId }] } }).catch(() => {});
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {}); // R1: SP provider antes de OnlinePayment (FK RESTRICT).
  await prisma.onlinePayment.deleteMany({ where: { OR: [{ saleId: { in: ids } }, { customerId }] } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
  await prisma.recipeItem.deleteMany({ where: { ingredientId } }).catch(() => {});
  await prisma.recipe.deleteMany({ where: { productId } }).catch(() => {});
  await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
  await prisma.ingredient.deleteMany({ where: { id: ingredientId } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => {});
  await prisma.$disconnect();
});

describe("PAY-13 §1/§2 — três valores e criação", () => {
  it("initiate: localChargeAmount = currentPayable no instante da criação (100 = 100); externalReference = sale.id; PENDING", async () => {
    const s = await mkSale(["100.00"]);
    const r = await initiate(s.id);
    const sent = asaas.create.mock.calls.at(-1)?.[0] as { value: number; externalReference?: string };
    expect(sent.value).toBe(100);
    // schema58 (PAY-13a): externalReference passa a ser o id da tentativa (correlação pré-HTTP), não mais sale.id.
    expect(sent.externalReference).toBe((await op(s.id)).id);
    const p = await op(s.id);
    expect(D(p.value)).toBe("100"); expect(p.status).toBe("PENDING"); expect(r.value).toBe(100);
  });
  it("edição de itens continua permitida com cobrança PENDING (P1 pura rejeitada — sem dead-end): base muda, cobrança fica (stale), sem chamada ao provedor", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    const before = providerCalls();
    await updateSaleItem((await firstItem(s.id)).id, { quantity: 1, unitPrice: 70 } as never);
    expect((await base(s.id)).toFixed(2)).toBe("70.00"); expect(D((await op(s.id)).value)).toBe("100");
    expect(providerCalls()).toBe(before);
  });
});

describe("PAY-13 §3/§4/§5 — webhook: stale-high, stale-low, provider↔local mismatch (fato preservado, Sale intocada, exceção 1×, ACK)", () => {
  it("STALE_HIGH: cobrança 100, base 70, evento 100 → RECEIVED preservado, Sale ABERTA, 0 estoque/fidelidade/SalePayment, 0 sucesso ao cliente, 1 exceção admin, ACK processed", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await updateSaleItem((await firstItem(s.id)).id, { quantity: 1, unitPrice: 70 } as never);
    const r = await webhook((await op(s.id)).asaasPaymentId, 100);
    expect(r).toEqual({ processed: true, amountMismatch: "STALE_HIGH" });
    await assertMismatchException(s.id, "100", "70.00");
    const p = await op(s.id);
    expect((p.lastEventRaw as { payment?: { value?: number } })?.payment?.value).toBe(100);
    expect(pay13Pushes()).toHaveLength(1); expect(pay10Pushes()).toHaveLength(0);
    expect(String(pay13Pushes()[0][0].body)).toMatch(/R\$ 100,00.*R\$ 70,00.*R\$ 100,00.*STALE_HIGH/);
    expect(String(pay13Pushes()[0][0].url)).toBe(`/vendas/${s.id}`);
  });
  it("STALE_HIGH por remoção de item: cobrança 130, base 100, evento 130 → mesmo contrato", async () => {
    const s = await mkSale(["100.00", "30.00"]);
    await initiate(s.id);
    await removeSaleItem((await prisma.saleItem.findFirstOrThrow({ where: { saleId: s.id, unitPrice: "30.00" } })).id);
    const r = await webhook((await op(s.id)).asaasPaymentId, 130);
    expect(r.amountMismatch).toBe("STALE_HIGH");
    await assertMismatchException(s.id, "130", "100.00");
    expect(pay13Pushes()).toHaveLength(1);
  });
  it("STALE_LOW: cobrança 100, base 130, evento 100 → RECEIVED preservado, Sale ABERTA, 0 efeitos, 1 exceção", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await addSaleItem(s.id, { productId, quantity: 1, unitPrice: 30 } as never);
    const r = await webhook((await op(s.id)).asaasPaymentId, 100);
    expect(r.amountMismatch).toBe("STALE_LOW");
    await assertMismatchException(s.id, "100", "130.00");
    expect(pay13Pushes()).toHaveLength(1);
    expect(String(pay13Pushes()[0][0].body)).toMatch(/STALE_LOW/);
  });
  it("PROVIDER_AMOUNT_MISMATCH (evento 90 < local 100 = base 100): não conclui, fato preservado, exceção; nem local nem provider assumidos corretos", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    const r = await webhook((await op(s.id)).asaasPaymentId, 90);
    expect(r.amountMismatch).toBe("PROVIDER_AMOUNT_MISMATCH");
    await assertMismatchException(s.id, "100", "100.00");
    expect(String(pay13Pushes()[0][0].body)).toMatch(/R\$ 100,00.*R\$ 100,00.*R\$ 90,00.*PROVIDER_AMOUNT_MISMATCH/);
  });
  it("PROVIDER_AMOUNT_MISMATCH (evento 110 > local 100 = base 100): idem", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    const r = await webhook((await op(s.id)).asaasPaymentId, 110);
    expect(r.amountMismatch).toBe("PROVIDER_AMOUNT_MISMATCH");
    await assertMismatchException(s.id, "100", "100.00");
    expect(pay13Pushes()).toHaveLength(1);
  });
  it("precedência: local 100 ≠ base 70 E evento 90 ≠ local → PROVIDER_AMOUNT_MISMATCH (provedor discorda do local: nada é confiável)", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await updateSaleItem((await firstItem(s.id)).id, { quantity: 1, unitPrice: 70 } as never);
    const r = await webhook((await op(s.id)).asaasPaymentId, 90);
    expect(r.amountMismatch).toBe("PROVIDER_AMOUNT_MISMATCH");
    await assertMismatchException(s.id, "100", "70.00");
  });
  it("Decimal exato, sem tolerância: cobrança 100,00 e base 99,99 → STALE_HIGH (0,01 já diverge)", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await updateSaleItem((await firstItem(s.id)).id, { quantity: 1, unitPrice: 99.99 } as never);
    const r = await webhook((await op(s.id)).asaasPaymentId, 100);
    expect(r.amountMismatch).toBe("STALE_HIGH");
    await assertMismatchException(s.id, "100", "99.99");
  });
});

describe("PAY-13 §6 — matched payment: caminho canônico inalterado (exactly-once, DATA-006 verde)", () => {
  it("local 100 = base 100 = evento 100 → CONCLUIDA 1×, estoque 1×, fidelidade 1×, sucesso ao cliente 1×, 0 exceção; replay ×2 e CONFIRMED depois → 0 duplicata", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    const id = (await op(s.id)).asaasPaymentId;
    const r = await webhook(id, 100);
    expect(r).toEqual({ processed: true });
    let t = await sale(s.id);
    expect(t.status).toBe("CONCLUIDA"); expect(D(t.totalRevenue)).toBe("100");
    expect(await saidas(s.id)).toBe(1); expect(await earns(s.id)).toBe(1);
    expect(successMsgs()).toHaveLength(1); expect(pushes()).toHaveLength(0);
    await webhook(id, 100); await webhook(id, 100); await webhook(id, 100, "CONFIRMED");
    t = await sale(s.id);
    expect(t.status).toBe("CONCLUIDA");
    expect(await saidas(s.id)).toBe(1); expect(await earns(s.id)).toBe(1);
    expect(successMsgs()).toHaveLength(1); expect(pushes()).toHaveLength(0);
  });
  it("evento SEM value (payload mínimo): compara só local × base — matched conclui; stale não conclui", async () => {
    const a = await mkSale(["100.00"]);
    await initiate(a.id);
    expect(await webhook((await op(a.id)).asaasPaymentId, undefined)).toEqual({ processed: true });
    expect((await sale(a.id)).status).toBe("CONCLUIDA");
    const b = await mkSale(["100.00"]);
    await initiate(b.id);
    await updateSaleItem((await firstItem(b.id)).id, { quantity: 1, unitPrice: 70 } as never);
    expect((await webhook((await op(b.id)).asaasPaymentId, undefined)).amountMismatch).toBe("STALE_HIGH");
    expect((await sale(b.id)).status).toBe("ABERTA");
  });
});

describe("PAY-13 §7 — PAY-10 precedência: venda CANCELADA + pagamento tardio", () => {
  it("Sale CANCELADA, cobrança 100 (stale ou não) → fato preservado, venda continua cancelada, 0 efeitos, exceção PAY-10 (não PAY-13), ACK", async () => {
    for (const price of [100, 70]) {
      vi.mocked(sendPushToAllUsers).mockClear();
      const s = await mkSale(["100.00"]);
      await initiate(s.id);
      if (price !== 100) await updateSaleItem((await firstItem(s.id)).id, { quantity: 1, unitPrice: price } as never);
      await prisma.sale.update({ where: { id: s.id }, data: { status: "CANCELADA", cancelledAt: new Date() } });
      const r = await webhook((await op(s.id)).asaasPaymentId, 100);
      expect(r).toEqual({ processed: true });
      const t = await sale(s.id); const p = await op(s.id);
      expect(t.status).toBe("CANCELADA"); expect(p.status).toBe("RECEIVED"); expect(p.paidAt).not.toBeNull();
      expect(await saidas(s.id)).toBe(0); expect(await earns(s.id)).toBe(0); expect(successMsgs()).toHaveLength(0);
      expect(pay10Pushes()).toHaveLength(1); expect(pay13Pushes()).toHaveLength(0);
    }
  });
});

describe("PAY-13 §10 — idempotência da exceção", () => {
  it("replay ×3 do mesmo webhook stale + CONFIRMED depois de RECEIVED → 1 exceção, 0 conclusão, 0 efeitos; regra: notificação só no vencedor da claim (DATA-006)", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await updateSaleItem((await firstItem(s.id)).id, { quantity: 1, unitPrice: 70 } as never);
    const id = (await op(s.id)).asaasPaymentId;
    const rs = [await webhook(id, 100), await webhook(id, 100), await webhook(id, 100), await webhook(id, 100, "CONFIRMED")];
    expect(rs[0].amountMismatch).toBe("STALE_HIGH");
    expect(rs.slice(1).every((r) => r.processed && r.amountMismatch === undefined)).toBe(true);
    await assertMismatchException(s.id, "100", "70.00");
    expect(pay13Pushes()).toHaveLength(1); expect(pushes()).toHaveLength(1);
  });
  it("webhooks stale CONCORRENTES ×3 → exatamente 1 exceção, Sale ABERTA", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await updateSaleItem((await firstItem(s.id)).id, { quantity: 1, unitPrice: 70 } as never);
    const id = (await op(s.id)).asaasPaymentId;
    const rs = await Promise.all([webhook(id, 100), webhook(id, 100), webhook(id, 100)]);
    expect(rs.filter((r) => r.amountMismatch).length).toBe(1);
    await assertMismatchException(s.id, "100", "70.00");
    expect(pay13Pushes()).toHaveLength(1);
  });
});

describe("PAY-13 §13/§14/§15 — initiate: matched PENDING reuso · stale PENDING nega · RECEIVED em conferência nega", () => {
  it("§13 matched PENDING: initiate repetido reusa a mesma cobrança, providerCalls = 0 (QR já salvo)", async () => {
    const s = await mkSale(["100.00"]);
    const a = await initiate(s.id);
    const before = providerCalls();
    const b = await initiate(s.id);
    expect(b.paymentId).toBe(a.paymentId); expect(b.value).toBe(100); expect(b.status).toBe("PENDING");
    expect(providerCalls()).toBe(before);
    expect(await prisma.onlinePayment.count({ where: { saleId: s.id } })).toBe(1);
  });
  it("§14 stale PENDING (100 ≠ 70): initiate NEGA com erro humano, providerCalls = 0 — mesmo trocando de método (nenhum PUT de billingType) e sem devolver QR antigo", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await updateSaleItem((await firstItem(s.id)).id, { quantity: 1, unitPrice: 70 } as never);
    const before = providerCalls();
    await expect(initiate(s.id)).rejects.toThrow(PAY13_STALE_CHARGE_MESSAGE);
    await expect(initiate(s.id, "CREDIT_CARD")).rejects.toBeInstanceOf(StaleChargeError);
    expect(providerCalls()).toBe(before);
    const p = await op(s.id);
    expect(p.status).toBe("PENDING"); expect(D(p.value)).toBe("100"); expect(p.billingType).toBe("PIX");
    expect(await prisma.onlinePayment.count({ where: { saleId: s.id } })).toBe(1);
  });
  it("§14 stale por acréscimo (100 ≠ 130) também nega", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await addSaleItem(s.id, { productId, quantity: 1, unitPrice: 30 } as never);
    await expect(initiate(s.id)).rejects.toBeInstanceOf(StaleChargeError);
  });
  it("§15 RECEIVED com Sale ABERTA (mismatch): initiate NEGA 'em conferência', providerCalls = 0, nunca induz novo pagamento", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await updateSaleItem((await firstItem(s.id)).id, { quantity: 1, unitPrice: 70 } as never);
    await webhook((await op(s.id)).asaasPaymentId, 100);
    const before = providerCalls();
    await expect(initiate(s.id)).rejects.toThrow(PAY13_UNDER_REVIEW_MESSAGE);
    await expect(initiate(s.id, "CREDIT_CARD")).rejects.toBeInstanceOf(PaymentUnderReviewError);
    expect(providerCalls()).toBe(before);
    expect(await prisma.onlinePayment.count({ where: { saleId: s.id } })).toBe(1);
  });
  it("RECEIVED com Sale CONCLUIDA (matched): initiate devolve a cobrança paga (comportamento canônico inalterado)", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await webhook((await op(s.id)).asaasPaymentId, 100);
    const r = await initiate(s.id);
    expect(r.status).toBe("RECEIVED"); expect(r.value).toBe(100);
  });
});

describe("PAY-13b1a (doc 168) — OVERDUE stale deixa de expor QR/valor antigo", () => {
  it("stale OVERDUE alto (100 vs payable 70): initiate NEGA (StaleChargeError), providerCalls 0, QR nao exposto", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id); // ACTIVE PENDING 100 + QR
    await prisma.onlinePayment.update({ where: { saleId: s.id }, data: { status: "OVERDUE" } });
    const it = await firstItem(s.id); await updateSaleItem(it.id, { quantity: 1, unitPrice: 70 } as never); // payable -> 70 (stale)
    const before = providerCalls();
    await expect(initiate(s.id)).rejects.toBeInstanceOf(StaleChargeError);
    await expect(initiate(s.id, "CREDIT_CARD")).rejects.toBeInstanceOf(StaleChargeError);
    expect(providerCalls()).toBe(before); // 0 chamadas ao provedor
    const p = await op(s.id);
    expect(p.status).toBe("OVERDUE"); expect(D(p.value)).toBe("100"); // linha intacta
  });
  it("stale OVERDUE baixo (100 vs payable 130): initiate NEGA", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await prisma.onlinePayment.update({ where: { saleId: s.id }, data: { status: "OVERDUE" } });
    const it = await firstItem(s.id); await updateSaleItem(it.id, { quantity: 1, unitPrice: 130 } as never);
    await expect(initiate(s.id)).rejects.toBeInstanceOf(StaleChargeError);
  });
  it("matched OVERDUE (70 vs payable 70): reuso legitimo — devolve a mesma cobranca (nao regride)", async () => {
    const s = await mkSale(["70.00"]);
    await initiate(s.id);
    await prisma.onlinePayment.update({ where: { saleId: s.id }, data: { status: "OVERDUE" } });
    const r = await initiate(s.id);
    expect(r.status).toBe("OVERDUE"); expect(r.value).toBe(70);
    expect(await prisma.onlinePayment.count({ where: { saleId: s.id } })).toBe(1);
  });
  it("segurança: initiate de stale OVERDUE nunca retorna pixPayload/invoiceUrl (lanca antes)", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await prisma.onlinePayment.update({ where: { saleId: s.id }, data: { status: "OVERDUE" } });
    const it = await firstItem(s.id); await updateSaleItem(it.id, { quantity: 1, unitPrice: 70 } as never);
    let leaked: unknown = null;
    try { leaked = await initiate(s.id); } catch { /* esperado */ }
    expect(leaked).toBeNull(); // nenhum resultado com QR devolvido
  });
});

describe("PAY-13b (OPEN, não corrigido) — terminal OVERDUE/FAILED/CANCELLED sem reemissão", () => {
  it("cobrança OVERDUE existente: initiate devolve a MESMA cobrança antiga (não cria nova, não reseta a linha) — documentado, sem mudança", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await prisma.onlinePayment.update({ where: { saleId: s.id }, data: { status: "OVERDUE" } });
    const before = providerCalls();
    const r = await initiate(s.id);
    expect(providerCalls()).toBe(before);
    expect(r.status).toBe("OVERDUE"); expect(r.value).toBe(100);
    expect(await prisma.onlinePayment.count({ where: { saleId: s.id } })).toBe(1);
  });
});

describe("PAY-13a (OPEN — bloqueado por schema 57) — iniciação concorrente", () => {
  it("sequencial ×2 → 1 chamada de criação (reuso)", async () => {
    const s = await mkSale(["100.00"]);
    const before = asaas.create.mock.calls.length;
    await initiate(s.id); await initiate(s.id);
    expect(asaas.create.mock.calls.length - before).toBe(1);
  });
  it("GREEN (schema58 / doc 155): initiate ×2 CONCORRENTE ×20 → providerCalls = 1 e 1 claim local por venda (era expected fail no doc 149/152)", async () => {
    for (let round = 0; round < 20; round++) {
      const s = await mkSale(["100.00"]);
      const before = asaas.create.mock.calls.length;
      const r = await Promise.allSettled([initiate(s.id), initiate(s.id)]);
      const calls = asaas.create.mock.calls.length - before;
      expect(await prisma.onlinePayment.count({ where: { saleId: s.id } })).toBe(1);
      expect(calls).toBe(1);
      expect(r.filter((x) => x.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
      expect((await op(s.id)).initiationState).toBe("ACTIVE");
    }
  });
});

describe("PAY-13 §23/§24 — corridas: edição × iniciação e edição × webhook (conclusão com valor errado = impossível)", () => {
  it("§23 edição × iniciação (Promise.all ×5): cobrança nasce com 70 (edit antes) ou 100 (stale); se stale, initiate seguinte NEGA e webhook NÃO conclui; nunca CONCLUIDA com value ≠ base", async () => {
    const seen = new Set<string>();
    for (let round = 0; round < 5; round++) {
      const s = await mkSale(["100.00"]);
      const it = await firstItem(s.id);
      const r = await Promise.allSettled([updateSaleItem(it.id, { quantity: 1, unitPrice: 70 } as never), initiate(s.id)]);
      expect(r.every((x) => x.status === "fulfilled")).toBe(true);
      const p = await op(s.id); const b = await base(s.id);
      expect(b.toFixed(2)).toBe("70.00");
      seen.add(D(p.value));
      const stale = !b.eq(p.value);
      if (stale) {
        await expect(initiate(s.id)).rejects.toBeInstanceOf(StaleChargeError);
        expect((await webhook(p.asaasPaymentId, 100)).amountMismatch).toBe("STALE_HIGH");
        expect((await sale(s.id)).status).toBe("ABERTA");
      } else {
        expect((await webhook(p.asaasPaymentId, 70))).toEqual({ processed: true });
        expect((await sale(s.id)).status).toBe("CONCLUIDA");
      }
      const t = await sale(s.id);
      expect(t.status === "CONCLUIDA" && !(await base(s.id)).eq(p.value)).toBe(false);
    }
    console.log(`PAY-13 edit×initiate charges seen: ${[...seen].join(",")}`);
  });
  it("§24 edição × webhook (Promise.all ×5): serialização preservada (sem meio-termo) E conclusão com valor errado impossível — ou edição negada (CONCLUIDA a 100) ou edição ok + exceção (ABERTA a 70)", async () => {
    for (let round = 0; round < 5; round++) {
      vi.mocked(sendPushToAllUsers).mockClear();
      const s = await mkSale(["100.00"]);
      await initiate(s.id);
      const it = await firstItem(s.id);
      const p0 = await op(s.id);
      const r = await Promise.allSettled([updateSaleItem(it.id, { quantity: 1, unitPrice: 70 } as never), webhook(p0.asaasPaymentId, 100)]);
      const t = await sale(s.id); const p = await op(s.id);
      expect(p.status).toBe("RECEIVED");
      const editOk = r[0].status === "fulfilled";
      if (editOk) {
        expect(t.status).toBe("ABERTA"); expect(D(t.totalRevenue)).toBe("70");
        expect((r[1] as PromiseFulfilledResult<{ amountMismatch?: string }>).value.amountMismatch).toBe("STALE_HIGH");
        expect(pay13Pushes()).toHaveLength(1);
      } else {
        expect(t.status).toBe("CONCLUIDA"); expect(D(t.totalRevenue)).toBe("100");
        expect(String((r[0] as PromiseRejectedResult).reason?.message)).toMatch(/não pode ser editada/);
        expect(pay13Pushes()).toHaveLength(0);
      }
      expect(t.status === "CONCLUIDA" && !(await base(s.id)).eq(p.value)).toBe(false);
    }
  });
});

describe("PAY-13 §25 — DATA-033: cap manual inalterado; provedor não cria SalePayment", () => {
  it("cobrança PENDING 100, base 70: pagamento manual de 100 continua NEGADO pelo cap; webhook stale não cria SalePayment", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await updateSaleItem((await firstItem(s.id)).id, { quantity: 1, unitPrice: 70 } as never);
    await expect(addSalePayment(s.id, { method: "PIX", amount: 100 } as never)).rejects.toThrow(/saldo restante de R\$ 70,00/);
    await webhook((await op(s.id)).asaasPaymentId, 100);
    expect(await salePayments(s.id)).toBe(0);
  });
});
