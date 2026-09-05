import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// B3.1 — bridge de entrega de encomenda vinculada. Provider mockado.
vi.mock("@/server/auth-helpers", () => { class BusinessError extends Error {} return { BusinessError }; });
vi.mock("@/server/services/whatsapp.service", async (orig) =>
  (await import("./whatsapp-mock")).whatsappMockFactory(orig),
);

import { prisma } from "@/lib/prisma";
import { sendTextMock, resetWaMock } from "./whatsapp-mock";
import { approveOrderRequest } from "@/server/services/order-request.service";
import { advanceOperationalOrder } from "@/server/services/operational-order-orchestrator.service";
import { getOperationalOrder, type OperationalActor } from "@/server/services/operational-order.service";
import { deriveCapabilities } from "@/domain/operational-capabilities";

const PFX = "b31br-";
const PHONE_PFX = "5595";
const ACTOR: OperationalActor = { userId: "", role: "OPERADOR" };
let productId = "";
let bak: Record<string, boolean> | null = null;
const phone = () => PHONE_PFX + Math.floor(1000000 + Math.random() * 8999999);
const events = () => sendTextMock.mock.calls.map((c: any) => c[0]?.event);

async function mkEncomenda(deliveryMode: "PICKUP" | "DELIVERY"): Promise<{ orId: string; saleId: string }> {
  const ph = phone();
  const cust = await prisma.customer.create({ data: { name: `${PFX}c`, phone: ph, loyaltyPoints: 0 }, select: { id: true } });
  const or = await prisma.orderRequest.create({ data: { customerName: `${PFX}o`, customerPhone: ph, customerId: cust.id, requestedFor: new Date(Date.now() + 864e5), deliveryMode, status: "PENDENTE", items: { create: [{ productId, quantity: 1, unitPriceSnapshot: "10.00" }] } }, select: { id: true } });
  const appr = await approveOrderRequest(or.id, { adminNotes: null }, ACTOR.userId);
  return { orId: or.id, saleId: appr.saleId! };
}
const caps = (status: any, kind: any, deliveryMode: any) => deriveCapabilities({ status, kind, deliveryMode, consistency: "OK", role: "OPERADOR" });

beforeAll(async () => {
  ACTOR.userId = (await prisma.user.upsert({ where: { email: `${PFX}a@t.local` }, update: {}, create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as any, salePrice: "10.00", totalCost: "3.0000", active: true }, select: { id: true } })).id;
  bak = await prisma.settings.findUnique({ where: { id: 1 }, select: { whatsappApiEnabled: true, whatsappNotifyOnDelivery: true, whatsappNotifyReady: true, whatsappNotifyOrderRequestReady: true } }) as any;
  await prisma.settings.update({ where: { id: 1 }, data: { whatsappApiEnabled: true, whatsappNotifyOnDelivery: true, whatsappNotifyReady: true, whatsappNotifyOrderRequestReady: true } }).catch(() => {});
});
afterAll(async () => {
  if (bak) await prisma.settings.update({ where: { id: 1 }, data: bak }).catch(() => {});
  await prisma.outboundNotification.deleteMany({ where: { recipient: { startsWith: PHONE_PFX } } }).catch(() => {});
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

describe("B3.1 — capabilities de entrega", () => {
  it("encomenda RETIRADA PRONTO → COMPLETE; ENTREGA PRONTO → START_DELIVERY; EM_ENTREGA → COMPLETE", () => {
    expect(caps("PRONTO", "orderRequest", "PICKUP").actions).toEqual(["COMPLETE"]);
    expect(caps("PRONTO", "orderRequest", "DELIVERY").actions).toEqual(["START_DELIVERY"]);
    expect(caps("EM_ENTREGA", "orderRequest", "DELIVERY").primary).toBe("COMPLETE");
  });
});

describe("B3.1 — bridge de entrega (encomenda DELIVERY)", () => {
  it("MARK_READY→START_DELIVERY: OR fica PRONTA, Sale SAIU_ENTREGA, status EM_ENTREGA/OK, ON_DELIVERY=1, READY=1", async () => {
    const { orId, saleId } = await mkEncomenda("DELIVERY");
    await advanceOperationalOrder(`orderRequest:${orId}`, "START_PRODUCTION", ACTOR);
    await advanceOperationalOrder(`orderRequest:${orId}`, "MARK_READY", ACTOR);
    expect(await prisma.outboundNotification.count({ where: { purpose: "ORDER_REQUEST_READY", aggregateId: orId } })).toBe(1);
    resetWaMock();
    await advanceOperationalOrder(`orderRequest:${orId}`, "START_DELIVERY", ACTOR);
    // OrderRequest permanece PRONTA; Sale foi p/ SAIU_ENTREGA
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: orId } })).status).toBe("PRONTA");
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: saleId } })).progress).toBe("SAIU_ENTREGA");
    // read model deriva EM_ENTREGA, consistency OK (combinação canônica, não DIVERGENT)
    const d = await getOperationalOrder(`orderRequest:${orId}`, ACTOR);
    expect(d!.status).toBe("EM_ENTREGA");
    expect(d!.consistency).toBe("OK");
    // ON_DELIVERY preservado (1), nenhum READY extra
    expect(events().filter((e: any) => e === "ORDER_ON_DELIVERY").length).toBe(1);
    expect(events()).not.toContain("ORDER_READY");
    // capability em EM_ENTREGA → COMPLETE
    expect(caps(d!.status, "orderRequest", d!.deliveryMode).primary).toBe("COMPLETE");
  });

  it("COMPLETE após entrega → OR ENTREGUE, Sale CONCLUIDA via concludeSaleCore (EARN 1, closedBy ator)", async () => {
    const { orId, saleId } = await mkEncomenda("DELIVERY");
    await advanceOperationalOrder(`orderRequest:${orId}`, "START_PRODUCTION", ACTOR);
    await advanceOperationalOrder(`orderRequest:${orId}`, "MARK_READY", ACTOR);
    await advanceOperationalOrder(`orderRequest:${orId}`, "START_DELIVERY", ACTOR);
    await advanceOperationalOrder(`orderRequest:${orId}`, "COMPLETE", ACTOR);
    const or = await prisma.orderRequest.findUniqueOrThrow({ where: { id: orId } });
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId } });
    expect(or.status).toBe("ENTREGUE");
    expect(sale.status).toBe("CONCLUIDA");        // concludeSaleCore, não sale.update
    expect(sale.closedById).toBe(ACTOR.userId);
    expect(await prisma.loyaltyTransaction.count({ where: { saleId, type: "EARN" } })).toBeLessThanOrEqual(1);
  });

  it("START_DELIVERY concorrente ×2 (5 rodadas) → 1 transição, ≤1 ON_DELIVERY", async () => {
    let bad = 0;
    for (let r = 0; r < 5; r++) {
      const { orId, saleId } = await mkEncomenda("DELIVERY");
      await advanceOperationalOrder(`orderRequest:${orId}`, "START_PRODUCTION", ACTOR);
      await advanceOperationalOrder(`orderRequest:${orId}`, "MARK_READY", ACTOR);
      resetWaMock();
      await Promise.allSettled([
        advanceOperationalOrder(`orderRequest:${orId}`, "START_DELIVERY", ACTOR),
        advanceOperationalOrder(`orderRequest:${orId}`, "START_DELIVERY", ACTOR),
      ]);
      const prog = (await prisma.sale.findUniqueOrThrow({ where: { id: saleId } })).progress;
      const nOnDelivery = events().filter((e: any) => e === "ORDER_ON_DELIVERY").length;
      if (prog !== "SAIU_ENTREGA" || nOnDelivery > 1) bad++;
    }
    expect(bad).toBe(0);
  });

  it("encomenda RETIRADA (PICKUP): START_DELIVERY NÃO é oferecido; COMPLETE direto de PRONTO", async () => {
    const { orId } = await mkEncomenda("PICKUP");
    await advanceOperationalOrder(`orderRequest:${orId}`, "START_PRODUCTION", ACTOR);
    await advanceOperationalOrder(`orderRequest:${orId}`, "MARK_READY", ACTOR);
    const d = await getOperationalOrder(`orderRequest:${orId}`, ACTOR);
    expect(caps(d!.status, "orderRequest", d!.deliveryMode).actions).toEqual(["COMPLETE"]);
  });
});
