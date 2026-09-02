import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// UX-MSG-R1 — REGRESSION (B2.5 / doc 98). Antes (RED, base 4018236): uma ÚNICA encomenda
// física gerava DUAS notificações "pronto" — ORDER_REQUEST_READY (lado OrderRequest, outbox)
// + ORDER_READY (lado Sale.progress, sendText direto), toggles distintos. Depois (GREEN, B2.5):
// setSaleProgress detecta a relação real Sale↔OrderRequest e SUPRIME a notificação da Sale
// vinculada → o cliente recebe NO MÁXIMO 1 "pronto" (via OrderRequest). Provider mockado.
vi.mock("@/server/auth-helpers", () => { class BusinessError extends Error {} return { BusinessError }; });
vi.mock("@/server/services/whatsapp.service", async (orig) =>
  (await import("./whatsapp-mock")).whatsappMockFactory(orig),
);

import { prisma } from "@/lib/prisma";
import { sendTextMock, resetWaMock } from "./whatsapp-mock";
import { approveOrderRequest, setOrderRequestStatus } from "@/server/services/order-request.service";
import { setSaleProgress } from "@/server/services/sales.service";
import { dispatchOutbound } from "@/server/services/outbound-notification.service";

const PFX = "uxr1-";
const PHONE_PFX = "5599";
let adminId: string;
let productId: string;
let settingsBak: Record<string, boolean> | null = null;

beforeAll(async () => {
  adminId = (await prisma.user.upsert({ where: { email: `${PFX}a@t.local` }, update: {}, create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as any, salePrice: "10.00", totalCost: "3.0000", active: true }, select: { id: true } })).id;
  const s = await prisma.settings.findUnique({ where: { id: 1 }, select: { whatsappApiEnabled: true, whatsappNotifyOrderRequestReady: true, whatsappNotifyReady: true } });
  settingsBak = s as any;
  await prisma.settings.update({ where: { id: 1 }, data: { whatsappApiEnabled: true, whatsappNotifyOrderRequestReady: true, whatsappNotifyReady: true } }).catch(() => {});
});
afterAll(async () => {
  if (settingsBak) await prisma.settings.update({ where: { id: 1 }, data: settingsBak }).catch(() => {});
  await prisma.outboundNotification.deleteMany({ where: { recipient: { startsWith: PHONE_PFX } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

describe("UX-MSG-R1 (regression B2.5) — 1 pedido físico → ≤1 notificação 'pronto'", () => {
  it("OrderRequest PRONTA (ORDER_REQUEST_READY) + Sale vinculada PRONTO (suprimido) = 1 mensagem", async () => {
    resetWaMock();
    const phone = PHONE_PFX + Math.floor(1000000 + Math.random() * 8999999);
    const customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone, loyaltyPoints: 0 }, select: { id: true } })).id;
    const o = await prisma.orderRequest.create({ data: { customerName: `${PFX}o`, customerPhone: phone, customerId, requestedFor: new Date(Date.now() + 86400000), deliveryMode: "PICKUP", status: "PENDENTE", items: { create: [{ productId, quantity: 1, unitPriceSnapshot: "10.00" }] } }, select: { id: true } });

    const appr = await approveOrderRequest(o.id, {} as any, adminId);
    const saleId = appr.saleId!;
    resetWaMock(); // descarta o envio da aprovação

    // LADO ENCOMENDA: → PRONTA enfileira ORDER_REQUEST_READY (outbox durável)
    await setOrderRequestStatus(o.id, "EM_PRODUCAO" as any, adminId);
    await setOrderRequestStatus(o.id, "PRONTA" as any, adminId);
    const reqReady = await prisma.outboundNotification.findMany({ where: { purpose: "ORDER_REQUEST_READY", recipient: phone } });
    expect(reqReady.length).toBe(1); // 1 intent no outbox

    // despacha o outbox (now +5s p/ evitar boundary nextAttemptAt — OPS/TEST-01)
    await dispatchOutbound({ limit: 100, now: new Date(Date.now() + 5000) });
    const eventsAfterOutbox = sendTextMock.mock.calls.map((c: any) => c[0]?.event);
    expect(eventsAfterOutbox).toContain("ORDER_REQUEST_READY");
    const sendsAfterOutbox = sendTextMock.mock.calls.length;

    // LADO VENDA (mesma venda física): progress PRONTO na Sale VINCULADA → deve ser SUPRIMIDO.
    await setSaleProgress(saleId, { progress: "PRONTO" } as any);
    const allEvents = sendTextMock.mock.calls.map((c: any) => c[0]?.event);
    const allToggles = sendTextMock.mock.calls.map((c: any) => c[0]?.toggleField);

    // R1 CORRIGIDO (GREEN): a Sale vinculada NÃO emite "pronto" — nenhum envio adicional,
    // nem intent SALE_READY no outbox. O único "pronto" ao cliente foi o ORDER_REQUEST_READY.
    expect(allEvents).not.toContain("ORDER_READY");
    expect(allToggles).not.toContain("whatsappNotifyReady");
    expect(sendTextMock.mock.calls.length).toBe(sendsAfterOutbox); // sem envio extra
    const saleReady = await prisma.outboundNotification.findMany({ where: { purpose: "SALE_READY", aggregateId: saleId } });
    expect(saleReady.length).toBe(0); // Sale de encomenda não enfileira SALE_READY
    expect(allToggles).toContain("whatsappNotifyOrderRequestReady"); // 1 mensagem, lado encomenda
  });
});
