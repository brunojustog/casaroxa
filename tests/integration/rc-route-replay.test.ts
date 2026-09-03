import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  return { BusinessError, UnauthorizedError };
});
vi.mock("@/server/services/customer.service", () => ({ upsertCustomerFromCheckout: vi.fn(async () => null) }));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn(async () => {}) }));
vi.mock("@/server/services/push.service", () => ({ sendPushToAllUsers: vi.fn(async () => {}) }));
vi.mock("@/server/services/meta-capi.service", () => ({ sendMetaEvent: vi.fn(), capiContextFromRequest: vi.fn(() => ({})) }));
vi.mock("@/server/services/guest-session.service", () => ({
  attachCapabilityToSession: vi.fn(async () => ({ sessionToken: "sess" })),
  GUEST_SESSION_COOKIE: "gs", guestSessionCookieOptions: vi.fn(() => ({})),
}));

import { prisma } from "@/lib/prisma";
import { POST } from "@/app/api/public/order-request/route";
import { sendPushToAllUsers } from "@/server/services/push.service";
import { sendMetaEvent } from "@/server/services/meta-capi.service";
import { generateKitchenDays, kitchenConfigFromSettings } from "@/lib/kitchen-schedule";
import crypto from "crypto";

/**
 * RC · route-level (pontos 12/21) — o entrypoint público COMPLETO: um replay (mesma submissionId)
 * NÃO redispara side-effects de negócio (push admin, CAPI Lead) mesmo passando pela rota.
 */
const ALL_DAYS = Object.fromEntries(["DOM","SEG","TER","QUA","QUI","SEX","SAB"].map((d) => [d, { open: "00:00", close: "23:00" }]));
const SETTINGS = { kitchenScheduleEnabled: true, kitchenHours: ALL_DAYS, kitchenSlotStepMinutes: 60, kitchenScheduleWeeksAhead: 4, kitchenCutoffHours: 2 };
const futureSlot = () => generateKitchenDays(kitchenConfigFromSettings(SETTINGS)).flatMap((x) => x.slots)[0]!.value;
let roastId = "", savedSettings: unknown = null;
const req = (body: unknown) => new Request("http://localhost/api/public/order-request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

beforeAll(async () => {
  savedSettings = await prisma.settings.findUnique({ where: { id: 1 } });
  await prisma.settings.upsert({ where: { id: 1 }, update: { cardapioClosed: false, minimumOrderValue: 0, ...SETTINGS }, create: { id: 1, cardapioClosed: false, minimumOrderValue: 0, ...SETTINGS } });
  roastId = (await prisma.product.create({ data: { name: "RCROUTE Frango", category: "FRANGO", salePrice: 50, totalCost: 1, showInMenu: true, active: true, requiresKitchen: true }, select: { id: true } })).id;
});
afterAll(async () => {
  await prisma.orderRequestItem.deleteMany(); await prisma.orderRequest.deleteMany();
  await prisma.guestCapability.deleteMany(); await prisma.outboundNotification.deleteMany();
  await prisma.product.deleteMany({ where: { name: { startsWith: "RCROUTE" } } });
  if (savedSettings) await prisma.settings.update({ where: { id: 1 }, data: savedSettings as never });
  await prisma.$disconnect();
});
beforeEach(async () => {
  await prisma.orderRequestItem.deleteMany(); await prisma.orderRequest.deleteMany();
  await prisma.guestCapability.deleteMany(); await prisma.outboundNotification.deleteMany();
  vi.clearAllMocks();
});

describe("RC · route replay não duplica side-effects (pontos 12/21)", () => {
  it("2 POSTs mesma submissionId → 1 OrderRequest; push e CAPI disparam 1× (não no replay)", async () => {
    const key = crypto.randomUUID();
    const body = { customerName: "Route", customerPhone: "+5514900000009", submissionId: key, requestedFor: futureSlot(), kind: "SEMANAL", kitchenScheduled: true, deliveryMode: "PICKUP", items: [{ productId: roastId, quantity: 1 }] };
    const r1 = await POST(req(body));
    const r2 = await POST(req(body));
    const d1 = await r1.json(); const d2 = await r2.json();
    expect(d1.ok).toBe(true); expect(d2.ok).toBe(true);
    expect(d2.id).toBe(d1.id); // mesmo pedido
    expect(await prisma.orderRequest.count()).toBe(1);
    expect(vi.mocked(sendPushToAllUsers).mock.calls.length).toBe(1); // push admin 1×
    expect(vi.mocked(sendMetaEvent).mock.calls.length).toBe(1); // CAPI Lead 1×
  });
});
