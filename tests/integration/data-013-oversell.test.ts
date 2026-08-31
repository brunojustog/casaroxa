import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn(async () => ({ ok: true, status: "SENT", logId: "x" })) }));
vi.mock("@/server/services/outbound-notification.service", async (orig) => {
  const actual = await orig<any>();
  return { ...actual, enqueueOutbound: vi.fn().mockResolvedValue(undefined) };
});

import { prisma } from "@/lib/prisma";
import { reserveSalesEventItems, cleanupExpiredReservations } from "@/server/services/sales-event.service";
import { concludeSale } from "@/server/services/sales.service";

/**
 * DATA-013A + DATA-013C — suíte definitiva (pós-fix).
 * A: claim atômico de capacidade (produto + janela) via UPDATE condicional.
 * C: expiração/cleanup seguro (claim atômico ABERTA→CANCELADA antes de devolver
 *    capacidade; corrida cleanup×pagamento resolvida em exatamente um resultado).
 * DATA-013B (estoque físico de ingrediente) NÃO é gate — fora de escopo.
 */
const PFX = "data013-";
let adminId: string;

type Prod = { productId: string; ingredientId: string };
async function createProduct(tag: string): Promise<Prod> {
  const ing = await prisma.ingredient.create({ data: { name: `${PFX}ing-${tag}`, category: "OUTRO" as any, unit: "UNIDADE" as any, unitCost: "1.0000" }, select: { id: true } });
  const prod = await prisma.product.create({ data: { name: `${PFX}prod-${tag}`, category: "EXTRAS" as any, salePrice: "10.00" }, select: { id: true } });
  const rec = await prisma.recipe.create({ data: { productId: prod.id }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: rec.id, ingredientId: ing.id, quantity: "1.0000", unit: "UNIDADE" as any, unitCostSnapshot: "1.0000", totalCost: "1.00" } });
  return { productId: prod.id, ingredientId: ing.id };
}
async function mkEvent(products: Array<{ productId: string; limit: number }>, capacity: number) {
  const ev = await prisma.salesEvent.create({ data: { name: `${PFX}ev`, eventDate: new Date(), status: "OPEN", opensAt: new Date(Date.now() - 3600e3), closesAt: new Date(Date.now() + 3600e3), reservationTimeoutMinutes: 120 }, select: { id: true } });
  const win = await prisma.salesEventWindow.create({ data: { salesEventId: ev.id, kind: "PICKUP" as any, label: "w", startsAt: new Date(), endsAt: new Date(Date.now() + 3600e3), capacity, reservedCount: 0 }, select: { id: true } });
  for (const p of products) await prisma.salesEventProduct.create({ data: { salesEventId: ev.id, productId: p.productId, quantityLimit: p.limit, reservedQty: 0 } });
  return { eventId: ev.id, windowId: win.id };
}
function reserve(eventId: string, windowId: string, items: Array<{ productId: string; quantity: number }>) {
  return prisma.$transaction((tx) => reserveSalesEventItems(tx, { salesEventId: eventId, salesEventWindowId: windowId, items }));
}
async function reservedQty(eventId: string, productId: string): Promise<number> {
  const sep = await prisma.salesEventProduct.findFirstOrThrow({ where: { salesEventId: eventId, productId }, select: { reservedQty: true } });
  return sep.reservedQty;
}
async function reservedCount(windowId: string): Promise<number> {
  const w = await prisma.salesEventWindow.findUniqueOrThrow({ where: { id: windowId }, select: { reservedCount: true } });
  return w.reservedCount;
}
/** Cria uma Sale de pré-venda ABERTA já reservada (usa o caminho real de reserva). */
async function makeReservedSale(eventId: string, windowId: string, p: Prod, qty: number, expiresInMs: number): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const { reservationExpiresAt } = await reserveSalesEventItems(tx, { salesEventId: eventId, salesEventWindowId: windowId, items: [{ productId: p.productId, quantity: qty }] });
    const s = await tx.sale.create({ data: { status: "ABERTA", customerName: `${PFX}s`, salesEventId: eventId, salesEventWindowId: windowId, reservationExpiresAt: new Date(Date.now() + expiresInMs) }, select: { id: true } });
    await tx.saleItem.create({ data: { saleId: s.id, productId: p.productId, quantity: qty.toFixed(4), unitPrice: "10.00", unitCost: "1.00", totalPrice: (qty * 10).toFixed(2), totalCost: (qty).toFixed(2) } });
    void reservationExpiresAt;
    return s.id;
  });
}
async function countSaidas(ingredientId: string): Promise<number> {
  return prisma.stockMovement.count({ where: { ingredientId, type: "SAIDA" } });
}

async function clearAll() {
  await prisma.stockMovement.deleteMany({ where: { ingredient: { name: { startsWith: PFX } } } });
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.salesEventProduct.deleteMany({ where: { salesEvent: { name: { startsWith: PFX } } } });
  await prisma.salesEventWindow.deleteMany({ where: { salesEvent: { name: { startsWith: PFX } } } });
  await prisma.salesEvent.deleteMany({ where: { name: { startsWith: PFX } } });
}
async function dropCatalog() {
  await prisma.recipeItem.deleteMany({ where: { recipe: { product: { name: { startsWith: PFX } } } } });
  await prisma.recipe.deleteMany({ where: { product: { name: { startsWith: PFX } } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } });
}

beforeAll(async () => {
  const { seedUsers } = await import("./fixtures");
  ({ adminId } = await seedUsers());
  await clearAll();
  await dropCatalog();
});
afterAll(async () => {
  await clearAll();
  await dropCatalog();
  await prisma.$disconnect();
});
beforeEach(async () => { await clearAll(); await dropCatalog(); });

describe("DATA-013A — capacidade atômica", () => {
  it("(20a) limit=1, 2 reservas concorrentes → EXATAMENTE 1 sucesso, reservedQty=1", async () => {
    const p = await createProduct("a");
    const { eventId, windowId } = await mkEvent([{ productId: p.productId, limit: 1 }], 0);
    const r = await Promise.allSettled([reserve(eventId, windowId, [{ productId: p.productId, quantity: 1 }]), reserve(eventId, windowId, [{ productId: p.productId, quantity: 1 }])]);
    const ok = r.filter((x) => x.status === "fulfilled").length;
    expect(ok).toBe(1);
    expect(await reservedQty(eventId, p.productId)).toBe(1);
  });

  it("(20b) limit=10, 20 reservas de 1 concorrentes → EXATAMENTE 10 sucessos, reservedQty=10", async () => {
    const p = await createProduct("b");
    const { eventId, windowId } = await mkEvent([{ productId: p.productId, limit: 10 }], 0);
    const r = await Promise.allSettled(Array.from({ length: 20 }, () => reserve(eventId, windowId, [{ productId: p.productId, quantity: 1 }])));
    const ok = r.filter((x) => x.status === "fulfilled").length;
    expect(ok).toBe(10);
    expect(await reservedQty(eventId, p.productId)).toBe(10);
  });

  it("(6) quantityLimit=0 → nenhuma unidade disponível (não é ilimitado): reserva falha", async () => {
    const p = await createProduct("z");
    const { eventId, windowId } = await mkEvent([{ productId: p.productId, limit: 0 }], 0);
    await expect(reserve(eventId, windowId, [{ productId: p.productId, quantity: 1 }])).rejects.toThrow(/insuficiente|restam 0/i);
    expect(await reservedQty(eventId, p.productId)).toBe(0);
  });

  it("(23) quantidade>1: limit=5, A pede 3 e B pede 3 → exatamente uma reserva", async () => {
    const p = await createProduct("q");
    const { eventId, windowId } = await mkEvent([{ productId: p.productId, limit: 5 }], 0);
    const r = await Promise.allSettled([reserve(eventId, windowId, [{ productId: p.productId, quantity: 3 }]), reserve(eventId, windowId, [{ productId: p.productId, quantity: 3 }])]);
    const ok = r.filter((x) => x.status === "fulfilled").length;
    expect(ok).toBe(1);
    expect(await reservedQty(eventId, p.productId)).toBe(3);
  });

  it("(22a) produto tem capacidade mas JANELA cheia → reserva falha e produto NÃO incrementa", async () => {
    const p = await createProduct("wf");
    const { eventId, windowId } = await mkEvent([{ productId: p.productId, limit: 100 }], 1);
    // preenche a janela (capacity=1) com 1 pedido
    await reserve(eventId, windowId, [{ productId: p.productId, quantity: 1 }]);
    expect(await reservedCount(windowId)).toBe(1);
    // 2º pedido: janela cheia → deve falhar; produto NÃO deve subir de 1 para 2
    await expect(reserve(eventId, windowId, [{ productId: p.productId, quantity: 1 }])).rejects.toThrow(/cheia/i);
    expect(await reservedQty(eventId, p.productId)).toBe(1); // só a 1ª reserva contou
    expect(await reservedCount(windowId)).toBe(1);
  });

  it("(22b/24) carrinho multi-item com 1 esgotado → ZERO incremento em todos (rollback) e janela intacta", async () => {
    const a = await createProduct("A");
    const b = await createProduct("B");
    const c = await createProduct("C");
    // A e B com folga; C esgotado (limit=0)
    const { eventId, windowId } = await mkEvent([{ productId: a.productId, limit: 10 }, { productId: b.productId, limit: 10 }, { productId: c.productId, limit: 0 }], 0);
    await expect(reserve(eventId, windowId, [{ productId: a.productId, quantity: 1 }, { productId: b.productId, quantity: 1 }, { productId: c.productId, quantity: 1 }])).rejects.toThrow(/insuficiente|restam 0/i);
    expect(await reservedQty(eventId, a.productId)).toBe(0);
    expect(await reservedQty(eventId, b.productId)).toBe(0);
    expect(await reservedQty(eventId, c.productId)).toBe(0);
    expect(await reservedCount(windowId)).toBe(0);
  });

  it("(21) cross-channel: checkout×checkout na mesma capacidade → soma nunca fura (só o online reserva)", async () => {
    // A reserva de pré-venda só existe no checkout online (reserveSalesEventItems).
    // Balcão/PDV e aprovação de OrderRequest NÃO tocam reservedQty (documentado no doc 69).
    const p = await createProduct("cc");
    const { eventId, windowId } = await mkEvent([{ productId: p.productId, limit: 3 }], 0);
    const r = await Promise.allSettled(Array.from({ length: 8 }, () => reserve(eventId, windowId, [{ productId: p.productId, quantity: 1 }])));
    const ok = r.filter((x) => x.status === "fulfilled").length;
    expect(ok).toBe(3);
    expect(await reservedQty(eventId, p.productId)).toBe(3);
  });
});

describe("DATA-013C — expiração/cleanup seguro", () => {
  it("(25) reserva expira → cleanup devolve capacidade EXATAMENTE uma vez; nova reserva pode usá-la", async () => {
    const p = await createProduct("ex");
    const { eventId, windowId } = await mkEvent([{ productId: p.productId, limit: 1 }], 0);
    await makeReservedSale(eventId, windowId, p, 1, -60e3); // já expirada
    expect(await reservedQty(eventId, p.productId)).toBe(1);
    // nova reserva antes do cleanup: bloqueada (capacidade presa)
    await expect(reserve(eventId, windowId, [{ productId: p.productId, quantity: 1 }])).rejects.toThrow(/insuficiente|restam 0/i);
    const released = await cleanupExpiredReservations();
    expect(released).toBe(1);
    expect(await reservedQty(eventId, p.productId)).toBe(0);
    // cleanup idempotente: 2ª passada não libera de novo
    expect(await cleanupExpiredReservations()).toBe(0);
    // capacidade liberada é reutilizável
    await reserve(eventId, windowId, [{ productId: p.productId, quantity: 1 }]);
    expect(await reservedQty(eventId, p.productId)).toBe(1);
  });

  it("(26) PAGAMENTO vence cleanup → capacidade NÃO volta", async () => {
    const p = await createProduct("pay");
    const { eventId, windowId } = await mkEvent([{ productId: p.productId, limit: 1 }], 0);
    const saleId = await makeReservedSale(eventId, windowId, p, 1, -60e3); // expirada, mas...
    // pagamento conclui ANTES do cleanup
    const closed = await concludeSale(saleId, adminId);
    expect(closed.status).toBe("CONCLUIDA");
    const released = await cleanupExpiredReservations();
    expect(released).toBe(0); // Sale já não está ABERTA → cleanup não age
    expect(await reservedQty(eventId, p.productId)).toBe(1); // capacidade permanece consumida
    expect(await reservedCount(windowId)).toBe(1);
  });

  it("(27) CLEANUP vence pagamento → conclusão posterior é no-op (não vira venda, não reconsome capacidade)", async () => {
    const p = await createProduct("clw");
    const { eventId, windowId } = await mkEvent([{ productId: p.productId, limit: 1 }], 0);
    const saleId = await makeReservedSale(eventId, windowId, p, 1, -60e3);
    const released = await cleanupExpiredReservations();
    expect(released).toBe(1);
    expect(await reservedQty(eventId, p.productId)).toBe(0); // liberada
    const saidasAntes = await countSaidas(p.ingredientId);
    // pagamento chega DEPOIS: concludeSaleCore vê status!=ABERTA → concluded:false, sem efeitos
    const closed = await concludeSale(saleId, adminId);
    expect(closed.status).toBe("CANCELADA"); // permanece cancelada
    expect(await countSaidas(p.ingredientId)).toBe(saidasAntes); // nenhuma SAIDA nova
    expect(await reservedQty(eventId, p.productId)).toBe(0); // NÃO reconsumiu capacidade
  });

  it("(13/19) dois cleanups simultâneos → exatamente um libera; decremento uma única vez", async () => {
    const p = await createProduct("cc2");
    const { eventId, windowId } = await mkEvent([{ productId: p.productId, limit: 2 }], 0);
    await makeReservedSale(eventId, windowId, p, 1, -60e3);
    await makeReservedSale(eventId, windowId, p, 1, -60e3);
    expect(await reservedQty(eventId, p.productId)).toBe(2);
    const [a, b] = await Promise.all([cleanupExpiredReservations(), cleanupExpiredReservations()]);
    expect(a + b).toBe(2); // 2 reservas liberadas no total, sem dupla contagem
    expect(await reservedQty(eventId, p.productId)).toBe(0);
    expect(await reservedCount(windowId)).toBe(0);
  });

  it("(14) atomicidade: falha após decremento parcial → ROLLBACK total (nada de produto devolvido com janela presa)", async () => {
    const p = await createProduct("atom");
    const { eventId, windowId } = await mkEvent([{ productId: p.productId, limit: 1 }], 5);
    const saleId = await makeReservedSale(eventId, windowId, p, 1, -60e3);
    expect(await reservedQty(eventId, p.productId)).toBe(1);
    expect(await reservedCount(windowId)).toBe(1);
    // simula falha DENTRO da tx de liberação: claim + decremento e então throw → tudo reverte
    await expect(
      prisma.$transaction(async (tx) => {
        const claim = await tx.sale.updateMany({ where: { id: saleId, status: "ABERTA" }, data: { status: "CANCELADA", cancelReason: "x" } });
        expect(claim.count).toBe(1);
        await tx.$executeRaw`UPDATE "SalesEventProduct" SET "reservedQty" = "reservedQty" - 1 WHERE "salesEventId" = ${eventId}`;
        throw new Error("crash antes de decrementar a janela");
      }),
    ).rejects.toThrow(/crash/);
    // rollback: Sale volta ABERTA, contadores intactos
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { status: true } });
    expect(sale.status).toBe("ABERTA");
    expect(await reservedQty(eventId, p.productId)).toBe(1);
    expect(await reservedCount(windowId)).toBe(1);
  });
});
