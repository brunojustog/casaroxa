import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// B2.5 (doc 98) — orquestração canônica + eliminação estrutural R1/R7. Provider mockado.
vi.mock("@/server/auth-helpers", () => { class BusinessError extends Error {} return { BusinessError, requireRole: vi.fn(), runAction: vi.fn(), requireAuth: vi.fn() }; });
vi.mock("@/server/services/whatsapp.service", async (orig) =>
  (await import("./whatsapp-mock")).whatsappMockFactory(orig),
);

import { prisma } from "@/lib/prisma";
import { sendTextMock, resetWaMock } from "./whatsapp-mock";
import { approveOrderRequest, setOrderRequestStatus } from "@/server/services/order-request.service";
import { setSaleProgress } from "@/server/services/sales.service";
import { advanceOperationalOrder } from "@/server/services/operational-order-orchestrator.service";
import { dispatchOutbound } from "@/server/services/outbound-notification.service";
import type { OperationalActor } from "@/server/services/operational-order.service";

const PFX = "b25orch-";
const PHONE_PFX = "5598";
const ACTOR: OperationalActor = { userId: "", role: "ADMIN" };
let productId = "";
let settingsBak: Record<string, boolean> | null = null;

const phone = () => PHONE_PFX + Math.floor(1000000 + Math.random() * 8999999);

async function mkEncomenda(): Promise<{ orId: string; saleId: string; ph: string }> {
  const ph = phone();
  const cust = await prisma.customer.create({ data: { name: `${PFX}c`, phone: ph, loyaltyPoints: 0 }, select: { id: true } });
  const or = await prisma.orderRequest.create({ data: { customerName: `${PFX}o`, customerPhone: ph, customerId: cust.id, requestedFor: new Date(Date.now() + 86400000), deliveryMode: "PICKUP", status: "PENDENTE", items: { create: [{ productId, quantity: 1, unitPriceSnapshot: "10.00" }] } }, select: { id: true } });
  const appr = await approveOrderRequest(or.id, { adminNotes: null }, ACTOR.userId);
  return { orId: or.id, saleId: appr.saleId!, ph };
}
async function mkSale(extra: any = {}): Promise<{ id: string; ph: string }> {
  const ph = phone();
  const cust = await prisma.customer.create({ data: { name: `${PFX}c`, phone: ph, loyaltyPoints: 0 }, select: { id: true } });
  const s = await prisma.sale.create({ data: { source: "LOJA", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s`, customerId: cust.id, totalRevenue: "10.00", totalPaid: "0", items: { create: [{ productId, quantity: 1, unitPrice: "10.00", unitCost: "3.0000", totalPrice: "10.00", totalCost: "3.0000" }] }, ...extra }, select: { id: true } });
  return { id: s.id, ph };
}

beforeAll(async () => {
  ACTOR.userId = (await prisma.user.upsert({ where: { email: `${PFX}a@t.local` }, update: {}, create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as any, salePrice: "10.00", totalCost: "3.0000", active: true }, select: { id: true } })).id;
  const s = await prisma.settings.findUnique({ where: { id: 1 }, select: { whatsappApiEnabled: true, whatsappNotifyReady: true, whatsappNotifyConfirmed: true, whatsappNotifyOnDelivery: true, whatsappNotifyOrderRequestReady: true } });
  settingsBak = s as any;
  await prisma.settings.update({ where: { id: 1 }, data: { whatsappApiEnabled: true, whatsappNotifyReady: true, whatsappNotifyConfirmed: true, whatsappNotifyOnDelivery: true, whatsappNotifyOrderRequestReady: true } }).catch(() => {});
});
afterAll(async () => {
  if (settingsBak) await prisma.settings.update({ where: { id: 1 }, data: settingsBak }).catch(() => {});
  await prisma.outboundNotification.deleteMany({ where: { recipient: { startsWith: PHONE_PFX } } }).catch(() => {});
  // (produto de teste sem ficha → nenhum StockMovement gerado no COMPLETE)
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } }).catch(() => {});

  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

describe("B2.5 — invariante de notificação + entrypoint legado (R1)", () => {
  it("encomenda: 1 pronto físico → ≤1 mensagem, mesmo pelo entrypoint legado (setSaleProgress na Sale vinculada)", async () => {
    const { orId, saleId } = await mkEncomenda();
    await advanceOperationalOrder(`orderRequest:${orId}`, "START_PRODUCTION", ACTOR);
    resetWaMock();
    // lado encomenda: MARK_READY via orchestrator → OrderRequest PRONTA → 1 intent
    await advanceOperationalOrder(`orderRequest:${orId}`, "MARK_READY", ACTOR);
    const reqReady = await prisma.outboundNotification.count({ where: { purpose: "ORDER_REQUEST_READY", aggregateId: orId } });
    expect(reqReady).toBe(1);
    // ENTRYPOINT LEGADO: alguém marca a Sale vinculada PRONTO direto → SUPRIMIDO (0 duplicata)
    await setSaleProgress(saleId, { progress: "PRONTO" } as any);
    const saleReady = await prisma.outboundNotification.count({ where: { purpose: "SALE_READY", aggregateId: saleId } });
    expect(saleReady).toBe(0);
    expect(sendTextMock.mock.calls.map((c: any) => c[0]?.event)).not.toContain("ORDER_READY");
  });

  it("R7 (B2.5.1): SAIU_ENTREGA da Sale vinculada é PRESERVADO — não há counterpart no OrderRequest, não é duplicidade", async () => {
    const { saleId } = await mkEncomenda();
    resetWaMock();
    await setSaleProgress(saleId, { progress: "SAIU_ENTREGA" } as any);
    // Só o READY é do dono OrderRequest; ON_DELIVERY não tem evento equivalente → preservado (R7 aberto).
    expect(sendTextMock.mock.calls.map((c: any) => c[0]?.event)).toContain("ORDER_ON_DELIVERY");
  });
});

describe("B2.5 — orquestrador: encomenda (OrderRequest é canônico)", () => {
  it("START_PRODUCTION/MARK_READY/COMPLETE avançam a OrderRequest; COMPLETE conclui a Sale (DATA-018)", async () => {
    const { orId, saleId } = await mkEncomenda();
    await advanceOperationalOrder(`orderRequest:${orId}`, "START_PRODUCTION", ACTOR);
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: orId } })).status).toBe("EM_PRODUCAO");
    await advanceOperationalOrder(`orderRequest:${orId}`, "MARK_READY", ACTOR);
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: orId } })).status).toBe("PRONTA");
    await advanceOperationalOrder(`orderRequest:${orId}`, "COMPLETE", ACTOR);
    const or = await prisma.orderRequest.findUniqueOrThrow({ where: { id: orId } });
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId } });
    expect(or.status).toBe("ENTREGUE");
    expect(sale.status).toBe("CONCLUIDA");      // concludeSaleCore, não sale.update
    expect(sale.closedById).toBe(ACTOR.userId); // audit actor preservado
  });

  it("START_DELIVERY em encomenda vinculada → BRIDGE (B3.1): Sale vai p/ SAIU_ENTREGA, OR permanece", async () => {
    const { orId, saleId } = await mkEncomenda();
    await advanceOperationalOrder(`orderRequest:${orId}`, "START_DELIVERY", ACTOR);
    // bridge: a Sale vinculada avança; a OrderRequest NÃO ganha estado 'em entrega' (não existe)
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: saleId } })).progress).toBe("SAIU_ENTREGA");
    const or = await prisma.orderRequest.findUniqueOrThrow({ where: { id: orId } });
    expect(["APROVADA", "PRONTA", "EM_PRODUCAO"]).toContain(or.status); // status da OR inalterado pela bridge
  });

  it("COMPLETE concorrente (×2) conclui a Sale UMA vez (DATA-018 preservado)", async () => {
    const { orId, saleId } = await mkEncomenda();
    await advanceOperationalOrder(`orderRequest:${orId}`, "START_PRODUCTION", ACTOR);
    await advanceOperationalOrder(`orderRequest:${orId}`, "MARK_READY", ACTOR);
    await Promise.allSettled([
      advanceOperationalOrder(`orderRequest:${orId}`, "COMPLETE", ACTOR),
      advanceOperationalOrder(`orderRequest:${orId}`, "COMPLETE", ACTOR),
    ]);
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId } });
    expect(sale.status).toBe("CONCLUIDA");
    // EARN não duplicado (concludeSaleCore idempotente): no máx 1 transação EARN por venda
    const earns = await prisma.loyaltyTransaction.count({ where: { saleId, type: "EARN" } });
    expect(earns).toBeLessThanOrEqual(1);
  });
});

describe("B2.5 — orquestrador: venda pura (Sale.progress é canônico)", () => {
  it("as 5 ações mapeiam no progresso; MARK_READY migra 'pronto' para o outbox (SALE_READY)", async () => {
    const { id } = await mkSale();
    await advanceOperationalOrder(`sale:${id}`, "CONFIRM", ACTOR);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id } })).progress).toBe("CONFIRMADO");
    await advanceOperationalOrder(`sale:${id}`, "START_PRODUCTION", ACTOR);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id } })).progress).toBe("PREPARANDO");
    resetWaMock();
    await advanceOperationalOrder(`sale:${id}`, "MARK_READY", ACTOR);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id } })).progress).toBe("PRONTO");
    // READY = outbox durável (não sendText direto na hora)
    const intents = await prisma.outboundNotification.findMany({ where: { purpose: "SALE_READY", aggregateId: id } });
    expect(intents.length).toBe(1);
    expect(sendTextMock.mock.calls.map((c: any) => c[0]?.event)).not.toContain("ORDER_READY");
    // o worker entrega depois
    await dispatchOutbound({ limit: 100, now: new Date(Date.now() + 5000) });
    expect(sendTextMock.mock.calls.map((c: any) => c[0]?.event)).toContain("ORDER_READY");
    // F1.1 (DATA-031, sync UX): COMPLETE de venda pura exige quitação e conclui canonicamente.
    const rev = (await prisma.sale.findUniqueOrThrow({ where: { id }, select: { totalRevenue: true } })).totalRevenue;
    await prisma.salePayment.create({ data: { saleId: id, method: "PIX", amount: rev, feePercent: "0", feeAmount: "0", netAmount: rev } });
    await advanceOperationalOrder(`sale:${id}`, "COMPLETE", ACTOR);
    const done = await prisma.sale.findUniqueOrThrow({ where: { id } });
    expect(done.progress).toBe("ENTREGUE");
    expect(done.status).toBe("CONCLUIDA");
    expect(done.closedById).toBe(ACTOR.userId);
  });

  it("CONFIRMADO/SAIU_ENTREGA de venda pura seguem sendText direto (UX-MSG-R6/OUTBOX-GAP)", async () => {
    const { id } = await mkSale();
    resetWaMock();
    await advanceOperationalOrder(`sale:${id}`, "CONFIRM", ACTOR);
    expect(sendTextMock.mock.calls.map((c: any) => c[0]?.event)).toContain("ORDER_CONFIRMED");
    await advanceOperationalOrder(`sale:${id}`, "START_DELIVERY", ACTOR);
    expect(sendTextMock.mock.calls.map((c: any) => c[0]?.event)).toContain("ORDER_ON_DELIVERY");
  });

  it("pré-venda standalone (salesEventId, sem OrderRequest) é tratada como venda pura", async () => {
    const ev = await prisma.salesEvent.create({ data: { name: `${PFX}ev`, status: "OPEN", opensAt: new Date(), closesAt: new Date(Date.now() + 8.64e7), eventDate: new Date(Date.now() + 6 * 8.64e7) }, select: { id: true } });
    const { id } = await mkSale({ salesEventId: ev.id });
    await advanceOperationalOrder(`sale:${id}`, "MARK_READY", ACTOR);
    const intents = await prisma.outboundNotification.count({ where: { purpose: "SALE_READY", aggregateId: id } });
    expect(intents).toBe(1); // notifica normalmente (não é encomenda)
    await prisma.salesEvent.deleteMany({ where: { id: ev.id } }).catch(() => {});
  });
});

describe("B2.5 — idempotência + concorrência da primitive setSaleProgress", () => {
  it("MARK_READY ×2 sequencial → 1 intent SALE_READY (idempotente)", async () => {
    const { id } = await mkSale();
    await setSaleProgress(id, { progress: "PRONTO" } as any);
    await setSaleProgress(id, { progress: "PRONTO" } as any); // no-op (já PRONTO)
    expect(await prisma.outboundNotification.count({ where: { purpose: "SALE_READY", aggregateId: id } })).toBe(1);
  });

  it("MARK_READY concorrente (×2, 5 rodadas) → 1 transição, 1 intent", async () => {
    let bad = 0;
    for (let r = 0; r < 5; r++) {
      const { id } = await mkSale();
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
});
