import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// UX-RC0 PRE-DEPLOY HARD GATE (doc 134) — autoridade do orquestrador sobre divergência.
// A pergunta NÃO é "a primitive aceita PRONTA→ENTREGUE?" (aceita). A pergunta é: a boundary nova
// `advanceOperationalOrderAction`/`advanceOperationalOrder` NEGA uma ação fabricada quando o read
// model DB-current considera o registro DIVERGENT (capabilities = [])? Esperado: DENY server-side,
// DB inalterado, efeitos 0, notificações 0 — para ADMIN e OPERADOR, em replay ×5. E os casos
// canônicos (PRONTA + Sale ABERTA paga → COMPLETE; START_DELIVERY → COMPLETE) continuam ALLOW.
const ses = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/server/auth", () => ({
  auth: async () => (ses.userId ? { user: { id: ses.userId } } : null),
  signOut: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/server/services/whatsapp.service", async (orig) =>
  (await import("./whatsapp-mock")).whatsappMockFactory(orig),
);

import { prisma } from "@/lib/prisma";
import { resetWaMock, waState } from "./whatsapp-mock";
import { advanceOperationalOrderAction } from "@/server/actions/operational-orders";
import { advanceOperationalOrder } from "@/server/services/operational-order-orchestrator.service";
import { getOperationalOrder } from "@/server/services/operational-order.service";
import { deriveCapabilities } from "@/domain/operational-capabilities";

const PFX = "opordiv-";
let adminId = "", operId = "", productId = "", ingredientId = "", customerId = "";
const OLD = new Date(Date.now() - 12 * 864e5);
function as(id: string | null) { ses.userId = id; }

async function mkSale(d: Record<string, unknown> = {}) {
  return prisma.sale.create({
    data: {
      source: "OUTRO", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s`, customerId,
      totalRevenue: "20.00", totalPaid: "0", occurredAt: new Date(),
      items: { create: [{ productId, quantity: "1.0000", unitPrice: "20.00", unitCost: "1.00", totalPrice: "20.00", totalCost: "1.00" }] },
      ...d,
    },
    select: { id: true },
  });
}
async function pay(saleId: string, at = new Date()) {
  await prisma.salePayment.create({ data: { saleId, method: "PIX", amount: "20.00", feePercent: "0", feeAmount: "0", netAmount: "20.00", createdAt: at } });
  await prisma.sale.update({ where: { id: saleId }, data: { totalPaid: "20.00" } });
}
let n = 0;
async function mkOR(d: Record<string, unknown>) {
  return prisma.orderRequest.create({
    data: {
      customerName: `${PFX}o`, customerPhone: `55149000009${String(n++).padStart(2, "0")}`, customerId,
      deliveryMode: "PICKUP", status: "PENDENTE", source: "SITE", kind: "SEMANAL", requestedFor: new Date(),
      items: { create: [{ productId, quantity: "1.0000", unitPriceSnapshot: "20.00" }] },
      ...d,
    },
    select: { id: true },
  });
}
/** Sale histórica já CONCLUIDA com efeitos aplicados (quitada, SAIDA, EARN) — equivalente semântico de um R2. */
async function settledHistoric() {
  const s = await mkSale({ status: "CONCLUIDA", closedAt: OLD, closedById: adminId, totalPaid: "20.00", occurredAt: OLD, createdAt: OLD });
  await pay(s.id, OLD);
  await prisma.stockMovement.create({ data: { ingredientId, type: "SAIDA", quantity: "1.0000", referenceType: "SALE", referenceId: s.id, createdAt: OLD } });
  await prisma.loyaltyTransaction.create({ data: { customerId, saleId: s.id, type: "EARN", points: 20, balanceAfter: 20, createdAt: OLD } });
  return s.id;
}
async function snapshot(orId: string | null, saleId: string) {
  const o = orId ? await prisma.orderRequest.findUniqueOrThrow({ where: { id: orId }, select: { status: true, updatedAt: true } }) : null;
  const s = await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { status: true, progress: true, closedAt: true, totalPaid: true, updatedAt: true } });
  const stock = await prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: saleId } });
  const loyalty = await prisma.loyaltyTransaction.count({ where: { saleId } });
  const outbox = await prisma.outboundNotification.count({ where: { aggregateId: { in: [saleId, ...(orId ? [orId] : [])] } } });
  return JSON.stringify({ o, s: { ...s, totalPaid: String(s.totalPaid) }, stock, loyalty, outbox });
}
async function projection(cid: string) {
  const d = (await getOperationalOrder(cid, { userId: adminId, role: "ADMIN" }))!;
  const caps = deriveCapabilities({ status: d.status, consistency: d.consistency, kind: cid.startsWith("sale:") ? "sale" : "orderRequest", deliveryMode: d.deliveryMode, paymentStatus: d.paymentStatus } as never);
  return { consistency: d.consistency, kind: d.divergence?.kind ?? null, actions: caps.actions };
}

beforeAll(async () => {
  resetWaMock();
  adminId = (await prisma.user.upsert({ where: { email: `${PFX}a@t.local` }, update: { role: "ADMIN", active: true }, create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  operId = (await prisma.user.upsert({ where: { email: `${PFX}o@t.local` }, update: { role: "OPERADOR", active: true }, create: { email: `${PFX}o@t.local`, name: `${PFX}o`, passwordHash: "x", role: "OPERADOR" }, select: { id: true } })).id;
  ingredientId = (await prisma.ingredient.create({ data: { name: `${PFX}ing`, category: "OUTRO" as never, unit: "KG" as never, unitCost: "1.0000" }, select: { id: true } })).id;
  await prisma.stockMovement.create({ data: { ingredientId, type: "ENTRADA", quantity: "100.0000", referenceType: `${PFX}seed` } });
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "20.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  const recipe = await prisma.recipe.create({ data: { productId }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: recipe.id, ingredientId, quantity: "1.0000", unit: "KG" as never, unitCostSnapshot: "1.0000", totalCost: "1.00" } });
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: "5514900000999", loyaltyPoints: 0 }, select: { id: true } })).id;
});
afterAll(async () => {
  const saleIds = (await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((s) => s.id);
  const orIds = (await prisma.orderRequest.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((o) => o.id);
  const loyIds = (await prisma.loyaltyTransaction.findMany({ where: { saleId: { in: saleIds } }, select: { id: true } })).map((t) => t.id);
  await prisma.outboundNotification.deleteMany({ where: { aggregateId: { in: [...saleIds, ...orIds, ...loyIds] } } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { OR: [{ saleId: { in: saleIds } }, { customerId }] } }).catch(() => {});
  await prisma.stockMovement.deleteMany({ where: { OR: [{ referenceType: "SALE", referenceId: { in: saleIds } }, { ingredientId }] } }).catch(() => {});
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { saleId: { in: saleIds } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequestId: { in: orIds } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { id: { in: orIds } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: saleIds } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: saleIds } } }).catch(() => {});
  await prisma.recipeItem.deleteMany({ where: { recipe: { productId } } }).catch(() => {});
  await prisma.recipe.deleteMany({ where: { productId } }).catch(() => {});
  await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
  await prisma.ingredient.deleteMany({ where: { id: ingredientId } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

const HUMAN_DIVERGENT = /divergentes|Revisão manual necessária/;

describe("UX-RC0 hard gate — orquestrador nega ação fabricada em registro DIVERGENT (server-side, DB-current)", () => {
  it("histórica PRONTA + Sale CONCLUIDA (R2-equivalente): projeção DIVERGENT/[]; COMPLETE fabricado ×5 ADMIN e ×5 OPERADOR → DENY, DB/efeitos/outbox inalterados", async () => {
    const saleId = await settledHistoric();
    const or = await mkOR({ status: "PRONTA", saleId, approvedAt: OLD, requestedFor: OLD, createdAt: OLD });
    const cid = `orderRequest:${or.id}`;
    expect(await projection(cid)).toEqual({ consistency: "DIVERGENT", kind: "SALE_CONCLUDED_ORDER_OPEN", actions: [] });
    const before = await snapshot(or.id, saleId);
    resetWaMock();
    for (const [who, uid] of [["ADMIN", adminId], ["OPERADOR", operId]] as const) {
      as(uid);
      for (let i = 0; i < 5; i++) {
        const r = await advanceOperationalOrderAction({ canonicalId: cid, action: "COMPLETE" });
        expect(r.ok, `${who} replay #${i + 1}`).toBe(false);
        if (!r.ok) expect(r.error).toMatch(HUMAN_DIVERGENT);
      }
      // outras ações mutativas fabricadas também negadas
      for (const action of ["MARK_READY", "START_DELIVERY", "START_PRODUCTION"] as const) {
        const r = await advanceOperationalOrderAction({ canonicalId: cid, action });
        expect(r.ok, `${who} ${action}`).toBe(false);
      }
    }
    expect(await snapshot(or.id, saleId)).toBe(before);
    expect(waState.sends).toBe(0);
    // reavaliação DB-current: ainda DIVERGENT (nada foi "reparado")
    expect((await projection(cid)).consistency).toBe("DIVERGENT");
  });

  it("histórica EM_PRODUCAO + Sale CONCLUIDA: MARK_READY/COMPLETE/START_PRODUCTION fabricados → DENY sem efeito", async () => {
    const saleId = await settledHistoric();
    const or = await mkOR({ status: "EM_PRODUCAO", saleId, approvedAt: OLD, requestedFor: OLD, createdAt: OLD });
    const cid = `orderRequest:${or.id}`;
    expect(await projection(cid)).toEqual({ consistency: "DIVERGENT", kind: "SALE_CONCLUDED_ORDER_OPEN", actions: [] });
    const before = await snapshot(or.id, saleId);
    resetWaMock();
    for (const action of ["MARK_READY", "COMPLETE", "START_PRODUCTION", "START_DELIVERY"] as const) {
      as(action === "COMPLETE" ? operId : adminId);
      const r = await advanceOperationalOrderAction({ canonicalId: cid, action });
      expect(r.ok, action).toBe(false);
      if (!r.ok) expect(r.error).toMatch(HUMAN_DIVERGENT);
    }
    // e diretamente no serviço (sem passar pela action): mesma autoridade
    await expect(advanceOperationalOrder(cid, "COMPLETE", { userId: adminId, role: "ADMIN" })).rejects.toThrow(HUMAN_DIVERGENT);
    expect(await snapshot(or.id, saleId)).toBe(before);
    expect(waState.sends).toBe(0);
  });

  it("standalone inválida ABERTA × progress ENTREGUE: COMPLETE ×5 / START_DELIVERY / MARK_READY fabricados → DENY, venda intacta", async () => {
    const s = await mkSale({ progress: "ENTREGUE", source: "LOJA" });
    const cid = `sale:${s.id}`;
    expect(await projection(cid)).toEqual({ consistency: "DIVERGENT", kind: "SALE_OPEN_PROGRESS_DELIVERED", actions: [] });
    const before = await snapshot(null, s.id);
    as(adminId);
    for (let i = 0; i < 5; i++) {
      const r = await advanceOperationalOrderAction({ canonicalId: cid, action: "COMPLETE" });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(HUMAN_DIVERGENT);
    }
    as(operId);
    for (const action of ["START_DELIVERY", "MARK_READY"] as const) {
      expect((await advanceOperationalOrderAction({ canonicalId: cid, action })).ok).toBe(false);
    }
    expect(await snapshot(null, s.id)).toBe(before);
  });

  it("canônica PRONTA + Sale ABERTA paga → COMPLETE = ALLOW (OR ENTREGUE, Sale CONCLUIDA, estoque/fidelidade exatamente 1)", async () => {
    const s = await mkSale();
    await pay(s.id);
    const or = await mkOR({ status: "PRONTA", saleId: s.id, approvedAt: new Date() });
    const cid = `orderRequest:${or.id}`;
    expect(await projection(cid)).toEqual({ consistency: "OK", kind: null, actions: ["COMPLETE"] });
    as(operId);
    const r = await advanceOperationalOrderAction({ canonicalId: cid, action: "COMPLETE" });
    expect(r.ok).toBe(true);
    const o = await prisma.orderRequest.findUniqueOrThrow({ where: { id: or.id } });
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: s.id } });
    expect(o.status).toBe("ENTREGUE");
    expect(sale.status).toBe("CONCLUIDA");
    expect(sale.closedById).toBe(operId);
    expect(await prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: s.id, type: "SAIDA" } })).toBe(1);
    expect(await prisma.loyaltyTransaction.count({ where: { saleId: s.id, type: "EARN" } })).toBe(1);
    expect((await projection(cid)).consistency).toBe("OK");
  });

  it("bridge: PRONTA DELIVERY + Sale ABERTA paga → START_DELIVERY (ALLOW, OR permanece PRONTA) → COMPLETE (ALLOW)", async () => {
    const s = await mkSale();
    await pay(s.id);
    const or = await mkOR({ status: "PRONTA", deliveryMode: "DELIVERY", saleId: s.id, approvedAt: new Date() });
    const cid = `orderRequest:${or.id}`;
    as(adminId);
    expect((await advanceOperationalOrderAction({ canonicalId: cid, action: "START_DELIVERY" })).ok).toBe(true);
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: or.id } })).status).toBe("PRONTA");
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: s.id } })).progress).toBe("SAIU_ENTREGA");
    expect((await projection(cid)).consistency).toBe("OK");
    expect((await advanceOperationalOrderAction({ canonicalId: cid, action: "COMPLETE" })).ok).toBe(true);
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: s.id } });
    expect(sale.status).toBe("CONCLUIDA");
    expect(await prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: s.id, type: "SAIDA" } })).toBe(1);
    expect(await prisma.loyaltyTransaction.count({ where: { saleId: s.id, type: "EARN" } })).toBe(1);
  });

  it("canônica ENTREGUE × CONCLUIDA (terminal OK, ex.: A07 pós-remediação): COMPLETE replay não é divergência — sem efeito duplicado", async () => {
    const s = await mkSale();
    await pay(s.id);
    const or = await mkOR({ status: "PRONTA", saleId: s.id, approvedAt: new Date() });
    const cid = `orderRequest:${or.id}`;
    as(adminId);
    expect((await advanceOperationalOrderAction({ canonicalId: cid, action: "COMPLETE" })).ok).toBe(true);
    const before = await snapshot(or.id, s.id);
    expect((await projection(cid)).consistency).toBe("OK");
    await advanceOperationalOrderAction({ canonicalId: cid, action: "COMPLETE" });
    expect(await snapshot(or.id, s.id)).toBe(before);
  });
});
