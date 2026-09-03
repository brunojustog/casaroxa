import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  return { BusinessError, UnauthorizedError };
});
vi.mock("@/server/services/customer.service", () => ({ upsertCustomerFromCheckout: vi.fn(async () => null) }));
vi.mock("@/server/services/push.service", () => ({ sendPushToAllUsers: vi.fn(async () => {}) }));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn(async () => {}) }));

import { prisma } from "@/lib/prisma";
import { createPublicOrder } from "@/server/services/public-order.service";
import { publicOrderSchema } from "@/schemas/public-order.schema";
import crypto from "crypto";

/**
 * SalesEvent (pré-venda) — classificação de idempotência (Caso A: COVERED).
 * A pré-venda usa o MESMO entrypoint público `createPublicOrder` (com salesEventId), agora protegido
 * por Sale.submissionId. Prova: ×2 mesma submissionId → 1 Sale E a reserva de capacidade aplica 1×.
 */
let productId = "", eventId = "", windowId = "", savedSettings: unknown = null;

async function clear() {
  await prisma.saleItem.deleteMany();
  await prisma.sale.deleteMany();
  await prisma.guestCapability.deleteMany();
}

beforeAll(async () => {
  savedSettings = await prisma.settings.findUnique({ where: { id: 1 } });
  await prisma.settings.upsert({ where: { id: 1 }, update: { cardapioClosed: false, minimumOrderValue: 0, kitchenScheduleEnabled: false }, create: { id: 1, cardapioClosed: false, minimumOrderValue: 0, kitchenScheduleEnabled: false } });
  productId = (await prisma.product.create({ data: { name: "SEV Produto", category: "CONGELADOS", salePrice: 30, totalCost: 5, showInMenu: true, active: true, requiresKitchen: false }, select: { id: true } })).id;
  const now = new Date();
  const ev = await prisma.salesEvent.create({
    data: {
      name: "SEV Evento", eventDate: new Date(now.getTime() + 3 * 86400000), status: "OPEN",
      opensAt: new Date(now.getTime() - 3600000), closesAt: new Date(now.getTime() + 3 * 86400000),
      products: { create: [{ productId, quantityLimit: 10 }] },
      windows: { create: [{ kind: "PICKUP", label: "Retirada", startsAt: new Date(now.getTime() - 3600000), endsAt: new Date(now.getTime() + 3 * 86400000), capacity: 10 }] },
    },
    select: { id: true, windows: { select: { id: true } } },
  });
  eventId = ev.id; windowId = ev.windows[0]!.id;
});
afterAll(async () => {
  await clear();
  await prisma.salesEventProduct.deleteMany({ where: { salesEventId: eventId } });
  await prisma.salesEventWindow.deleteMany({ where: { salesEventId: eventId } });
  await prisma.salesEvent.deleteMany({ where: { id: eventId } });
  await prisma.product.deleteMany({ where: { name: { startsWith: "SEV " } } });
  if (savedSettings) await prisma.settings.update({ where: { id: 1 }, data: savedSettings as never });
  await prisma.$disconnect();
});

describe("SalesEvent · idempotência (COVERED pelo Sale.submissionId)", () => {
  it("pré-venda ×2 mesma submissionId → 1 Sale E reserva aplicada 1× (não 2×)", async () => {
    const key = crypto.randomUUID();
    const mk = () => publicOrderSchema.parse({
      customerName: "SEV", customerPhone: "+5514900000010", submissionId: key, deliveryMode: "PICKUP",
      items: [{ id: productId, kind: "PRODUTO", quantity: 1 }], salesEventId: eventId, salesEventWindowId: windowId,
    });
    const before = await prisma.sale.count();
    await Promise.all([createPublicOrder(mk()), createPublicOrder(mk())]);
    expect(await prisma.sale.count()).toBe(before + 1); // 1 Sale só
    const p = await prisma.salesEventProduct.findFirst({ where: { salesEventId: eventId, productId }, select: { reservedQty: true } });
    const w = await prisma.salesEventWindow.findUnique({ where: { id: windowId }, select: { reservedCount: true } });
    expect(p?.reservedQty).toBe(1); // reserva NÃO dobrou
    expect(w?.reservedCount).toBe(1);
  });
});
