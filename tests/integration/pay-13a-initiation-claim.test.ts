import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
// PAY-13a (schema58, doc 155) — claim durável de iniciação: TX1 (lock Sale + claim) → HTTP (sem tx) → TX2 (bind).
// Prisma REAL (staging, schema 58); Asaas MOCKADO com controle por teste (ok / 4xx definitivo / timeout / 5xx).
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
});
const asaas = vi.hoisted(() => ({ create: vi.fn(), list: vi.fn(), qr: vi.fn(), updateBilling: vi.fn(), seq: 0 }));
vi.mock("@/server/services/asaas.service", () => ({
  mapAsaasStatus: (s: string) => s.toUpperCase(),
  isAsaasConfigured: () => true,
  createAsaasCustomer: vi.fn().mockResolvedValue({ ok: true, id: "cus_test" }),
  createAsaasPayment: asaas.create,
  listAsaasPaymentsByExternalReference: asaas.list,
  getAsaasPixQrCode: asaas.qr,
  payAsaasPaymentWithCreditCard: vi.fn(),
  updateAsaasCustomer: vi.fn().mockResolvedValue({ ok: true }),
  updateAsaasPaymentBillingType: asaas.updateBilling,
  getAsaasPayment: vi.fn(),
}));
vi.mock("@/server/services/raffle.service", () => ({ confirmRaffleEntriesFromPayment: vi.fn(), releasePendingRaffleEntries: vi.fn() }));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn().mockResolvedValue({ ok: true }) }));
vi.mock("@/server/services/push.service", () => ({ sendPushToAllUsers: vi.fn().mockResolvedValue(undefined), isPushConfigured: () => true }));

import { prisma } from "@/lib/prisma";
import { updateSaleItem } from "@/server/services/sales.service";
import {
  initiateOnlinePayment,
  handlePaymentWebhook,
  ChargeCreatingError,
  ChargeReconcileError,
  StaleChargeError,
  PaymentUnderReviewError,
  CLAIM_IN_FLIGHT_GRACE_MS,
  InitiationDisabledError,
} from "@/server/services/payment.service";
import { sendPushToAllUsers } from "@/server/services/push.service";

const PFX = "pay13a-";
let productId = "", customerId = "";
let n = 0;
const D = (v: unknown) => String(v);
const okCreate = () => asaas.create.mockImplementation(async (input: { value: number; externalReference?: string }) => ({ ok: true, payment: { id: `pay_${PFX}${++asaas.seq}`, status: "PENDING", value: input.value, billingType: "PIX", invoiceUrl: null, dueDate: new Date().toISOString(), externalReference: input.externalReference } }));
// DEFINITE_NO_CREATE = 400/401 com `errors[]` estruturado do Asaas (evidência positiva de recusa antes de criar).
const definiteCreate = () => asaas.create.mockResolvedValue({ ok: false, kind: "DEFINITE_NO_CREATE", status: 400, code: "invalid_value", error: "O valor da cobrança é inválido" });
const ambiguousCreate = (msg = "The operation was aborted due to timeout", status = 0, code = "network") => asaas.create.mockResolvedValue({ ok: false, kind: "AMBIGUOUS", status, code, error: msg });
const listNone = () => asaas.list.mockResolvedValue({ ok: true, payments: [] });
const listOne = (id = `pay_${PFX}recovered`, extra: Record<string, unknown> = {}) => asaas.list.mockResolvedValue({ ok: true, payments: [{ id, status: "PENDING", value: 100, billingType: "PIX", dueDate: "", ...extra }] });
const listMany = () => asaas.list.mockResolvedValue({ ok: true, payments: [{ id: "pay_a", status: "PENDING", value: 100, billingType: "PIX", dueDate: "" }, { id: "pay_b", status: "PENDING", value: 100, billingType: "PIX", dueDate: "" }] });
const posts = () => asaas.create.mock.calls.length;
const gets = () => asaas.list.mock.calls.length;

async function mkSale(unitPrices: string[] = ["100.00"]) {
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
const firstItem = (saleId: string) => prisma.saleItem.findFirstOrThrow({ where: { saleId }, orderBy: { createdAt: "asc" } });
const age = (saleId: string, ms: number) => prisma.onlinePayment.update({ where: { saleId }, data: { claimedAt: new Date(Date.now() - ms) } });
const webhook = (asaasId: string, value: number, status = "RECEIVED") => handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasId, status, value } });

beforeAll(async () => {
  await prisma.settings.upsert({ where: { id: 1 }, update: { asaasEnabled: true }, create: { id: 1, asaasEnabled: true } });
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "10.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: "5514900000338", loyaltyPoints: 0, asaasCustomerId: "cus_test" } as never, select: { id: true } })).id;
});
beforeEach(() => {
  asaas.create.mockReset(); asaas.list.mockReset(); asaas.qr.mockReset(); asaas.updateBilling.mockReset();
  okCreate(); listNone();
  asaas.qr.mockResolvedValue({ ok: true, qr: { payload: "pix-payload", encodedImage: "img" } });
  asaas.updateBilling.mockResolvedValue({ ok: true, payment: { id: "x", status: "PENDING", value: 0, billingType: "PIX", dueDate: "" } });
  vi.mocked(sendPushToAllUsers).mockClear();
});
afterAll(async () => {
  const ids = (await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((s) => s.id);
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { onlinePaymentId: { not: null } } }).catch(() => {}); // R1: SP provider antes de OnlinePayment (FK RESTRICT).
  await prisma.onlinePayment.deleteMany({ where: { OR: [{ saleId: { in: ids } }, { customerId }] } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { OR: [{ saleId: { in: ids } }, { customerId }] } }).catch(() => {});
  await prisma.stockMovement.deleteMany({ where: { referenceType: "SALE", referenceId: { in: ids } } }).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => {});
  await prisma.$disconnect();
});

describe("PAY-13a §TX1/§HTTP/§TX2 — claim durável antes do HTTP", () => {
  it("happy path: claim CLAIMED com asaasPaymentId NULL e externalReference = id ANTES do POST; POST recebe externalReference = id; TX2 → ACTIVE com providerBoundAt", async () => {
    const s = await mkSale();
    let seenDuringPost: { asaasPaymentId: string | null; initiationState: string; externalReference: string | null } | null = null;
    asaas.create.mockImplementation(async (input: { value: number; externalReference?: string }) => {
      const row = await prisma.onlinePayment.findUniqueOrThrow({ where: { saleId: s.id } });
      seenDuringPost = { asaasPaymentId: row.asaasPaymentId, initiationState: row.initiationState, externalReference: row.externalReference };
      return { ok: true, payment: { id: `pay_${PFX}${++asaas.seq}`, status: "PENDING", value: input.value, billingType: "PIX", invoiceUrl: null, dueDate: "", externalReference: input.externalReference } };
    });
    const r = await initiate(s.id);
    const p = await op(s.id);
    expect(seenDuringPost).toEqual({ asaasPaymentId: null, initiationState: "CLAIMED", externalReference: p.id });
    expect((asaas.create.mock.calls[0][0] as { externalReference: string }).externalReference).toBe(p.id);
    expect((asaas.create.mock.calls[0][0] as { value: number }).value).toBe(100);
    expect(p.initiationState).toBe("ACTIVE"); expect(p.asaasPaymentId).toMatch(/^pay_/); expect(p.providerBoundAt).not.toBeNull();
    expect(D(p.value)).toBe("100"); expect(p.status).toBe("PENDING"); expect(r.paymentId).toBe(p.id); expect(r.pixPayload).toBe("pix-payload");
    expect(posts()).toBe(1);
  });
  it("CHECK do banco: create ACTIVE sem asaasPaymentId é rejeitado (ACTIVE ⇒ id); CLAIMED sem id é aceito", async () => {
    const s = await mkSale();
    await expect(prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasCustomerId: "cus_test", billingType: "PIX", value: "10.00", dueDate: new Date(), initiationState: "ACTIVE" } })).rejects.toThrow(/active_has_provider_id|check constraint/i);
    const c = await prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasCustomerId: "cus_test", billingType: "PIX", value: "10.00", dueDate: new Date(), initiationState: "CLAIMED" } });
    expect(c.asaasPaymentId).toBeNull();
  });
});

describe("PAY-13a §CONCURRENT — initiate A || B ×20: 1 claim, 1 POST", () => {
  it("×20 rodadas: claims locais = 1, POST = 1 por venda; o perdedor devolve CHARGE_CREATING ou a cobrança canônica (nunca 2º POST)", async () => {
    const outcomes = { bound: 0, creating: 0, other: 0 };
    for (let round = 0; round < 20; round++) {
      const s = await mkSale();
      const before = posts();
      const r = await Promise.allSettled([initiate(s.id), initiate(s.id)]);
      expect(posts() - before).toBe(1);
      expect(await prisma.onlinePayment.count({ where: { saleId: s.id } })).toBe(1);
      const p = await op(s.id);
      expect(p.initiationState).toBe("ACTIVE");
      for (const x of r) {
        if (x.status === "fulfilled") { expect(x.value.paymentId).toBe(p.id); outcomes.bound++; }
        else if (x.reason instanceof ChargeCreatingError) outcomes.creating++;
        else { outcomes.other++; console.log("unexpected:", String(x.reason?.message)); }
      }
    }
    console.log(`PAY-13a ×20: fulfilled=${outcomes.bound} creating=${outcomes.creating} other=${outcomes.other}`);
    expect(outcomes.other).toBe(0);
    expect(outcomes.bound).toBeGreaterThanOrEqual(20);
  });
  it("×10 com 3 concorrentes: ainda 1 POST", async () => {
    for (let round = 0; round < 10; round++) {
      const s = await mkSale();
      const before = posts();
      const r = await Promise.allSettled([initiate(s.id), initiate(s.id), initiate(s.id)]);
      expect(posts() - before).toBe(1);
      expect(r.every((x) => x.status === "fulfilled" || x.reason instanceof ChargeCreatingError)).toBe(true);
    }
  });
});

describe("PAY-13a §DEFINITE / §AMBIGUOUS / §RECOVERY", () => {
  it("4xx definitivo com corpo → FAILED_BEFORE_CREATE (claim preservada, asaasPaymentId NULL, initiationError gravado); erro humano; retry permitido: mesma linha volta a CLAIMED e POSTa de novo (2 POSTs no total)", async () => {
    const s = await mkSale();
    definiteCreate();
    await expect(initiate(s.id)).rejects.toThrow(/Falha no Asaas: O valor da cobrança é inválido/);
    let p = await op(s.id);
    expect(p.initiationState).toBe("FAILED_BEFORE_CREATE"); expect(p.asaasPaymentId).toBeNull(); expect(p.initiationError).toMatch(/DEFINITE_NO_CREATE 400 invalid_value/);
    const firstId = p.id; const firstRef = p.externalReference;
    okCreate();
    const r = await initiate(s.id);
    p = await op(s.id);
    expect(p.id).toBe(firstId); expect(p.externalReference).toBe(firstRef); expect(p.initiationState).toBe("ACTIVE"); expect(p.initiationError).toBeNull();
    expect(r.paymentId).toBe(firstId); expect(posts()).toBe(2);
    expect(await prisma.onlinePayment.count({ where: { saleId: s.id } })).toBe(1);
  });
  it("timeout (AMBIGUOUS, status 0) → RECONCILE_REQUIRED + exceção admin 1×; novo initiate NÃO POSTa (recovery GET 0 dentro da janela → CHARGE_RECONCILE)", async () => {
    const s = await mkSale();
    ambiguousCreate();
    await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    let p = await op(s.id);
    expect(p.initiationState).toBe("RECONCILE_REQUIRED"); expect(p.asaasPaymentId).toBeNull(); expect(p.initiationError).toMatch(/AMBIGUOUS 0 network/);
    expect(vi.mocked(sendPushToAllUsers)).toHaveBeenCalledTimes(1);
    okCreate(); listNone();
    await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    expect(posts()).toBe(1); expect(gets()).toBe(1);
    p = await op(s.id); expect(p.initiationState).toBe("RECONCILE_REQUIRED");
  });
  it("connection reset e 5xx também são AMBIGUOUS → RECONCILE_REQUIRED, sem novo POST", async () => {
    for (const [msg, status] of [["fetch failed: ECONNRESET", 0], ["HTTP 502", 502]] as const) {
      const s = await mkSale();
      ambiguousCreate(msg, status);
      await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
      const p = await op(s.id);
      expect(p.initiationState).toBe("RECONCILE_REQUIRED"); expect(p.initiationError).toContain(msg);
      okCreate();
      await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    }
    expect(posts()).toBe(2); // 1 por venda, nenhum retry
  });
  it("recovery 1 match (ambíguo, mas o provedor criou) → bind tardio ACTIVE com o id devolvido, POST = 0 no recovery", async () => {
    const s = await mkSale();
    ambiguousCreate();
    await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    const before = posts();
    listOne(`pay_${PFX}late`);
    const r = await initiate(s.id);
    const p = await op(s.id);
    expect(p.initiationState).toBe("ACTIVE"); expect(p.asaasPaymentId).toBe(`pay_${PFX}late`); expect(p.providerBoundAt).not.toBeNull();
    expect(r.paymentId).toBe(p.id); expect(posts()).toBe(before); expect(gets()).toBe(1);
    expect((asaas.list.mock.calls[0][0] as string)).toBe(p.externalReference);
  });
  it("recovery >1 matches → RECONCILE_REQUIRED permanece, exceção admin, CHARGE_RECONCILE, POST = 0", async () => {
    const s = await mkSale();
    ambiguousCreate();
    await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    vi.mocked(sendPushToAllUsers).mockClear();
    listMany(); okCreate();
    await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    const p = await op(s.id);
    expect(p.initiationState).toBe("RECONCILE_REQUIRED"); expect(p.initiationError).toMatch(/RECOVERY: 2 cobranças/);
    expect(vi.mocked(sendPushToAllUsers)).toHaveBeenCalledTimes(1); expect(posts()).toBe(1);
  });
  it("recovery 0 matches (R1, fail-closed): permanece RECONCILE_REQUIRED para sempre — initiate repetido ×5 nunca POSTa (providerCalls = 1), mesmo com claim envelhecida", async () => {
    const s = await mkSale();
    ambiguousCreate();
    await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    okCreate(); listNone();
    for (let i = 0; i < 5; i++) {
      await age(s.id, (i + 1) * 60 * 60_000); // 1h, 2h, … — tempo nenhum libera
      await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
      const p = await op(s.id);
      expect(p.initiationState).toBe("RECONCILE_REQUIRED"); expect(p.asaasPaymentId).toBeNull();
      expect(p.initiationError).toMatch(/inexistência NÃO provada; POST bloqueado/);
    }
    expect(posts()).toBe(1); expect(gets()).toBe(5);
    expect(await prisma.onlinePayment.count({ where: { saleId: s.id } })).toBe(1);
  });
  it("429 / 403 / 409 / 422 / 500 / corpo desconhecido chegam como AMBIGUOUS → RECONCILE_REQUIRED, nunca FAILED_BEFORE_CREATE, POST 1 cada", async () => {
    const cases: Array<[number, string | undefined, string]> = [[429, undefined, "HTTP 429"], [403, undefined, "Request not authorized"], [409, undefined, "HTTP 409"], [422, "invalid_action", "Unprocessable"], [500, undefined, "HTTP 500"], [200, undefined, "corpo inesperado"]];
    for (const [status, code, msg] of cases) {
      const s = await mkSale();
      ambiguousCreate(msg, status, code);
      await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
      const p = await op(s.id);
      expect(p.initiationState).toBe("RECONCILE_REQUIRED"); expect(p.initiationError).toMatch(new RegExp(`AMBIGUOUS ${status}`));
      okCreate(); listNone();
      await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    }
    expect(posts()).toBe(6);
  });
  it("recovery: cobrança removida no provedor (deleted) não conta como match", async () => {
    const s = await mkSale();
    ambiguousCreate();
    await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    okCreate(); listOne("pay_deleted", { deleted: true });
    await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    expect((await op(s.id)).initiationState).toBe("RECONCILE_REQUIRED"); expect(posts()).toBe(1);
  });
  it("GET de recovery falha (rede) → nada muda, nunca POSTa", async () => {
    const s = await mkSale();
    ambiguousCreate();
    await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    okCreate(); asaas.list.mockResolvedValue({ ok: false, kind: "AMBIGUOUS", error: "timeout" });
    await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    expect(posts()).toBe(1); expect((await op(s.id)).initiationState).toBe("RECONCILE_REQUIRED");
  });
});

describe("PAY-13a §SUCCESS + TX2 FAILURE (provedor criou, app não persistiu)", () => {
  it("estado equivalente: claim CLAIMED antiga sem id (TX2 nunca aconteceu) → initiate NÃO POSTa; recovery por externalReference → bind tardio ACTIVE", async () => {
    const s = await mkSale();
    // Simula TX1 commitada + POST bem-sucedido + crash antes da TX2: linha CLAIMED com externalReference = id.
    const claim = await prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasCustomerId: "cus_test", billingType: "PIX", value: "100.00", dueDate: new Date(Date.now() + 3600e3), initiationState: "CLAIMED", claimedAt: new Date(Date.now() - CLAIM_IN_FLIGHT_GRACE_MS - 1000) } });
    await prisma.onlinePayment.update({ where: { id: claim.id }, data: { externalReference: claim.id } });
    listOne(`pay_${PFX}orphan`);
    const r = await initiate(s.id);
    const p = await op(s.id);
    expect(posts()).toBe(0); expect(gets()).toBe(1);
    expect(p.initiationState).toBe("ACTIVE"); expect(p.asaasPaymentId).toBe(`pay_${PFX}orphan`); expect(r.paymentId).toBe(claim.id);
  });
  it("claim CLAIMED recente (em voo) → CHARGE_CREATING sem GET nem POST", async () => {
    const s = await mkSale();
    const claim = await prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasCustomerId: "cus_test", billingType: "PIX", value: "100.00", dueDate: new Date(), initiationState: "CLAIMED" } });
    await prisma.onlinePayment.update({ where: { id: claim.id }, data: { externalReference: claim.id } });
    await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeCreatingError);
    expect(posts()).toBe(0); expect(gets()).toBe(0);
  });
  it("claim CLAIMED antiga (TX2 nunca aconteceu) e GET 0 → vira RECONCILE_REQUIRED (exceção admin 1×) e NUNCA re-POSTa, mesmo horas depois; 1 match futuro ainda faz bind tardio", async () => {
    const s = await mkSale();
    const claim = await prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasCustomerId: "cus_test", billingType: "PIX", value: "100.00", dueDate: new Date(), initiationState: "CLAIMED", claimedAt: new Date(Date.now() - CLAIM_IN_FLIGHT_GRACE_MS - 1000) } });
    await prisma.onlinePayment.update({ where: { id: claim.id }, data: { externalReference: claim.id } });
    await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    expect((await op(s.id)).initiationState).toBe("RECONCILE_REQUIRED");
    expect(vi.mocked(sendPushToAllUsers)).toHaveBeenCalledTimes(1);
    await age(s.id, 24 * 60 * 60_000);
    await expect(initiate(s.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    expect(posts()).toBe(0); expect(gets()).toBe(2);
    expect(vi.mocked(sendPushToAllUsers)).toHaveBeenCalledTimes(1); // sem spam nas consultas seguintes
    listOne(`pay_${PFX}late2`);
    const r = await initiate(s.id);
    expect(r.paymentId).toBe(claim.id); expect((await op(s.id)).initiationState).toBe("ACTIVE"); expect(posts()).toBe(0);
  });
});

describe("PAY-13a §KILL SWITCH — Settings.asaasEnabled (server-side)", () => {
  it("asaasEnabled=false: nova iniciação negada (INITIATION_DISABLED, POST 0, 0 claim); reuso de ACTIVE, recovery e webhook continuam; volta ao reativar", async () => {
    const active = await mkSale();
    await initiate(active.id);
    const stuck = await mkSale();
    ambiguousCreate();
    await expect(initiate(stuck.id)).rejects.toBeInstanceOf(ChargeReconcileError);
    okCreate();
    await prisma.settings.update({ where: { id: 1 }, data: { asaasEnabled: false } });
    try {
      const fresh = await mkSale();
      const before = posts();
      await expect(initiate(fresh.id)).rejects.toBeInstanceOf(InitiationDisabledError);
      expect(posts()).toBe(before);
      expect(await prisma.onlinePayment.count({ where: { saleId: fresh.id } })).toBe(0);
      const reuse = await initiate(active.id);
      expect(reuse.paymentId).toBe((await op(active.id)).id);
      listOne(`pay_${PFX}ks`);
      const rec = await initiate(stuck.id);
      expect(rec.paymentId).toBe((await op(stuck.id)).id); expect(posts()).toBe(before);
      expect(await webhook((await op(active.id)).asaasPaymentId!, 100)).toEqual({ processed: true });
    } finally {
      await prisma.settings.update({ where: { id: 1 }, data: { asaasEnabled: true } });
    }
    const again = await mkSale();
    await initiate(again.id);
    expect((await op(again.id)).initiationState).toBe("ACTIVE");
  });
});

describe("PAY-13a §ACTIVE EXISTING — contratos PAY-13 inalterados", () => {
  it("matched PENDING → reuso (POST 0); stale PENDING → STALE_CHARGE (POST 0); RECEIVED com venda ABERTA → UNDER_REVIEW (POST 0)", async () => {
    const s = await mkSale();
    const a = await initiate(s.id);
    const b = await initiate(s.id);
    expect(b.paymentId).toBe(a.paymentId); expect(posts()).toBe(1);
    await updateSaleItem((await firstItem(s.id)).id, { quantity: 1, unitPrice: 70 } as never);
    await expect(initiate(s.id)).rejects.toBeInstanceOf(StaleChargeError);
    await expect(initiate(s.id, "CREDIT_CARD")).rejects.toBeInstanceOf(StaleChargeError);
    const r = await webhook((await op(s.id)).asaasPaymentId!, 100);
    expect(r.amountMismatch).toBe("STALE_HIGH");
    await expect(initiate(s.id)).rejects.toBeInstanceOf(PaymentUnderReviewError);
    expect(posts()).toBe(1); expect(asaas.updateBilling).not.toHaveBeenCalled();
  });
  it("webhook: matched → conclui (DATA-006/PAY-13 iguais); tentativa CLAIMED nunca é encontrada por id do provedor", async () => {
    const s = await mkSale();
    await initiate(s.id);
    const p = await op(s.id);
    expect((await webhook(p.asaasPaymentId!, 100))).toEqual({ processed: true });
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("CONCLUIDA");
    const s2 = await mkSale();
    const claim = await prisma.onlinePayment.create({ data: { saleId: s2.id, customerId, asaasCustomerId: "cus_test", billingType: "PIX", value: "100.00", dueDate: new Date(), initiationState: "CLAIMED" } });
    expect(await handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: claim.id, status: "RECEIVED", value: 100 } })).toEqual({ processed: false, reason: "Payment não encontrado localmente" });
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: s2.id } })).status).toBe("ABERTA");
  });
  it("backfill-equivalente (linha histórica com id, default ACTIVE): reuso e webhook funcionam como antes do schema58", async () => {
    const s = await mkSale();
    const legacy = await prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasCustomerId: "cus_test", asaasPaymentId: `pay_${PFX}legacy`, billingType: "PIX", value: "100.00", dueDate: new Date(Date.now() + 3600e3), pixPayload: "legacy-pix", externalReference: s.id } });
    expect(legacy.initiationState).toBe("ACTIVE"); expect(legacy.externalReference).toBe(s.id);
    const r = await initiate(s.id);
    expect(r.paymentId).toBe(legacy.id); expect(r.pixPayload).toBe("legacy-pix"); expect(posts()).toBe(0);
    expect(await webhook(`pay_${PFX}legacy`, 100)).toEqual({ processed: true });
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("CONCLUIDA");
  });
});
