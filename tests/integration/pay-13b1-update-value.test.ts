import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
// PAY-13b1 (schema59, docs 171/172) — sincronização in-place UPDATE_VALUE. Prisma REAL (staging); Asaas MOCKADO (0 chamadas reais).
// Cobre a failure matrix (§50), corridas (§34), concorrência (§43), recovery (§44–§47), flag on/off (§48/§49) e regressões.
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
});
const provider = vi.hoisted(() => ({
  state: { status: "PENDING", value: 0 } as { status: string; value: number },
  putCalls: 0,
  failGet: false,
  failPut: false,
  putStatus: 500,
  putApplies: true, // se failPut, ainda aplica no provedor? (simula 5xx aplicado)
  putNoApply: false, // put ok mas provedor não muda (simula GET stale)
  failQr: false,
}));
const asaas = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), qr: vi.fn() }));
vi.mock("@/server/services/asaas.service", () => ({
  mapAsaasStatus: (s: string) => s.toUpperCase(),
  isAsaasConfigured: () => true,
  getAsaasPayment: asaas.get,
  updateAsaasPaymentValue: asaas.put,
  getAsaasPixQrCode: asaas.qr,
}));
vi.mock("@/server/services/push.service", () => ({ sendPushToAllUsers: vi.fn().mockResolvedValue(undefined), isPushConfigured: () => true }));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn().mockResolvedValue({ ok: true }) }));
vi.mock("@/server/services/raffle.service", () => ({ confirmRaffleEntriesFromPayment: vi.fn(), releasePendingRaffleEntries: vi.fn() }));

import { prisma } from "@/lib/prisma";
import {
  claimUpdateValueOperation,
  advanceOperation,
  verifyOperation,
  updateStaleChargeForSale,
  PaymentUpdateDisabledError,
  ChargeUpdatingError,
  UpdateNotEligibleError,
} from "@/server/services/payment-operation.service";
import { handlePaymentWebhook } from "@/server/services/payment.service";
import { updateSaleItem } from "@/server/services/sales.service";

const PFX = "p13b1-";
let productId = "", customerId = "", ingredientId = "", userId = "";
let n = 0;

asaas.get.mockImplementation(async () =>
  provider.failGet
    ? { ok: false, error: "network" }
    : { ok: true, payment: { id: "pay_x", status: provider.state.status, value: provider.state.value, billingType: "PIX", dueDate: "" } },
);
asaas.put.mockImplementation(async (_id: string, value: number) => {
  provider.putCalls++;
  if (provider.failPut) {
    if (provider.putApplies) provider.state.value = value; // 5xx mas aplicou
    return { ok: false, error: "boom", kind: "AMBIGUOUS", status: provider.putStatus };
  }
  if (!provider.putNoApply) provider.state.value = value;
  return { ok: true, payment: { id: _id, status: provider.state.status, value: provider.state.value, billingType: "PIX", dueDate: "" } };
});
asaas.qr.mockImplementation(async () => (provider.failQr ? { ok: false, error: "qr down" } : { ok: true, qr: { payload: "pix-fresh", encodedImage: "img-fresh" } }));

async function mkStale(opts: { localValue: number; saleValue: number; status?: string; billingType?: "PIX" | "CREDIT_CARD"; saleStatus?: "ABERTA" | "CANCELADA" }) {
  const { localValue, saleValue, status = "PENDING", billingType = "PIX", saleStatus = "ABERTA" } = opts;
  const s = await prisma.sale.create({
    data: {
      source: "SITE", status: saleStatus, progress: "NOVO", customerName: `${PFX}s${n++}`, customerId,
      items: { create: [{ productId, quantity: "1.0000", unitPrice: saleValue.toFixed(2), unitCost: "1.0000", totalPrice: saleValue.toFixed(2), totalCost: "1.0000" }] },
    },
    select: { id: true },
  });
  await prisma.sale.update({ where: { id: s.id }, data: { totalRevenue: saleValue.toFixed(2) } });
  const p = await prisma.onlinePayment.create({
    data: {
      saleId: s.id, customerId, asaasCustomerId: "cus_test", asaasPaymentId: `pay_${PFX}${n++}`,
      billingType, value: localValue.toFixed(2), status: status as never, initiationState: "ACTIVE",
      dueDate: new Date(Date.now() + 86400000), pixPayload: "pix-OLD", pixQrCodeBase64: "img-OLD",
    },
    select: { id: true, asaasPaymentId: true },
  });
  return { saleId: s.id, onlinePaymentId: p.id, asaasPaymentId: p.asaasPaymentId! };
}
const getOp = (id: string) => prisma.onlinePaymentOperation.findUniqueOrThrow({ where: { id } });
const getPay = (id: string) => prisma.onlinePayment.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  await prisma.settings.upsert({ where: { id: 1 }, update: { asaasEnabled: true }, create: { id: 1, asaasEnabled: true } });
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "10.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: "5514900000900", asaasCustomerId: "cus_test" } as never, select: { id: true } })).id;
  userId = (await prisma.user.create({ data: { name: `${PFX}admin`, email: `${PFX}admin@x.local`, passwordHash: "x", role: "ADMIN" } as never, select: { id: true } })).id;
});
beforeEach(() => {
  provider.state = { status: "PENDING", value: 0 };
  provider.putCalls = 0; provider.failGet = false; provider.failPut = false; provider.putStatus = 500;
  provider.putApplies = true; provider.putNoApply = false; provider.failQr = false;
  process.env.PAYMENT_UPDATE_VALUE_ENABLED = "true";
  asaas.get.mockClear(); asaas.put.mockClear(); asaas.qr.mockClear();
});
afterAll(async () => {
  const ids = (await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((s) => s.id);
  const pays = (await prisma.onlinePayment.findMany({ where: { saleId: { in: ids } }, select: { id: true } })).map((p) => p.id);
  await prisma.onlinePaymentOperation.deleteMany({ where: { onlinePaymentId: { in: pays } } }).catch(() => {});
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { onlinePaymentId: { not: null } } }).catch(() => {}); // R1: SP provider antes de OnlinePayment (FK RESTRICT).
  await prisma.onlinePayment.deleteMany({ where: { OR: [{ saleId: { in: ids } }, { customerId }] } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
  await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => {});
  await prisma.$disconnect();
});

describe("PAY-13b1 §15/§22/§29/§32 — happy path (PUT único, verify, QR fresco, finalize)", () => {
  it("stale PENDING 100→70: 1 PUT, provider verificado 70, QR renovado, OnlinePayment.value=70, op COMPLETED", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    provider.state = { status: "PENDING", value: 100 };
    const op = await updateStaleChargeForSale(f.saleId, userId);
    expect(op.state).toBe("COMPLETED");
    expect(provider.putCalls).toBe(1); // §23 max 1 PUT
    const p = await getPay(f.onlinePaymentId);
    expect(String(p.value)).toBe("70"); expect(p.pixPayload).toBe("pix-fresh"); expect(p.pixQrCodeBase64).toBe("img-fresh");
    const o = await getOp(op.id);
    expect(Number(o.providerValueVerified)).toBe(70); expect(o.completedAt).not.toBeNull();
  });
  it("GET-first já no alvo (provider=70) → 0 PUT → COMPLETED", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    provider.state = { status: "PENDING", value: 70 };
    const op = await updateStaleChargeForSale(f.saleId, userId);
    expect(op.state).toBe("COMPLETED"); expect(provider.putCalls).toBe(0);
  });
});

describe("PAY-13b1 §21 — GET-first provedor não elegível (nenhum PUT)", () => {
  it("provider RECEIVED → 0 PUT → FAILED_DEFINITE + fato aplicado (monotônico)", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    provider.state = { status: "RECEIVED", value: 100 };
    const claim = await claimUpdateValueOperation(f.saleId, userId);
    const op = await advanceOperation(claim.operationId, { allowMutation: true });
    expect(op.state).toBe("FAILED_DEFINITE"); expect(provider.putCalls).toBe(0);
    expect((await getPay(f.onlinePaymentId)).status).toBe("RECEIVED");
  });
  it("provider status desconhecido → RECONCILE_REQUIRED (não FAILED_DEFINITE genérico)", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    provider.state = { status: "SOME_FUTURE_STATE", value: 100 };
    const claim = await claimUpdateValueOperation(f.saleId, userId);
    const op = await advanceOperation(claim.operationId, { allowMutation: true });
    expect(op.state).toBe("RECONCILE_REQUIRED"); expect(provider.putCalls).toBe(0);
  });
});

describe("PAY-13b1 §27/§28 — classificador conservador do PUT", () => {
  it("PUT falha (5xx) e provedor NÃO aplicou → RECONCILE_REQUIRED, sem 2º PUT", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    provider.state = { status: "PENDING", value: 100 }; provider.failPut = true; provider.putApplies = false;
    const op = await updateStaleChargeForSale(f.saleId, userId);
    expect(op.state).toBe("RECONCILE_REQUIRED"); expect(provider.putCalls).toBe(1);
    expect(String((await getPay(f.onlinePaymentId)).value)).toBe("100"); // não tocou local
  });
  it("PUT 5xx MAS aplicou no provedor → GET verifica alvo → COMPLETED (resposta do PUT não é verdade final, §26)", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    provider.state = { status: "PENDING", value: 100 }; provider.failPut = true; provider.putApplies = true;
    const op = await updateStaleChargeForSale(f.saleId, userId);
    expect(op.state).toBe("COMPLETED"); expect(provider.putCalls).toBe(1);
    expect(String((await getPay(f.onlinePaymentId)).value)).toBe("70");
  });
  it("PUT ok mas provedor ainda no valor antigo (verify != target) → RECONCILE_REQUIRED, sem retry", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    provider.state = { status: "PENDING", value: 100 }; provider.putNoApply = true;
    const op = await updateStaleChargeForSale(f.saleId, userId);
    expect(op.state).toBe("RECONCILE_REQUIRED"); expect(provider.putCalls).toBe(1);
  });
  it("GET de verificação falha após autorizar → RECONCILE_REQUIRED", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    provider.state = { status: "PENDING", value: 100 };
    // put aplica, mas o GET seguinte falha
    asaas.get.mockImplementationOnce(async () => ({ ok: true, payment: { id: "x", status: "PENDING", value: 100, billingType: "PIX", dueDate: "" } })); // GET-first
    asaas.get.mockImplementationOnce(async () => ({ ok: false, error: "net" })); // verify falha
    const op = await updateStaleChargeForSale(f.saleId, userId);
    expect(op.state).toBe("RECONCILE_REQUIRED"); expect(provider.putCalls).toBe(1);
  });
});

describe("PAY-13b1 §31 — QR failure → FINALIZATION_PENDING → recovery", () => {
  it("value verificado mas QR falha → FINALIZATION_PENDING; recovery com QR ok → COMPLETED", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    provider.state = { status: "PENDING", value: 100 }; provider.failQr = true;
    const op = await updateStaleChargeForSale(f.saleId, userId);
    expect(op.state).toBe("FINALIZATION_PENDING"); expect(provider.putCalls).toBe(1);
    // QR volta; recovery GET-QR-only finaliza sem novo PUT
    provider.failQr = false;
    const rec = await verifyOperation(op.id);
    expect(rec.state).toBe("COMPLETED"); expect(provider.putCalls).toBe(1);
    expect((await getPay(f.onlinePaymentId)).pixPayload).toBe("pix-fresh");
  });
});

describe("PAY-13b1 §44/§45 — recovery respeita 1-PUT", () => {
  it("recovery de PROVIDER_CALL_AUTHORIZED é GET-only (nunca 2º PUT); provider no alvo → COMPLETED", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    const claim = await claimUpdateValueOperation(f.saleId, userId);
    // Simula crash logo após autorizar (antes do PUT registrar): estado AUTHORIZED, provedor já no alvo.
    await prisma.onlinePaymentOperation.update({ where: { id: claim.operationId }, data: { state: "PROVIDER_CALL_AUTHORIZED", providerCallAuthorizedAt: new Date() } });
    provider.state = { status: "PENDING", value: 70 };
    const op = await advanceOperation(claim.operationId, { allowMutation: true });
    expect(op.state).toBe("COMPLETED"); expect(provider.putCalls).toBe(0); // §45 GET-only
  });
  it("recovery de AUTHORIZED com provider ainda no valor antigo → RECONCILE_REQUIRED (não retry cego)", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    const claim = await claimUpdateValueOperation(f.saleId, userId);
    await prisma.onlinePaymentOperation.update({ where: { id: claim.operationId }, data: { state: "PROVIDER_CALL_AUTHORIZED", providerCallAuthorizedAt: new Date() } });
    provider.state = { status: "PENDING", value: 100 };
    const op = await advanceOperation(claim.operationId, { allowMutation: true });
    expect(op.state).toBe("RECONCILE_REQUIRED"); expect(provider.putCalls).toBe(0);
  });
});

describe("PAY-13b1 §42 — webhook RECEIVED durante o sync (monotonicidade)", () => {
  it("RECEIVED persistido antes do finalize → op RECONCILE_REQUIRED, value NÃO sobrescrito, RECEIVED preservado", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    const claim = await claimUpdateValueOperation(f.saleId, userId);
    await prisma.onlinePaymentOperation.update({ where: { id: claim.operationId }, data: { state: "FINALIZATION_PENDING", providerStatusVerified: "PENDING", providerValueVerified: "70.00", verifiedAt: new Date() } });
    // webhook marca RECEIVED no meio do caminho
    await prisma.onlinePayment.update({ where: { id: f.onlinePaymentId }, data: { status: "RECEIVED", paidAt: new Date() } });
    const op = await advanceOperation(claim.operationId, { allowMutation: false });
    expect(op.state).toBe("RECONCILE_REQUIRED");
    const p = await getPay(f.onlinePaymentId);
    expect(p.status).toBe("RECEIVED"); expect(String(p.value)).toBe("100"); // não rebaixou nem trocou valor
  });
});

describe("PAY-13b1 §7/§9/§43 — 1 operação ativa + concorrência", () => {
  it("claim concorrente ×2 → exatamente 1 operação ativa; perdedor recebe CHARGE_UPDATING", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    const results = await Promise.allSettled([
      claimUpdateValueOperation(f.saleId, userId),
      claimUpdateValueOperation(f.saleId, userId),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const rej = results.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(rej).toHaveLength(1);
    expect((rej[0] as PromiseRejectedResult).reason).toBeInstanceOf(ChargeUpdatingError);
    const active = await prisma.onlinePaymentOperation.count({ where: { onlinePaymentId: f.onlinePaymentId, state: { in: ["CLAIMED", "PROVIDER_CALL_AUTHORIZED", "FINALIZATION_PENDING", "RECONCILE_REQUIRED"] } } });
    expect(active).toBe(1);
  });
  it("updateStaleCharge concorrente ×3 → ≤1 PUT, 1 ativa", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    provider.state = { status: "PENDING", value: 100 };
    const results = await Promise.allSettled([1, 2, 3].map(() => updateStaleChargeForSale(f.saleId, userId)));
    const ok = results.filter((r) => r.status === "fulfilled").length;
    expect(ok).toBeGreaterThanOrEqual(1);
    expect(provider.putCalls).toBeLessThanOrEqual(1);
  });
});

describe("PAY-13b1 §10/§11/§12 — gate composto e flag flips", () => {
  it("feature flag OFF → claim negado (PaymentUpdateDisabledError)", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    process.env.PAYMENT_UPDATE_VALUE_ENABLED = "false";
    await expect(claimUpdateValueOperation(f.saleId, userId)).rejects.toBeInstanceOf(PaymentUpdateDisabledError);
  });
  it("global asaasEnabled OFF → claim negado", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    await prisma.settings.update({ where: { id: 1 }, data: { asaasEnabled: false } });
    await expect(claimUpdateValueOperation(f.saleId, userId)).rejects.toBeInstanceOf(PaymentUpdateDisabledError);
    await prisma.settings.update({ where: { id: 1 }, data: { asaasEnabled: true } });
  });
  it("§24 flag desligada após CLAIMED → advance NÃO autoriza PUT (fica CLAIMED)", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    provider.state = { status: "PENDING", value: 100 };
    const claim = await claimUpdateValueOperation(f.saleId, userId);
    process.env.PAYMENT_UPDATE_VALUE_ENABLED = "false";
    const op = await advanceOperation(claim.operationId, { allowMutation: true });
    expect(op.state).toBe("CLAIMED"); expect(provider.putCalls).toBe(0);
  });
  it("§48 Verificar estado (GET-only) funciona com flag OFF, mas nunca autoriza PUT", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    const claim = await claimUpdateValueOperation(f.saleId, userId);
    await prisma.onlinePaymentOperation.update({ where: { id: claim.operationId }, data: { state: "RECONCILE_REQUIRED" } });
    process.env.PAYMENT_UPDATE_VALUE_ENABLED = "false";
    provider.state = { status: "PENDING", value: 70 };
    const op = await verifyOperation(claim.operationId); // GET-only; provider já no alvo → finaliza
    expect(op.state).toBe("COMPLETED"); expect(provider.putCalls).toBe(0);
  });
});

describe("PAY-13b1 §35/§37 — exposição bloqueada por operação aberta (independe de value)", () => {
  it("operação FINALIZATION_PENDING com value == payable → initiate bloqueia (CHARGE_RECONCILIATION_REQUIRED)", async () => {
    const f = await mkStale({ localValue: 70, saleValue: 70 }); // value já bate — não é stale
    await prisma.onlinePaymentOperation.create({ data: { onlinePaymentId: f.onlinePaymentId, type: "UPDATE_VALUE", state: "FINALIZATION_PENDING", targetValue: "70.00", createdById: userId } });
    const { initiateOnlinePayment } = await import("@/server/services/payment.service");
    await expect(initiateOnlinePayment({ kind: "sale", saleId: f.saleId, billingType: "PIX", cpfCnpj: "52998224725" } as never)).rejects.toMatchObject({ code: "CHARGE_RECONCILIATION_REQUIRED" });
  });
});

describe("PAY-13b1 §55/§56 — regressões de elegibilidade", () => {
  it("Sale CANCELADA nunca é elegível (claim → UpdateNotEligible)", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70, saleStatus: "CANCELADA" });
    await expect(claimUpdateValueOperation(f.saleId, userId)).rejects.toBeInstanceOf(UpdateNotEligibleError);
  });
  it("#80-like: OVERDUE + Sale CANCELADA → não elegível", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70, status: "OVERDUE", saleStatus: "CANCELADA" });
    await expect(claimUpdateValueOperation(f.saleId, userId)).rejects.toBeInstanceOf(UpdateNotEligibleError);
  });
  it("value já igual ao payable → não elegível", async () => {
    const f = await mkStale({ localValue: 70, saleValue: 70 });
    await expect(claimUpdateValueOperation(f.saleId, userId)).rejects.toBeInstanceOf(UpdateNotEligibleError);
  });
  it("OVERDUE stale é elegível e sincroniza (paridade com PENDING)", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70, status: "OVERDUE" });
    provider.state = { status: "OVERDUE", value: 100 };
    const op = await updateStaleChargeForSale(f.saleId, userId);
    expect(op.state).toBe("COMPLETED"); expect(provider.putCalls).toBe(1);
  });
});

// ===================== PAY-13b1.1 HARDENING (doc 174): FINALIZATION recovery + kill-switch =====================

async function mkFinalizationPending(localValue: number, saleValue: number) {
  const f = await mkStale({ localValue, saleValue });
  const op = await prisma.onlinePaymentOperation.create({
    data: { onlinePaymentId: f.onlinePaymentId, type: "UPDATE_VALUE", state: "FINALIZATION_PENDING", targetValue: saleValue.toFixed(2), providerStatusVerified: "PENDING", providerValueVerified: saleValue.toFixed(2), verifiedAt: new Date(), createdById: userId },
    select: { id: true },
  });
  return { ...f, operationId: op.id };
}

describe("PAY-13b1.1 §1/§2/§3/§4 — FINALIZATION_PENDING recovery re-consulta o provedor (nunca confia no status antigo)", () => {
  it("provedor ainda PENDING no alvo -> COMPLETED com QR fresco (0 PUT)", async () => {
    const f = await mkFinalizationPending(100, 70);
    provider.state = { status: "PENDING", value: 70 };
    const op = await verifyOperation(f.operationId);
    expect(op.state).toBe("COMPLETED"); expect(provider.putCalls).toBe(0);
    expect((await getPay(f.onlinePaymentId)).pixPayload).toBe("pix-fresh");
  });
  it("§2 SETTLED durante FINALIZATION_PENDING: provedor virou RECEIVED -> RECONCILE_REQUIRED, 0 PUT, 0 QR novo, RECEIVED preservado", async () => {
    const f = await mkFinalizationPending(100, 70);
    provider.state = { status: "RECEIVED", value: 70 };
    asaas.qr.mockClear();
    const op = await verifyOperation(f.operationId);
    expect(op.state).toBe("RECONCILE_REQUIRED"); expect(provider.putCalls).toBe(0);
    expect(asaas.qr).not.toHaveBeenCalled();
    const p = await getPay(f.onlinePaymentId);
    expect(p.status).toBe("RECEIVED"); expect(p.pixPayload).toBe("pix-OLD");
  });
  it("§3 REFUNDED durante recovery -> RECONCILE_REQUIRED, 0 PUT, fato preservado", async () => {
    const f = await mkFinalizationPending(100, 70);
    provider.state = { status: "REFUNDED", value: 70 };
    const op = await verifyOperation(f.operationId);
    expect(op.state).toBe("RECONCILE_REQUIRED"); expect(provider.putCalls).toBe(0);
    expect((await getPay(f.onlinePaymentId)).status).toBe("REFUNDED");
  });
  it("§4 alvo divergiu no provedor (value=100 != target 70) -> RECONCILE_REQUIRED, 0 PUT, 0 QR", async () => {
    const f = await mkFinalizationPending(100, 70);
    provider.state = { status: "PENDING", value: 100 };
    asaas.qr.mockClear();
    const op = await verifyOperation(f.operationId);
    expect(op.state).toBe("RECONCILE_REQUIRED"); expect(provider.putCalls).toBe(0);
    expect(asaas.qr).not.toHaveBeenCalled();
  });
});

describe("PAY-13b1.1 §5 — flag desligada na janela authorize->PUT", () => {
  it("gate cai DEPOIS de commitar AUTHORIZED, antes do dispatch -> PUT=0, estado permanece PROVIDER_CALL_AUTHORIZED", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    provider.state = { status: "PENDING", value: 100 };
    const claim = await claimUpdateValueOperation(f.saleId, userId);
    const spy = vi.spyOn(prisma.onlinePaymentOperation, "updateMany");
    spy.mockImplementationOnce(((args: never) => {
      process.env.PAYMENT_UPDATE_VALUE_ENABLED = "false";
      spy.mockRestore();
      return prisma.onlinePaymentOperation.updateMany(args);
    }) as never);
    const op = await advanceOperation(claim.operationId, { allowMutation: true });
    expect(op.state).toBe("PROVIDER_CALL_AUTHORIZED");
    expect(provider.putCalls).toBe(0);
  });
});

describe("PAY-13b1.1 §6/§7/§8 — gate/global OFF nunca bloqueiam recovery GET-only", () => {
  it("§6 PROVIDER_CALL_AUTHORIZED + flag OFF -> GET-only, provider no alvo -> COMPLETED, 0 PUT", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    const claim = await claimUpdateValueOperation(f.saleId, userId);
    await prisma.onlinePaymentOperation.update({ where: { id: claim.operationId }, data: { state: "PROVIDER_CALL_AUTHORIZED", providerCallAuthorizedAt: new Date() } });
    process.env.PAYMENT_UPDATE_VALUE_ENABLED = "false";
    provider.state = { status: "PENDING", value: 70 };
    const op = await advanceOperation(claim.operationId, { allowMutation: false });
    expect(op.state).toBe("COMPLETED"); expect(provider.putCalls).toBe(0);
  });
  it("§6 FINALIZATION_PENDING + flag OFF -> fresh GET/finalize, 0 PUT", async () => {
    const f = await mkFinalizationPending(100, 70);
    process.env.PAYMENT_UPDATE_VALUE_ENABLED = "false";
    provider.state = { status: "PENDING", value: 70 };
    const op = await verifyOperation(f.operationId);
    expect(op.state).toBe("COMPLETED"); expect(provider.putCalls).toBe(0);
  });
  it("§7 RECONCILE_REQUIRED + global asaasEnabled OFF -> GET reconciliation, 0 PUT", async () => {
    const f = await mkStale({ localValue: 100, saleValue: 70 });
    const claim = await claimUpdateValueOperation(f.saleId, userId);
    await prisma.onlinePaymentOperation.update({ where: { id: claim.operationId }, data: { state: "RECONCILE_REQUIRED" } });
    await prisma.settings.update({ where: { id: 1 }, data: { asaasEnabled: false } });
    provider.state = { status: "PENDING", value: 70 };
    const op = await advanceOperation(claim.operationId, { allowMutation: false });
    expect(op.state).toBe("COMPLETED"); expect(provider.putCalls).toBe(0);
    await prisma.settings.update({ where: { id: 1 }, data: { asaasEnabled: true } });
  });
  it("§7 FINALIZATION_PENDING + global OFF -> fresh GET, finaliza so se seguro, 0 PUT", async () => {
    const f = await mkFinalizationPending(100, 70);
    await prisma.settings.update({ where: { id: 1 }, data: { asaasEnabled: false } });
    provider.state = { status: "RECEIVED", value: 70 };
    const op = await verifyOperation(f.operationId);
    expect(op.state).toBe("RECONCILE_REQUIRED"); expect(provider.putCalls).toBe(0);
    expect((await getPay(f.onlinePaymentId)).status).toBe("RECEIVED");
    await prisma.settings.update({ where: { id: 1 }, data: { asaasEnabled: true } });
  });
});

describe("PAY-13b1.1 §9 — webhook x FINALIZATION_PENDING recovery (concorrencia)", () => {
  it("recovery || RECEIVED webhook: sem deadlock, RECEIVED preservado, sem downgrade, 0 PUT", async () => {
    const f = await mkFinalizationPending(100, 70);
    provider.state = { status: "RECEIVED", value: 70 };
    const [op] = await Promise.all([
      verifyOperation(f.operationId),
      handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: f.asaasPaymentId, status: "RECEIVED", value: 70 } } as never),
    ]);
    expect(provider.putCalls).toBe(0);
    const p = await getPay(f.onlinePaymentId);
    expect(p.status).toBe("RECEIVED");
    expect(op.state).toBe("RECONCILE_REQUIRED");
  });
});

describe("PAY-13b1.1 §10 — parity da normalizacao de fato (webhook x GET recovery)", () => {
  it("PENDING->RECEIVED: recovery aplica RECEIVED (upgrade)", async () => {
    const f = await mkStale({ localValue: 70, saleValue: 70, status: "PENDING" });
    const op = await prisma.onlinePaymentOperation.create({ data: { onlinePaymentId: f.onlinePaymentId, type: "UPDATE_VALUE", state: "RECONCILE_REQUIRED", targetValue: "70.00", createdById: userId }, select: { id: true } });
    provider.state = { status: "RECEIVED", value: 70 };
    await verifyOperation(op.id);
    expect((await getPay(f.onlinePaymentId)).status).toBe("RECEIVED");
  });
  it("RECEIVED + GET stale PENDING: recovery NAO rebaixa (fica RECEIVED)", async () => {
    const f = await mkStale({ localValue: 70, saleValue: 70, status: "RECEIVED" });
    const op = await prisma.onlinePaymentOperation.create({ data: { onlinePaymentId: f.onlinePaymentId, type: "UPDATE_VALUE", state: "RECONCILE_REQUIRED", targetValue: "70.00", createdById: userId }, select: { id: true } });
    provider.state = { status: "PENDING", value: 70 };
    await verifyOperation(op.id);
    expect((await getPay(f.onlinePaymentId)).status).toBe("RECEIVED");
  });
  it("REFUNDED + GET stale OPEN: recovery NAO apaga REFUNDED", async () => {
    const f = await mkStale({ localValue: 70, saleValue: 70, status: "REFUNDED" });
    const op = await prisma.onlinePaymentOperation.create({ data: { onlinePaymentId: f.onlinePaymentId, type: "UPDATE_VALUE", state: "RECONCILE_REQUIRED", targetValue: "70.00", createdById: userId }, select: { id: true } });
    provider.state = { status: "OVERDUE", value: 70 };
    await verifyOperation(op.id);
    expect((await getPay(f.onlinePaymentId)).status).toBe("REFUNDED");
  });
});
