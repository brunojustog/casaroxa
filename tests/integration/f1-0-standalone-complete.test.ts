/**
 * F1.0 — CARACTERIZAÇÃO (branch UX): COMPLETE do OperationalOrder em venda PURA × encomenda vinculada.
 *
 * Só REGISTRA o comportamento atual do orchestrator (B2.5/B3.1) e do read model. Nenhuma assertiva
 * expressa comportamento desejado. Fixtures escopadas por prefixo `f10c-`; deltas locais.
 * Banco real de staging (5544). NUNCA produção.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => { class BusinessError extends Error {} return { BusinessError }; });
vi.mock("@/server/services/whatsapp.service", async (orig) =>
  (await import("./whatsapp-mock")).whatsappMockFactory(orig),
);
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

import { prisma } from "@/lib/prisma";
import { advanceOperationalOrder } from "@/server/services/operational-order-orchestrator.service";
import { getOperationalOrder, type OperationalActor } from "@/server/services/operational-order.service";
import { deriveOperationalStatus } from "@/domain/operational-order";
import { deriveCapabilities } from "@/domain/operational-capabilities";
import { approveOrderRequest } from "@/server/services/order-request.service";

const PFX = "f10c-";
const ACTOR: OperationalActor = { userId: "", role: "OPERADOR" };
let productId = "";
let ingredientId = "";
let customerId = "";

async function cleanup() {
  const sales = await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } });
  const ids = sales.map((s) => s.id);
  await prisma.outboundNotification.deleteMany({ where: { recipient: { startsWith: "5596" } } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.stockMovement.deleteMany({ where: { OR: [{ referenceId: { in: ids } }, { referenceType: `${PFX}seed` }] } }).catch(() => {});
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
  await prisma.recipeItem.deleteMany({ where: { recipe: { product: { name: { startsWith: PFX } } } } }).catch(() => {});
  await prisma.recipe.deleteMany({ where: { product: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
}

beforeAll(async () => {
  await cleanup();
  ACTOR.userId = (await prisma.user.upsert({ where: { email: `${PFX}a@t.local` }, update: {}, create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  ingredientId = (await prisma.ingredient.create({ data: { name: `${PFX}ing`, category: "OUTRO" as never, unit: "KG" as never, unitCost: "1.0000" }, select: { id: true } })).id;
  await prisma.stockMovement.create({ data: { ingredientId, type: "ENTRADA", quantity: "50.0000", referenceType: `${PFX}seed` } });
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "10.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  const recipe = await prisma.recipe.create({ data: { productId }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: recipe.id, ingredientId, quantity: "1.0000", unit: "KG" as never, unitCostSnapshot: "1.0000", totalCost: "1.00" } });
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: `5596${String(Date.now()).slice(-8)}`, loyaltyPoints: 0 }, select: { id: true } })).id;
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

const saidas = (id: string) => prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: id, type: "SAIDA" } });
const earns = (id: string) => prisma.loyaltyTransaction.count({ where: { saleId: id, type: "EARN" } });
async function snap(id: string) {
  return prisma.sale.findUniqueOrThrow({ where: { id }, select: { status: true, progress: true, closedAt: true, closedById: true } });
}
async function payInFull(id: string) {
  await prisma.salePayment.create({ data: { saleId: id, method: "PIX", amount: "10.00", feePercent: "0", feeAmount: "0", netAmount: "10.00" } });
}
async function standaloneSale() {
  const sale = await prisma.sale.create({ data: { status: "ABERTA", customerName: `${PFX}s`, customerId, source: "LOJA" }, select: { id: true } });
  await prisma.saleItem.create({ data: { saleId: sale.id, productId, quantity: "1.0000", unitPrice: "10.00", unitCost: "1.00", totalPrice: "10.00", totalCost: "1.00" } });
  return sale.id;
}

describe("F1.0 §6–§7 — venda PURA → OperationalOrder → COMPLETE (caracterização, branch UX — pós-sync F1.1)", () => {
  it("F1.1 (DATA-031): COMPLETE via orchestrator em venda pura NÃO PAGA é NEGADO (gate de quitação); Sale ABERTA, progress inalterado, sem closedAt/SAIDA/EARN", async () => {
    const id = await standaloneSale();
    const cid = `sale:${id}`;
    const before = await getOperationalOrder(cid, ACTOR);
    expect(before?.status).toBe("RECEBIDO");
    expect(before?.consistency).toBe("OK");

    await advanceOperationalOrder(cid, "CONFIRM", ACTOR);
    await advanceOperationalOrder(cid, "START_PRODUCTION", ACTOR);
    await advanceOperationalOrder(cid, "MARK_READY", ACTOR);
    await expect(advanceOperationalOrder(cid, "COMPLETE", ACTOR)).rejects.toThrow(/Venda ainda não paga/);

    const s = await snap(id);
    expect(s.progress).toBe("PRONTO");        // ← progresso NÃO avança em DENY (rollback atômico)
    expect(s.status).toBe("ABERTA");
    expect(s.closedAt).toBeNull();
    expect(s.closedById).toBeNull();
    expect(await saidas(id)).toBe(0);
    expect(await earns(id)).toBe(0);
    const after = await getOperationalOrder(cid, ACTOR);
    expect(after?.status).toBe("PRONTO");
  });

  it("F1.1 (DATA-031): COMPLETE via orchestrator em venda pura PAGA = conclusão canônica: Sale CONCLUIDA + closedAt + closedById = ator + SAIDA + EARN; read model ENTREGUE · OK · terminal", async () => {
    const id = await standaloneSale();
    await payInFull(id);
    const cid = `sale:${id}`;
    await advanceOperationalOrder(cid, "CONFIRM", ACTOR);
    await advanceOperationalOrder(cid, "START_PRODUCTION", ACTOR);
    await advanceOperationalOrder(cid, "MARK_READY", ACTOR);
    const res = await advanceOperationalOrder(cid, "COMPLETE", ACTOR);
    expect(res).toMatchObject({ kind: "sale", action: "COMPLETE", applied: "ENTREGUE" });

    const s = await snap(id);
    expect(s.progress).toBe("ENTREGUE");
    expect(s.status).toBe("CONCLUIDA");       // ← conclusão canônica (DATA-031 FIXED)
    expect(s.closedAt).not.toBeNull();
    expect(s.closedById).toBe(ACTOR.userId);  // ← ator propagado pelo orchestrator
    expect(await saidas(id)).toBe(1);
    expect(await earns(id)).toBe(1);

    const after = await getOperationalOrder(cid, ACTOR);
    expect(after?.status).toBe("ENTREGUE");
    expect(after?.consistency).toBe("OK");
    const caps = deriveCapabilities({ status: after!.status, kind: "sale", deliveryMode: null, consistency: after!.consistency, role: "OPERADOR" });
    expect(caps.terminal).toBe(true);
    expect(caps.actions).toEqual([]);
  });

  it("F1.1-UX (doc 131): read model puro — ABERTA×ENTREGUE (sem closedAt) → DIVERGENT (estado impossivel hoje, DATA-031 historico); CONCLUIDA×NOVO manual → DIVERGENT (UX-KDS-02: entrega nao registrada), PDV → OK; vinculada PRONTA×CONCLUIDA → DIVERGENT", () => {
    const a = deriveOperationalStatus({ orderRequestStatus: null, saleStatus: "ABERTA", saleProgress: "ENTREGUE" });
    expect(a).toMatchObject({ status: "ENTREGUE", consistency: "DIVERGENT" });
    expect(a.divergence?.kind).toBe("SALE_OPEN_PROGRESS_DELIVERED");
    // UX-KDS-02 (doc 140): conclusão ECONÔMICA não é entrega. Manual sem entrega registrada → revisão; PDV (entrega no ato) → ENTREGUE OK.
    expect(deriveOperationalStatus({ orderRequestStatus: null, saleStatus: "CONCLUIDA", saleProgress: "NOVO" })).toMatchObject({ status: "RECEBIDO", consistency: "DIVERGENT", divergence: { kind: "SALE_CONCLUDED_FULFILLMENT_UNRECORDED" } });
    expect(deriveOperationalStatus({ orderRequestStatus: null, saleStatus: "CONCLUIDA", saleProgress: "NOVO", openedInPdv: true })).toMatchObject({ status: "ENTREGUE", consistency: "OK" });
    expect(deriveOperationalStatus({ orderRequestStatus: "PRONTA", saleStatus: "CONCLUIDA", saleProgress: "NOVO" }).consistency).toBe("DIVERGENT");
  });

  it("CARACTERIZA (preservado): servidor não valida ORDEM de estágio — COMPLETE direto em RECEBIDO (NOVO→ENTREGUE) em venda PAGA é aceito e conclui canonicamente", async () => {
    const id = await standaloneSale();
    await payInFull(id);
    const res = await advanceOperationalOrder(`sale:${id}`, "COMPLETE", ACTOR);
    expect(res.applied).toBe("ENTREGUE");
    expect((await snap(id)).progress).toBe("ENTREGUE");
    expect((await snap(id)).status).toBe("CONCLUIDA"); // F1.1: terminal ⇒ conclusão (sem validação de ordem de estágio — gap de UX, não de domínio)
  });
});

describe("F1.0 §9 — encomenda VINCULADA → COMPLETE = conclusão canônica (B3.1, preservar)", () => {
  it("OR PRONTA (PICKUP) → COMPLETE: OR ENTREGUE, Sale CONCLUIDA + closedAt/closedById + SAIDA + EARN; read model ENTREGUE e OK (F1.1-UX: conclusão canônica não toca progress — não é divergência)", async () => {
    const or = await prisma.orderRequest.create({
      data: { customerName: `${PFX}o`, customerPhone: `5596${String(Date.now()).slice(-8)}`, customerId, requestedFor: new Date(Date.now() + 864e5), deliveryMode: "PICKUP", status: "PENDENTE", source: "SITE", kind: "SEMANAL", items: { create: [{ productId, quantity: 1, unitPriceSnapshot: "10.00" }] } },
      select: { id: true },
    });
    const appr = await approveOrderRequest(or.id, { adminNotes: null }, ACTOR.userId);
    const saleId = appr.saleId!;
    const cid = `orderRequest:${or.id}`;
    await advanceOperationalOrder(cid, "START_PRODUCTION", ACTOR);
    await advanceOperationalOrder(cid, "MARK_READY", ACTOR);
    const bal0 = await saidas(saleId);
    const res = await advanceOperationalOrder(cid, "COMPLETE", ACTOR);
    expect(res).toMatchObject({ kind: "orderRequest", action: "COMPLETE", applied: "ENTREGUE" });

    const orAfter = await prisma.orderRequest.findUniqueOrThrow({ where: { id: or.id }, select: { status: true } });
    expect(orAfter.status).toBe("ENTREGUE");
    const s = await snap(saleId);
    expect(s.status).toBe("CONCLUIDA");
    expect(s.closedAt).not.toBeNull();
    expect(s.closedById).toBe(ACTOR.userId);
    expect(s.progress).toBe("NOVO");           // conclusão canônica NÃO toca Sale.progress
    expect(await saidas(saleId)).toBe(bal0 + 1);
    expect(await earns(saleId)).toBe(1);
    const rm = await getOperationalOrder(cid, ACTOR);
    expect(rm?.status).toBe("ENTREGUE");
    // CARACTERIZA (gap do read model): a conclusão canônica NÃO sincroniza Sale.progress (fica NOVO →
    // PROGRESS_MAP.NOVO = RECEBIDO ≠ ENTREGUE) → deriveOperationalStatus devolve DIVERGENT para uma
    // encomenda concluída pelo caminho correto. O unit test da UX só cobre ENTREGUE×CONCLUIDA×ENTREGUE.
    expect(rm?.consistency).toBe("OK");
    expect(deriveOperationalStatus({ orderRequestStatus: "ENTREGUE", saleStatus: "CONCLUIDA", saleProgress: "NOVO" }).consistency).toBe("OK"); // F1.1-UX (doc 131): progress da Sale vinculada nao e invariante de igualdade
    expect(deriveOperationalStatus({ orderRequestStatus: "ENTREGUE", saleStatus: "CONCLUIDA", saleProgress: "ENTREGUE" }).consistency).toBe("OK");
    const caps = deriveCapabilities({ status: rm!.status, kind: "orderRequest", deliveryMode: "PICKUP", consistency: rm!.consistency, role: "OPERADOR" });
    expect(caps.terminal).toBe(true); // terminal vence a divergência (sem ação; aviso só para ADMIN)
  });
});
