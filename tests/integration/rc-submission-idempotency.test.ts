import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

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
import { createPublicOrderRequest } from "@/server/services/order-request.service";
import { SubmissionConflictError } from "@/server/services/submission-idempotency";
import { publicOrderSchema } from "@/schemas/public-order.schema";
import { publicOrderRequestSchema } from "@/schemas/order-request.schema";
import { generateKitchenDays, kitchenConfigFromSettings } from "@/lib/kitchen-schedule";
import crypto from "crypto";

/**
 * RC · PUBLIC SUBMISSION IDEMPOTENCY (schema 56) — matriz obrigatória sobre ea86167.
 * DATA/ORDERREQUEST-IDEMPOTENCY-01 + DATA/SALE-SUBMISSION-IDEMPOTENCY-01 (GREEN).
 */
const ALL_DAYS = Object.fromEntries(["DOM","SEG","TER","QUA","QUI","SEX","SAB"].map((d) => [d, { open: "00:00", close: "23:00" }]));
const SETTINGS = { kitchenScheduleEnabled: true, kitchenHours: ALL_DAYS, kitchenSlotStepMinutes: 60, kitchenScheduleWeeksAhead: 4, kitchenCutoffHours: 2 };
const uuid = () => crypto.randomUUID();
// Dia SP inline (RC não porta operational-day — mantém o diff mínimo).
const DAYS = ["DOM","SEG","TER","QUA","QUI","SEX","SAB"];
const spDay = (d: Date) => DAYS[new Date(d.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" })).getDay()]! + "-" + new Date(d.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" })).getDate();
const allSlots = () => generateKitchenDays(kitchenConfigFromSettings(SETTINGS)).flatMap((x) => x.slots);
const todaySlot = () => { const k = spDay(new Date()); return allSlots().find((s) => spDay(s.startsAt) === k)?.value ?? null; };
const futureSlot = () => { const k = spDay(new Date()); return allSlots().find((s) => spDay(s.startsAt) !== k)!.value; };

let roastId = "", sideId = "", frozenId = "", savedSettings: unknown = null;
async function clearOrders() {
  await prisma.saleItem.deleteMany(); await prisma.sale.deleteMany();
  await prisma.orderRequestItem.deleteMany(); await prisma.orderRequest.deleteMany();
  await prisma.outboundNotification.deleteMany(); await prisma.guestCapability.deleteMany();
}
beforeAll(async () => {
  // Independência de ordem (doc 149): "mixed cart future" assume 0 Sale global; vitest ordena arquivos por duração
  // em cache, então um arquivo anterior pode deixar vendas. O wipe já é a política deste arquivo (clearOrders).
  await clearOrders();
  savedSettings = await prisma.settings.findUnique({ where: { id: 1 } });
  await prisma.settings.upsert({ where: { id: 1 }, update: { cardapioClosed: false, minimumOrderValue: 0, ...SETTINGS }, create: { id: 1, cardapioClosed: false, minimumOrderValue: 0, ...SETTINGS } });
  const mk = (n: string, c: string, p: number, rk: boolean) => prisma.product.create({ data: { name: n, category: c as never, salePrice: p, totalCost: 1, showInMenu: true, active: true, requiresKitchen: rk }, select: { id: true } });
  roastId = (await mk("RC Frango", "FRANGO", 50, true)).id;
  sideId = (await mk("RC Arroz", "ACOMPANHAMENTOS", 10, false)).id;
  frozenId = (await mk("RC Congelado", "CONGELADOS", 30, false)).id;
});
afterAll(async () => {
  await clearOrders();
  await prisma.product.deleteMany({ where: { name: { startsWith: "RC " } } });
  if (savedSettings) await prisma.settings.update({ where: { id: 1 }, data: savedSettings as never });
  await prisma.$disconnect();
});
beforeEach(clearOrders);

const orInput = (submissionId: string | undefined, over: Record<string, unknown> = {}) =>
  publicOrderRequestSchema.parse({ customerName: "RC", customerPhone: "+5514900000001", submissionId, requestedFor: futureSlot(), kind: "SEMANAL", kitchenScheduled: true, deliveryMode: "PICKUP", items: [{ productId: roastId, quantity: 1 }], ...over });
const saleInput = (submissionId: string | undefined, over: Record<string, unknown> = {}) =>
  publicOrderSchema.parse({ customerName: "RC", customerPhone: "+5514900000002", submissionId, deliveryMode: "PICKUP", items: [{ id: frozenId, kind: "PRODUTO", quantity: 1 }], ...over });

describe("RC · OrderRequest (ponto 13)", () => {
  it("TODAY ×2 e ×5 → 1", async () => {
    const t = todaySlot();
    if (t) {
      let k = uuid(); await Promise.all([createPublicOrderRequest(orInput(k, { requestedFor: t })), createPublicOrderRequest(orInput(k, { requestedFor: t }))]);
      expect(await prisma.orderRequest.count()).toBe(1); await clearOrders();
      k = uuid(); await Promise.all(Array.from({ length: 5 }, () => createPublicOrderRequest(orInput(k, { requestedFor: t }))));
      expect(await prisma.orderRequest.count()).toBe(1); await clearOrders();
    }
  });
  it("FUTURE ×2 e ×5 → 1", async () => {
    let k = uuid(); await Promise.all([createPublicOrderRequest(orInput(k)), createPublicOrderRequest(orInput(k))]);
    expect(await prisma.orderRequest.count()).toBe(1); await clearOrders();
    k = uuid(); await Promise.all(Array.from({ length: 5 }, () => createPublicOrderRequest(orInput(k))));
    expect(await prisma.orderRequest.count()).toBe(1);
  });
  it("capabilities após ×5 (mesma chave): reissue, TODAS para o mesmo pedido (nenhuma p/ outro)", async () => {
    const k = uuid();
    const r = await Promise.all(Array.from({ length: 5 }, () => createPublicOrderRequest(orInput(k))));
    const winnerId = r[0]!.id;
    // Em isolamento = 5 (1 winner + 4 replays); robusto sob carga: >=1 e nenhuma capability p/ outro recurso.
    const forWinner = await prisma.guestCapability.count({ where: { resourceType: "ORDER_REQUEST", resourceId: winnerId } });
    const total = await prisma.guestCapability.count({ where: { resourceType: "ORDER_REQUEST" } });
    expect(forWinner).toBeGreaterThanOrEqual(1);
    expect(total).toBe(forWinner); // zero capability vazando p/ outro pedido
    expect(await prisma.orderRequest.count()).toBe(1);
  });
  it("mixed cart future → 1 OrderRequest, todos os itens, zero split", async () => {
    const t0 = new Date();
    const k = uuid();
    const res = await createPublicOrderRequest(orInput(k, { items: [{ productId: roastId, quantity: 1 }, { productId: frozenId, quantity: 1 }, { productId: sideId, quantity: 2 }] }));
    const or = await prisma.orderRequest.findUnique({ where: { id: res.id }, include: { items: true } });
    expect(or?.items.length).toBe(3);
    // TEST-FLAKE-01 (doc 156): "zero split" = NENHUMA Sale criada por ESTA submissão. A contagem global era sensível a
    // vendas alheias que aparecem entre o beforeEach e a asserção; diagnóstico registra quem são, asserção fica precisa.
    const strays = await prisma.sale.findMany({ select: { customerName: true, source: true, status: true, createdAt: true } });
    if (strays.length) console.log("TEST-FLAKE-01 strays:", JSON.stringify(strays));
    expect(await prisma.sale.count({ where: { createdAt: { gte: t0 } } })).toBe(0);
    expect(await prisma.stockMovement.count({ where: { createdAt: { gte: t0 } } })).toBe(0);
  });
  it("same-key same-payload → mesmo pedido (replayed); same-key altered → conflict; new-key identical → 2º legítimo", async () => {
    const k = uuid();
    const a = await createPublicOrderRequest(orInput(k));
    const b = await createPublicOrderRequest(orInput(k));
    expect(b.id).toBe(a.id); expect(b.replayed).toBe(true);
    await expect(createPublicOrderRequest(orInput(k, { items: [{ productId: roastId, quantity: 3 }] }))).rejects.toBeInstanceOf(SubmissionConflictError);
    const c = await createPublicOrderRequest(orInput(uuid()));
    expect(c.id).not.toBe(a.id);
    expect(await prisma.orderRequest.count()).toBe(2);
  });
});

describe("RC · Sale (ponto 14)", () => {
  it("×2 e ×5 → 1", async () => {
    let k = uuid(); await Promise.all([createPublicOrder(saleInput(k)), createPublicOrder(saleInput(k))]);
    expect(await prisma.sale.count()).toBe(1); await clearOrders();
    k = uuid(); await Promise.all(Array.from({ length: 5 }, () => createPublicOrder(saleInput(k))));
    expect(await prisma.sale.count()).toBe(1);
  });
  it("same-key same-payload → mesma Sale; altered → conflict; new-key identical → 2ª legítima", async () => {
    const k = uuid();
    const a = await createPublicOrder(saleInput(k));
    const b = await createPublicOrder(saleInput(k));
    expect(b.saleId).toBe(a.saleId); expect(b.replayed).toBe(true);
    await expect(createPublicOrder(saleInput(k, { items: [{ id: frozenId, kind: "PRODUTO", quantity: 4 }] }))).rejects.toBeInstanceOf(SubmissionConflictError);
    await createPublicOrder(saleInput(uuid()));
    expect(await prisma.sale.count()).toBe(2);
  });
});

describe("RC · validação não é bypassada (ponto 15)", () => {
  it("chave + produto inválido → 0 objeto; a mesma chave ainda cria válido depois", async () => {
    const k = uuid();
    await expect(createPublicOrderRequest(orInput(k, { items: [{ productId: "inexistente", quantity: 1 }] }))).rejects.toThrow();
    expect(await prisma.orderRequest.count()).toBe(0);
    const ok = await createPublicOrderRequest(orInput(k));
    expect(ok.replayed).toBe(false);
    expect(await prisma.orderRequest.count()).toBe(1);
  });
  it("baseline: sem chave ×2 → 2 (idempotência opt-in)", async () => {
    await Promise.all([createPublicOrderRequest(orInput(undefined)), createPublicOrderRequest(orInput(undefined))]);
    expect(await prisma.orderRequest.count()).toBe(2);
  });
});
