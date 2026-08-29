import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
// WhatsApp mockado — conta sends por evento (ZERO I/O real); prova que o send
// permanece FORA da $transaction (só é chamado pós-commit).
const wa = vi.hoisted(() => ({ byEvent: {} as Record<string, number> }));
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn(async (input: any) => {
    wa.byEvent[input?.event ?? "?"] = (wa.byEvent[input?.event ?? "?"] ?? 0) + 1;
    return { ok: true, status: "SENT", logId: "x" };
  }),
}));
function resetWa() { wa.byEvent = {}; }
// OPS/EXT-02: a notificação de resgate agora é INTENÇÃO de outbox (não send direto).
// Conta a intenção LOYALTY_REDEEM pelo telefone do cliente (único por teste).
async function redeemIntents(customerId: string | null): Promise<number> {
  if (!customerId) return 0;
  const c = await prisma.customer.findUnique({ where: { id: customerId }, select: { phone: true } });
  return prisma.outboundNotification.count({ where: { purpose: "LOYALTY_REDEEM", recipient: c?.phone ?? "__none__" } });
}

import { prisma } from "@/lib/prisma";
import {
  approveOrderRequest,
  setOrderRequestStatus,
} from "@/server/services/order-request.service";
import { concludeSale, concludeSaleCore } from "@/server/services/sales.service";

/**
 * DATA-018 (fix) — OrderRequest→ENTREGUE agora conclui a Sale pela primitive
 * canônica `concludeSaleCore` (SAIDA + EARN + closedAt/closedById), na MESMA tx
 * do claim DATA-010B (rollback atômico), idempotente. Postgres real, WhatsApp
 * mockado. Cleanup no finally. NÃO faz backfill nem toca histórico.
 */
const PFX = "data018-";
let adminId: string;
let ing1: string;
let ing2: string;
let productId: string;
let connBefore = 0;

async function conns(): Promise<number> {
  const r = await prisma.$queryRawUnsafe<{ c: bigint }[]>("SELECT count(*)::int AS c FROM pg_stat_activity");
  return Number(r[0].c);
}
async function cleanup() {
  await prisma.stockMovement.deleteMany({ where: { ingredient: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.outboundNotification.deleteMany({ where: { OR: [{ recipient: { startsWith: PFX } }, { recipient: "5514900000010" }] } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.coupon.deleteMany({ where: { description: { contains: `${PFX}` } } }).catch(() => {});
}

/** OrderRequest PENDENTE com o produto de ficha (+ customer opcional), aprovada → Sale ABERTA. */
async function encomendaAprovada(withCustomer: boolean, qty = 2): Promise<{ orderId: string; saleId: string; customerId: string | null }> {
  let customerId: string | null = null;
  if (withCustomer) {
    const c = await prisma.customer.create({ data: { name: `${PFX}c`, phone: `${PFX}${Math.floor(Math.random() * 1e6)}`, loyaltyPoints: 0 }, select: { id: true } });
    customerId = c.id;
  }
  const o = await prisma.orderRequest.create({
    data: {
      customerName: `${PFX}o`, customerPhone: "5514900000010", customerId,
      requestedFor: new Date(Date.now() + 86400000), deliveryMode: "PICKUP", status: "PENDENTE",
      items: { create: [{ productId, quantity: qty, unitPriceSnapshot: "10.00" }] },
    },
    select: { id: true },
  });
  const res = await approveOrderRequest(o.id, {} as any, adminId);
  return { orderId: o.id, saleId: res.saleId!, customerId };
}
async function toPronta(orderId: string) {
  await setOrderRequestStatus(orderId, "EM_PRODUCAO" as any, adminId);
  await setOrderRequestStatus(orderId, "PRONTA" as any, adminId);
}
async function saidas(saleId: string) { return prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: saleId, type: "SAIDA" } }); }
async function saidasByIng(saleId: string) { return prisma.stockMovement.groupBy({ by: ["ingredientId"], where: { referenceType: "SALE", referenceId: saleId, type: "SAIDA" }, _count: { _all: true } }); }
async function earns(saleId: string) { return prisma.loyaltyTransaction.count({ where: { saleId, type: "EARN" } }); }

beforeAll(async () => {
  const u = await prisma.user.upsert({ where: { email: `${PFX}a@t.local` }, update: {}, create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" }, select: { id: true } });
  adminId = u.id;
  await cleanup();
  const i1 = await prisma.ingredient.create({ data: { name: `${PFX}ing1`, category: "OUTRO" as any, unit: "KG" as any, unitCost: "1.0000" }, select: { id: true } });
  const i2 = await prisma.ingredient.create({ data: { name: `${PFX}ing2`, category: "OUTRO" as any, unit: "KG" as any, unitCost: "1.0000" }, select: { id: true } });
  ing1 = i1.id; ing2 = i2.id;
  const prod = await prisma.product.create({ data: { name: `${PFX}prod`, category: "EXTRAS" as any, salePrice: "10.00", totalCost: "5.0000", active: true }, select: { id: true } });
  productId = prod.id;
  const recipe = await prisma.recipe.create({ data: { productId }, select: { id: true } });
  // ficha multi-ingrediente: 3un de ing1 + 2un de ing2 por produto
  await prisma.recipeItem.createMany({ data: [
    { recipeId: recipe.id, ingredientId: ing1, quantity: "3.0000", unit: "KG" as any, unitCostSnapshot: "1.0000", totalCost: "3.0000" },
    { recipeId: recipe.id, ingredientId: ing2, quantity: "2.0000", unit: "KG" as any, unitCostSnapshot: "1.0000", totalCost: "2.0000" },
  ] });
  connBefore = await conns();
});
afterAll(async () => {
  await cleanup();
  await prisma.recipeItem.deleteMany({ where: { ingredient: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.recipe.deleteMany({ where: { product: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  const c = await conns();
  await prisma.$disconnect();
  expect(c).toBeLessThanOrEqual(connBefore + 3);
});

describe("DATA-018 (fix) — ENTREGUE conclui via concludeSaleCore", () => {
  it("1+2) Sale ABERTA → ENTREGUE → Sale CONCLUIDA + SAIDA correta + EARN correto + closedById", async () => {
    const { orderId, saleId, customerId } = await encomendaAprovada(true, 2);
    await toPronta(orderId);
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId);
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { status: true, closedAt: true, closedById: true } });
    expect(sale.status).toBe("CONCLUIDA");
    expect(sale.closedAt).not.toBeNull();
    expect(sale.closedById).toBe(adminId);               // closedById coerente (operador da entrega)
    expect(await saidas(saleId)).toBe(2);                // 2 ingredientes na ficha → 2 SAIDA
    expect(await earns(saleId)).toBe(1);                 // 2×R$10 = R$20 → 1 EARN (20 pontos)
    const pts = (await prisma.customer.findUniqueOrThrow({ where: { id: customerId! }, select: { loyaltyPoints: true } })).loyaltyPoints;
    expect(pts).toBe(20);
  });

  it("10) multi-ingrediente → exatamente 1 SAIDA por ingrediente", async () => {
    const { orderId, saleId } = await encomendaAprovada(false, 2);
    await toPronta(orderId);
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId);
    const g = await saidasByIng(saleId);
    expect(g.length).toBe(2);                            // ing1 + ing2
    expect(g.every((x) => x._count._all === 1)).toBe(true); // 1 SAIDA por ingrediente
  });

  it("3) Sale já CONCLUIDA (PDV) → ENTREGUE → 0 novo efeito (SAIDA/EARN não duplicam)", async () => {
    const { orderId, saleId } = await encomendaAprovada(true, 2);
    await toPronta(orderId);
    await concludeSale(saleId, adminId);                 // operador concluiu no PDV
    const s0 = await saidas(saleId), e0 = await earns(saleId);
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId);
    expect(await saidas(saleId)).toBe(s0);               // não duplica
    expect(await earns(saleId)).toBe(e0);
  });

  it("4+5) Sale já CONCLUIDA → ENTREGUE NÃO altera closedAt nem closedById originais", async () => {
    const { orderId, saleId } = await encomendaAprovada(false, 2);
    await toPronta(orderId);
    await concludeSale(saleId, adminId);
    const before = await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { closedAt: true, closedById: true } });
    await new Promise((r) => setTimeout(r, 30));
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId);
    const after = await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { closedAt: true, closedById: true } });
    expect(after.closedAt!.getTime()).toBe(before.closedAt!.getTime()); // closedAt ORIGINAL preservado
    expect(after.closedById).toBe(before.closedById);                   // closedById ORIGINAL preservado
  });

  it("6+12) concorrente 2× ENTREGUE → 1 conclusão (SAIDA por ingrediente=1), DATA-010B preservado (5 rodadas)", async () => {
    let bad = 0;
    for (let r = 0; r < 5; r++) {
      const { orderId, saleId } = await encomendaAprovada(false, 2);
      await toPronta(orderId);
      await Promise.allSettled([
        setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId),
        setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId),
      ]);
      const g = await saidasByIng(saleId);
      const okStatus = (await prisma.orderRequest.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } })).status === "ENTREGUE";
      const okSale = (await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { status: true } })).status === "CONCLUIDA";
      if (!(okStatus && okSale && g.length === 2 && g.every((x) => x._count._all === 1))) bad++;
    }
    expect(bad).toBe(0); // nunca duplica a baixa; sempre coerente
  });

  it("7) retry sequencial ENTREGUE → idempotente, 0 novo efeito", async () => {
    const { orderId, saleId } = await encomendaAprovada(false, 2);
    await toPronta(orderId);
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId);
    const s0 = await saidas(saleId), e0 = await earns(saleId);
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId); // idempotente (já ENTREGUE)
    expect(await saidas(saleId)).toBe(s0);
    expect(await earns(saleId)).toBe(e0);
  });

  it("8+9) falha no core após o claim → rollback total (PRONTA, Sale ABERTA, 0 efeito); retry conclui 1×", async () => {
    const { orderId, saleId } = await encomendaAprovada(false, 2);
    await toPronta(orderId);
    // Força concludeSaleCore a lançar: remove os itens da Sale (core exige ≥1 item).
    await prisma.saleItem.deleteMany({ where: { saleId } });
    let threw = false;
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId).catch(() => { threw = true; });
    expect(threw).toBe(true);
    // rollback: OrderRequest continua PRONTA, Sale continua ABERTA, 0 efeito
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } })).status).toBe("PRONTA");
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { status: true } })).status).toBe("ABERTA");
    expect(await saidas(saleId)).toBe(0);
    expect(await earns(saleId)).toBe(0);
    // retry após restaurar 1 item → conclui exatamente 1×
    await prisma.saleItem.create({ data: { saleId, productId, quantity: 1, unitPrice: "10.00", unitCost: "5.0000", totalPrice: "10.00", totalCost: "5.0000" } });
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { status: true } })).status).toBe("CONCLUIDA");
    expect(await saidas(saleId)).toBe(2); // 1 produto → 2 ingredientes
  });

  it("11) loyalty threshold/resgate coerente: encomenda grande cruza 100 pts → cupom gerado, saldo correto", async () => {
    // 11 un × R$10 = R$110 → 110 pontos → cruza 100 → 1 resgate (cupom R$10), saldo 10
    const { orderId, saleId, customerId } = await encomendaAprovada(true, 11);
    await toPronta(orderId);
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId);
    expect(await earns(saleId)).toBe(1);
    const redeems = await prisma.loyaltyTransaction.count({ where: { customerId: customerId!, type: "REDEEM" } });
    expect(redeems).toBe(1); // 1 resgate ao cruzar o limiar
    const pts = (await prisma.customer.findUniqueOrThrow({ where: { id: customerId! }, select: { loyaltyPoints: true } })).loyaltyPoints;
    expect(pts).toBe(10); // 110 - 100 = 10
  });
});

// ===================== PONTO 1 — invariante saleId (fail-closed) =====================
describe("DATA-018 micro-gate — invariante saleId em ENTREGUE (fail-closed)", () => {
  it("PRONTA + saleId NULL → ENTREGUE → BusinessError, continua PRONTA, 0 efeito, 0 WhatsApp", async () => {
    // OrderRequest moderna nunca chega aqui sem Sale; forçamos o estado inválido.
    const o = await prisma.orderRequest.create({
      data: { customerName: `${PFX}o`, customerPhone: "5514900000010", requestedFor: new Date(Date.now() + 86400000), deliveryMode: "PICKUP", status: "PRONTA", saleId: null },
      select: { id: true },
    });
    resetWa();
    let threw = false; let msg = "";
    await setOrderRequestStatus(o.id, "ENTREGUE" as any, adminId).catch((e) => { threw = true; msg = e?.message ?? ""; });
    await new Promise((r) => setTimeout(r, 40));
    expect(threw).toBe(true);
    expect(msg).toContain("sem venda vinculada");
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: o.id }, select: { status: true } })).status).toBe("PRONTA");
    expect(Object.keys(wa.byEvent).length).toBe(0); // nenhum WhatsApp
  });
});

// ===================== PONTO 2 — notificação de resgate de fidelidade =====================
describe("DATA-018 micro-gate — notificação de resgate (pós-commit, só vencedor)", () => {
  it("Sale ABERTA com novo redeem → 1 redeem + 1 notificação LOYALTY_REDEEM", async () => {
    const { orderId, saleId, customerId } = await encomendaAprovada(true, 11); // 110pts → cruza 100
    await toPronta(orderId);
    resetWa();
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId);
    expect(await prisma.loyaltyTransaction.count({ where: { customerId: customerId!, type: "REDEEM" } })).toBe(1);
    expect(await redeemIntents(customerId)).toBe(1); // exatamente 1 intenção de notificação
    void saleId;
  });

  it("Sale já CONCLUIDA → ENTREGUE → concludeSaleCore no-op → 0 novo redeem + intenção não duplica", async () => {
    const { orderId, saleId, customerId } = await encomendaAprovada(true, 11);
    await toPronta(orderId);
    await concludeSale(saleId, adminId); // conclui no PDV (enfileira 1 intenção de resgate)
    const before = await redeemIntents(customerId);
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId); // no-op (Sale já CONCLUIDA)
    expect(await prisma.loyaltyTransaction.count({ where: { customerId: customerId!, type: "REDEEM" } })).toBe(1); // 0 novo redeem
    expect(before).toBe(1);
    expect(await redeemIntents(customerId)).toBe(before); // ENTREGUE não adiciona nova intenção
  });

  it("retry de ENTREGUE → intenção de resgate não duplica", async () => {
    const { orderId, customerId } = await encomendaAprovada(true, 11);
    await toPronta(orderId);
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId);
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId); // idempotente
    expect(await redeemIntents(customerId)).toBe(1);
  });

  it("concorrência 2× ENTREGUE (com redeem) → no máximo 1 intenção (5 rodadas)", async () => {
    let maxRedeem = 0;
    for (let r = 0; r < 5; r++) {
      const { orderId, customerId } = await encomendaAprovada(true, 11);
      await toPronta(orderId);
      await Promise.allSettled([
        setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId),
        setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId),
      ]);
      maxRedeem = Math.max(maxRedeem, await redeemIntents(customerId));
    }
    expect(maxRedeem).toBe(1); // só o vencedor cria a intenção
  });

  it("rollback do core → 0 intenção de resgate", async () => {
    const { orderId, saleId, customerId } = await encomendaAprovada(true, 11);
    await toPronta(orderId);
    await prisma.saleItem.deleteMany({ where: { saleId } }); // força concludeSaleCore a lançar
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId).catch(() => {});
    expect(await redeemIntents(customerId)).toBe(0); // tx lançou antes do commit → nenhuma intenção
    // limpa: restaura item e conclui (evita residual PRONTA com Sale sem item)
    await prisma.saleItem.create({ data: { saleId, productId, quantity: 1, unitPrice: "10.00", unitCost: "5.0000", totalPrice: "10.00", totalCost: "5.0000" } }).catch(() => {});
  });
});
