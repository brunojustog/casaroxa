import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// B2.5.1 (doc 98 §POST-FIX) — verificação de semântica de notificação. Prova que a supressão
// para Sale de encomenda é POR EVENTO (só READY), sem resolver R2 (CONFIRMED) nem R7 (ON_DELIVERY)
// por acidente. Não há evento equivalente de CONFIRMED/ON_DELIVERY do lado OrderRequest (enum
// WhatsAppEvent) → esses são PRESERVADOS. Provider mockado.
vi.mock("@/server/auth-helpers", () => { class BusinessError extends Error {} return { BusinessError }; });
vi.mock("@/server/services/whatsapp.service", async (orig) =>
  (await import("./whatsapp-mock")).whatsappMockFactory(orig),
);

import { prisma } from "@/lib/prisma";
import { sendTextMock, resetWaMock } from "./whatsapp-mock";
import { approveOrderRequest, setOrderRequestStatus } from "@/server/services/order-request.service";
import { setSaleProgress } from "@/server/services/sales.service";

const PFX = "b251sem-";
const PHONE_PFX = "5597";
let adminId = "", productId = "";
let settingsBak: Record<string, boolean> | null = null;
const phone = () => PHONE_PFX + Math.floor(1000000 + Math.random() * 8999999);
const events = () => sendTextMock.mock.calls.map((c: any) => c[0]?.event);

async function mkEncomenda(): Promise<{ orId: string; saleId: string }> {
  const ph = phone();
  const cust = await prisma.customer.create({ data: { name: `${PFX}c`, phone: ph, loyaltyPoints: 0 }, select: { id: true } });
  const or = await prisma.orderRequest.create({ data: { customerName: `${PFX}o`, customerPhone: ph, customerId: cust.id, requestedFor: new Date(Date.now() + 86400000), deliveryMode: "DELIVERY", status: "PENDENTE", items: { create: [{ productId, quantity: 1, unitPriceSnapshot: "10.00" }] } }, select: { id: true } });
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
  const s = await prisma.settings.findUnique({ where: { id: 1 }, select: { whatsappApiEnabled: true, whatsappNotifyConfirmed: true, whatsappNotifyReady: true, whatsappNotifyOnDelivery: true, whatsappNotifyOrderRequestReady: true } });
  settingsBak = s as any;
  await prisma.settings.update({ where: { id: 1 }, data: { whatsappApiEnabled: true, whatsappNotifyConfirmed: true, whatsappNotifyReady: true, whatsappNotifyOnDelivery: true, whatsappNotifyOrderRequestReady: true } }).catch(() => {});
});
afterAll(async () => {
  if (settingsBak) await prisma.settings.update({ where: { id: 1 }, data: settingsBak }).catch(() => {});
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

describe("B2.5.1 — Sale de encomenda: supressão POR EVENTO (só READY)", () => {
  it("CONFIRMED e ON_DELIVERY PRESERVADOS (direct); READY suprimido", async () => {
    const { saleId } = await mkEncomenda();
    resetWaMock();
    await setSaleProgress(saleId, { progress: "CONFIRMADO" } as any);
    expect(events(), "CONFIRMED preservado (sem counterpart no OrderRequest — R2 não decidido)").toContain("ORDER_CONFIRMED");

    await setSaleProgress(saleId, { progress: "PREPARANDO" } as any); // silencioso
    resetWaMock();
    await setSaleProgress(saleId, { progress: "PRONTO" } as any);
    expect(events(), "READY suprimido na Sale de encomenda (R1)").not.toContain("ORDER_READY");
    expect(await prisma.outboundNotification.count({ where: { purpose: "SALE_READY", aggregateId: saleId } })).toBe(0);

    resetWaMock();
    await setSaleProgress(saleId, { progress: "SAIU_ENTREGA" } as any);
    expect(events(), "ON_DELIVERY preservado (sem counterpart — não é duplicata; R7 aberto)").toContain("ORDER_ON_DELIVERY");
  });

  it("READY da encomenda tem dono único: ORDER_REQUEST_READY (1, outbox)", async () => {
    const { orId } = await mkEncomenda();
    await setOrderRequestStatus(orId, "EM_PRODUCAO" as any, adminId);
    await setOrderRequestStatus(orId, "PRONTA" as any, adminId);
    expect(await prisma.outboundNotification.count({ where: { purpose: "ORDER_REQUEST_READY", aggregateId: orId } })).toBe(1);
  });
});

describe("B2.5.1 — venda pura: sem mudança de semântica", () => {
  it("CONFIRMED direct · READY→SALE_READY (outbox) · ON_DELIVERY direct", async () => {
    const id = await mkSale();
    resetWaMock();
    await setSaleProgress(id, { progress: "CONFIRMADO" } as any);
    expect(events()).toContain("ORDER_CONFIRMED");
    await setSaleProgress(id, { progress: "PREPARANDO" } as any);
    resetWaMock();
    await setSaleProgress(id, { progress: "PRONTO" } as any);
    expect(await prisma.outboundNotification.count({ where: { purpose: "SALE_READY", aggregateId: id } })).toBe(1);
    expect(events()).not.toContain("ORDER_READY"); // não é mais direct
    await setSaleProgress(id, { progress: "SAIU_ENTREGA" } as any);
    expect(events()).toContain("ORDER_ON_DELIVERY");
  });
});

describe("B2.5.1 — toggle do dono (ponto 12)", () => {
  it("Sale de encomenda NÃO fura o canal do dono: SaleReady ON, linked PRONTO → 0 (nem intent nem direct)", async () => {
    const { saleId } = await mkEncomenda();
    resetWaMock();
    await setSaleProgress(saleId, { progress: "PRONTO" } as any); // Sale.progress não tem state-machine guard
    expect(await prisma.outboundNotification.count({ where: { purpose: "SALE_READY", aggregateId: saleId } })).toBe(0);
    expect(events()).not.toContain("ORDER_READY");
    // (O toggle whatsappNotifyOrderRequestReady rege o READY da encomenda no dispatch — canal do dono.)
  });
});
