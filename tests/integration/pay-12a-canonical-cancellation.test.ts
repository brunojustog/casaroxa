import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
vi.mock("@/server/auth-helpers", () => { class BusinessError extends Error {} return { BusinessError }; });
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn().mockResolvedValue({ ok: true, status: "SENT", logId: "x", externalId: "p1" }) }));

import { prisma } from "@/lib/prisma";
import { concludeSale, cancelSale, addSalePayment } from "@/server/services/sales.service";
import { setOrderRequestStatus } from "@/server/services/order-request.service";

/**
 * PAY-12a (doc 163) — cancelamento de OrderRequest vinculada usa o CORE canônico
 * (`cancelSaleCore`), eliminando o bypass W3. Antes deste fix: `sale.update` plano
 * → estoque NÃO revertido, fidelidade NÃO estornada, `cancelledById` nulo.
 * Pagamentos permanecem intocados em todos os casos (PAY-12 segue aberto).
 */
const PFX = "pay12a-";
const PHONE = "+5514900000912";
let adminId = "";
let productId = "";
let customerId = "";

const saidas = (saleId: string) => prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: saleId, type: "SAIDA" } });
const ajustes = (saleId: string) => prisma.stockMovement.count({ where: { referenceType: "SALE_CANCEL", referenceId: saleId } });
const earns = (saleId: string) => prisma.loyaltyTransaction.count({ where: { saleId, type: "EARN" } });
const reversals = (saleId: string) => prisma.loyaltyTransaction.count({ where: { saleId, type: "REVERSAL" } });
const saleRow = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id }, select: { status: true, cancelledById: true, cancelReason: true, totalPaid: true } });
const salePayments = (id: string) => prisma.salePayment.count({ where: { saleId: id } });

async function openSale(tag: string, withCustomer = true): Promise<string> {
  const s = await prisma.sale.create({ data: { status: "ABERTA", customerName: `${PFX}${tag}`, customerId: withCustomer ? customerId : null, totalRevenue: "10.00" }, select: { id: true } });
  await prisma.saleItem.create({ data: { saleId: s.id, productId, quantity: "1.0000", unitPrice: "10.00", unitCost: "1.00", totalPrice: "10.00", totalCost: "1.00" } });
  return s.id;
}
async function linkedOR(saleId: string, status: "PRONTA" | "APROVADA" = "PRONTA"): Promise<string> {
  const or = await prisma.orderRequest.create({ data: { customerName: `${PFX}cli`, customerPhone: PHONE, customerId, requestedFor: new Date(Date.now() + 3600e3), status, source: "ADMIN", saleId, createdById: adminId, approvedAt: new Date(), approvedById: adminId }, select: { id: true } });
  await prisma.orderRequestItem.create({ data: { orderRequestId: or.id, productId, quantity: "1.0000", unitPriceSnapshot: "10.00" } });
  return or.id;
}

async function cleanup() {
  const sales = await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } });
  const ids = sales.map((s) => s.id);
  await prisma.outboundNotification.deleteMany({ where: { OR: [{ aggregateId: { in: ids } }, { recipient: PHONE }] } });
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerPhone: PHONE } } });
  await prisma.orderRequest.deleteMany({ where: { customerPhone: PHONE } });
  await prisma.stockMovement.deleteMany({ where: { OR: [{ referenceId: { in: ids } }, { ingredient: { name: { startsWith: PFX } } }] } });
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { phone: PHONE } } });
  await prisma.salePayment.deleteMany({ where: { saleId: { in: ids } } });
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } });
  await prisma.sale.deleteMany({ where: { id: { in: ids } } });
  await prisma.recipeItem.deleteMany({ where: { ingredient: { name: { startsWith: PFX } } } });
  await prisma.recipe.deleteMany({ where: { product: { name: { startsWith: PFX } } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.customer.deleteMany({ where: { phone: PHONE } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } });
}

beforeAll(async () => {
  await cleanup();
  const u = await prisma.user.create({ data: { email: `${PFX}admin@test.local`, name: `${PFX}admin`, passwordHash: "x", role: "ADMIN" }, select: { id: true } });
  adminId = u.id;
  const c = await prisma.customer.create({ data: { name: `${PFX}cliente`, phone: PHONE, loyaltyPoints: 0 }, select: { id: true } });
  customerId = c.id;
  const ing = await prisma.ingredient.create({ data: { name: `${PFX}ing`, category: "OUTRO" as never, unit: "UNIDADE" as never, unitCost: "1.0000" }, select: { id: true } });
  const prod = await prisma.product.create({ data: { name: `${PFX}prod`, category: "EXTRAS" as never, salePrice: "10.00" }, select: { id: true } });
  productId = prod.id;
  const rec = await prisma.recipe.create({ data: { productId: prod.id }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: rec.id, ingredientId: ing.id, quantity: "1.0000", unit: "UNIDADE" as never, unitCostSnapshot: "1.0000", totalCost: "1.0000" } });
});
beforeEach(async () => {
  // Zera o saldo de fidelidade e limpa movimentos/vendas entre casos (mesmo cliente/produto).
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { phone: PHONE } } });
  await prisma.customer.update({ where: { id: customerId }, data: { loyaltyPoints: 0 } });
});
afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

describe("PAY-12a · cancelamento canônico de encomenda vinculada", () => {
  it("encomenda PRONTA + Sale CONCLUIDA (paga PIX) → cancelar reverte estoque 1×, estorna fidelidade 1×, grava ator; ambas CANCELADAS; pagamento preservado", async () => {
    const saleId = await openSale("concluded");
    await addSalePayment(saleId, { method: "PIX", amount: 10 } as never);
    await concludeSale(saleId, adminId);
    const orId = await linkedOR(saleId);
    expect(await saidas(saleId)).toBe(1);
    expect(await earns(saleId)).toBe(1);

    const r = await setOrderRequestStatus(orId, "CANCELADA", adminId);
    expect((r as { didTransition?: boolean }).didTransition).not.toBe(false);

    const sale = await saleRow(saleId);
    expect(sale.status).toBe("CANCELADA");
    expect(sale.cancelledById).toBe(adminId); // PAY-12a: ator gravado (antes: null)
    expect(await ajustes(saleId)).toBe(1); // PAY-12a: estoque revertido (antes: 0)
    expect(await reversals(saleId)).toBe(1); // PAY-12a: fidelidade estornada (antes: 0)
    // pagamento preservado (sem refund)
    expect(await salePayments(saleId)).toBe(1);
    expect(String(sale.totalPaid)).toBe("10");
    const or = await prisma.orderRequest.findUniqueOrThrow({ where: { id: orId }, select: { status: true } });
    expect(or.status).toBe("CANCELADA");
  });

  it("encomenda com Sale ABERTA → cancelar NÃO fabrica reversões (estoque 0, fidelidade 0); Sale CANCELADA", async () => {
    const saleId = await openSale("open");
    const orId = await linkedOR(saleId, "APROVADA");
    await setOrderRequestStatus(orId, "CANCELADA", adminId);
    const sale = await saleRow(saleId);
    expect(sale.status).toBe("CANCELADA");
    expect(sale.cancelledById).toBe(adminId);
    expect(await ajustes(saleId)).toBe(0); // nada foi consumido ainda
    expect(await reversals(saleId)).toBe(0); // sem EARN → sem estorno
    expect(await saidas(saleId)).toBe(0);
  });

  it("concorrência: 2 cancelamentos da mesma encomenda → efeitos exatamente uma vez", async () => {
    const saleId = await openSale("concurrent");
    await concludeSale(saleId, adminId);
    const orId = await linkedOR(saleId);
    const [a, b] = await Promise.allSettled([
      setOrderRequestStatus(orId, "CANCELADA", adminId),
      setOrderRequestStatus(orId, "CANCELADA", adminId),
    ]);
    expect([a.status, b.status].filter((s) => s === "fulfilled").length).toBeGreaterThanOrEqual(1);
    expect(await saleRow(saleId).then((s) => s.status)).toBe("CANCELADA");
    expect(await ajustes(saleId)).toBe(1);
    expect(await reversals(saleId)).toBe(1);
  });

  it("regressão W1: cancelSale direto de CONCLUIDA reverte 1×; 2º cancel lança 'já está cancelada'", async () => {
    const saleId = await openSale("w1");
    await concludeSale(saleId, adminId);
    await cancelSale(saleId, adminId, "teste W1");
    const sale = await saleRow(saleId);
    expect(sale.status).toBe("CANCELADA");
    expect(sale.cancelledById).toBe(adminId);
    expect(await ajustes(saleId)).toBe(1);
    expect(await reversals(saleId)).toBe(1);
    await expect(cancelSale(saleId, adminId, "x")).rejects.toThrow(/já está cancelada/);
    expect(await ajustes(saleId)).toBe(1); // 2ª tentativa não duplica
  });

  it("cancelamento não apaga nem modifica pagamentos (PAY-12 aberto)", async () => {
    const saleId = await openSale("pay-preserved");
    await addSalePayment(saleId, { method: "CARTAO_CREDITO", amount: 10 } as never);
    await concludeSale(saleId, adminId);
    const before = await prisma.salePayment.findMany({ where: { saleId }, select: { id: true, amount: true, method: true } });
    await cancelSale(saleId, adminId, null);
    const after = await prisma.salePayment.findMany({ where: { saleId }, select: { id: true, amount: true, method: true } });
    expect(after).toEqual(before);
    expect(String((await saleRow(saleId)).totalPaid)).toBe("10");
  });
});
