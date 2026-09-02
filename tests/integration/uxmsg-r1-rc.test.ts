import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// RC UX-MSG-R1 (doc 99) — dedup de "pronto" via PRIMITIVE (sem UI/orchestrator). Prova o invariante
// em qualquer entrypoint (chamada direta de setSaleProgress), concorrência/idempotência, ownership
// do READY, migração SALE_READY ao outbox, e guarda contra a regra broad (R2/R7 preservados).
vi.mock("@/server/auth-helpers", () => { class BusinessError extends Error {} return { BusinessError }; });
vi.mock("@/server/services/whatsapp.service", async (orig) =>
  (await import("./whatsapp-mock")).whatsappMockFactory(orig),
);

import { prisma } from "@/lib/prisma";
import { sendTextMock, resetWaMock, waState } from "./whatsapp-mock";
import { approveOrderRequest, setOrderRequestStatus } from "@/server/services/order-request.service";
import { setSaleProgress } from "@/server/services/sales.service";
import { dispatchOutbound } from "@/server/services/outbound-notification.service";

const PFX = "rcr1-";
const PHONE_PFX = "5596";
let adminId = "", productId = "";
let bak: Record<string, boolean> | null = null;
const phone = () => PHONE_PFX + Math.floor(1000000 + Math.random() * 8999999);
const events = () => sendTextMock.mock.calls.map((c: any) => c[0]?.event);
const setToggles = (data: Record<string, boolean>) => prisma.settings.update({ where: { id: 1 }, data }).catch(() => {});

async function mkEncomenda(): Promise<{ orId: string; saleId: string }> {
  const ph = phone();
  const cust = await prisma.customer.create({ data: { name: `${PFX}c`, phone: ph, loyaltyPoints: 0 }, select: { id: true } });
  const or = await prisma.orderRequest.create({ data: { customerName: `${PFX}o`, customerPhone: ph, customerId: cust.id, requestedFor: new Date(Date.now() + 864e5), deliveryMode: "DELIVERY", status: "PENDENTE", items: { create: [{ productId, quantity: 1, unitPriceSnapshot: "10.00" }] } }, select: { id: true } });
  const appr = await approveOrderRequest(or.id, { adminNotes: null }, adminId);
  return { orId: or.id, saleId: appr.saleId! };
}
async function mkSale(): Promise<string> {
  const ph = phone();
  const cust = await prisma.customer.create({ data: { name: `${PFX}c`, phone: ph, loyaltyPoints: 0 }, select: { id: true } });
  const s = await prisma.sale.create({ data: { source: "LOJA", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s`, customerId: cust.id, totalRevenue: "10.00", totalPaid: "0", items: { create: [{ productId, quantity: 1, unitPrice: "10.00", unitCost: "3.0000", totalPrice: "10.00", totalCost: "3.0000" }] } }, select: { id: true } });
  return s.id;
}

beforeAll(async () => {
  adminId = (await prisma.user.upsert({ where: { email: `${PFX}a@t.local` }, update: {}, create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as any, salePrice: "10.00", totalCost: "3.0000", active: true }, select: { id: true } })).id;
  bak = await prisma.settings.findUnique({ where: { id: 1 }, select: { whatsappApiEnabled: true, whatsappNotifyConfirmed: true, whatsappNotifyReady: true, whatsappNotifyOnDelivery: true, whatsappNotifyOrderRequestReady: true } }) as any;
  await setToggles({ whatsappApiEnabled: true, whatsappNotifyConfirmed: true, whatsappNotifyReady: true, whatsappNotifyOnDelivery: true, whatsappNotifyOrderRequestReady: true });
});
afterAll(async () => {
  if (bak) await setToggles(bak);
  await prisma.outboundNotification.deleteMany({ where: { recipient: { startsWith: PHONE_PFX } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

describe("RC-R1 — encomenda: 1 pedido físico → 1 READY (owner = OrderRequest)", () => {
  it("ReqReady ON / SaleReady ON: ORDER_REQUEST_READY=1 e SALE_READY/ORDER_READY=0 (entrypoint legado: primitive direta)", async () => {
    const { orId, saleId } = await mkEncomenda();
    await setOrderRequestStatus(orId, "EM_PRODUCAO" as any, adminId);
    await setOrderRequestStatus(orId, "PRONTA" as any, adminId);
    expect(await prisma.outboundNotification.count({ where: { purpose: "ORDER_REQUEST_READY", aggregateId: orId } })).toBe(1);
    // ENTRYPOINT LEGADO: chamada DIRETA da primitive na Sale vinculada (como /vendas, KDS ou IA fariam)
    resetWaMock();
    await setSaleProgress(saleId, { progress: "PRONTO" } as any);
    expect(await prisma.outboundNotification.count({ where: { purpose: "SALE_READY", aggregateId: saleId } })).toBe(0);
    expect(events()).not.toContain("ORDER_READY");
  });
});

describe("RC-R1 — ownership do toggle (ponto 11)", () => {
  it("SaleReady OFF NÃO afeta o READY da encomenda (owner = OrderRequest): intent=1", async () => {
    await setToggles({ whatsappNotifyReady: false });
    const { orId } = await mkEncomenda();
    await setOrderRequestStatus(orId, "EM_PRODUCAO" as any, adminId);
    await setOrderRequestStatus(orId, "PRONTA" as any, adminId);
    expect(await prisma.outboundNotification.count({ where: { purpose: "ORDER_REQUEST_READY", aggregateId: orId } })).toBe(1);
    await setToggles({ whatsappNotifyReady: true });
  });
  it("Sale de encomenda NÃO fura o canal do dono (SaleReady ON → 0 SALE_READY)", async () => {
    const { saleId } = await mkEncomenda();
    await setSaleProgress(saleId, { progress: "PRONTO" } as any);
    expect(await prisma.outboundNotification.count({ where: { purpose: "SALE_READY", aggregateId: saleId } })).toBe(0);
  });
});

describe("RC-R1 — venda pura: READY via outbox durável (ponto 12)", () => {
  it("exatamente 1 SALE_READY intent + 1 provider send no dispatch (toggle ON)", async () => {
    const id = await mkSale();
    resetWaMock();
    await setSaleProgress(id, { progress: "PRONTO" } as any);
    expect(await prisma.outboundNotification.count({ where: { purpose: "SALE_READY", aggregateId: id } })).toBe(1);
    expect(events()).not.toContain("ORDER_READY"); // não é mais direct
    await dispatchOutbound({ limit: 100, now: new Date(Date.now() + 5000) });
    expect(events().filter((e: any) => e === "ORDER_READY").length).toBe(1); // 1 provider send
  });
  it("provider SKIPPED (toggle off simulado no provider) → outbox marca SKIPPED, 0 SENT", async () => {
    const id = await mkSale();
    await setSaleProgress(id, { progress: "PRONTO" } as any);
    resetWaMock({ mode: "skipped" });
    await dispatchOutbound({ limit: 100, now: new Date(Date.now() + 5000) });
    const n = await prisma.outboundNotification.findFirst({ where: { purpose: "SALE_READY", aggregateId: id } });
    expect(n?.status).toBe("SKIPPED");
    resetWaMock();
  });
});

describe("RC-R1 — regression guards R2/R7 (o RC NÃO resolve R2/R7)", () => {
  it("CONFIRMADO da Sale vinculada PRESERVA ORDER_CONFIRMED (ponto 13)", async () => {
    const { saleId } = await mkEncomenda();
    resetWaMock();
    await setSaleProgress(saleId, { progress: "CONFIRMADO" } as any);
    expect(events()).toContain("ORDER_CONFIRMED");
  });
  it("SAIU_ENTREGA da Sale vinculada PRESERVA ORDER_ON_DELIVERY (ponto 14)", async () => {
    const { saleId } = await mkEncomenda();
    await setSaleProgress(saleId, { progress: "CONFIRMADO" } as any);
    await setSaleProgress(saleId, { progress: "PREPARANDO" } as any);
    await setSaleProgress(saleId, { progress: "PRONTO" } as any);
    resetWaMock();
    await setSaleProgress(saleId, { progress: "SAIU_ENTREGA" } as any);
    expect(events()).toContain("ORDER_ON_DELIVERY"); // guard: falha se a regra broad reaparecer
  });
});

describe("RC-R1 — concorrência / idempotência (ponto 17)", () => {
  it("Sale pura PRONTO ×2 (5 rodadas) → 1 transição, 1 SALE_READY intent", async () => {
    let bad = 0;
    for (let r = 0; r < 5; r++) {
      const id = await mkSale();
      await Promise.allSettled([
        setSaleProgress(id, { progress: "PRONTO" } as any),
        setSaleProgress(id, { progress: "PRONTO" } as any),
      ]);
      const intents = await prisma.outboundNotification.count({ where: { purpose: "SALE_READY", aggregateId: id } });
      const prog = (await prisma.sale.findUniqueOrThrow({ where: { id } })).progress;
      if (intents !== 1 || prog !== "PRONTO") bad++;
    }
    expect(bad).toBe(0);
  });
  it("Sale de encomenda PRONTO ×2 concorrente → 0 READY (nem intent nem direct)", async () => {
    const { saleId } = await mkEncomenda();
    resetWaMock();
    await Promise.allSettled([
      setSaleProgress(saleId, { progress: "PRONTO" } as any),
      setSaleProgress(saleId, { progress: "PRONTO" } as any),
    ]);
    expect(await prisma.outboundNotification.count({ where: { purpose: "SALE_READY", aggregateId: saleId } })).toBe(0);
    expect(events()).not.toContain("ORDER_READY");
  });
});

void waState;
