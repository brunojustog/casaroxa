import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
// Provider mockado (worker/notify não faz I/O real).
const wa = vi.hoisted(() => ({ sends: 0 }));
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn(async () => { wa.sends++; return { ok: true, status: "SENT", logId: "x", externalId: "p1" }; }),
}));

import { prisma } from "@/lib/prisma";
import { concludeSale, cancelSale } from "@/server/services/sales.service";
import { applyCouponInTransaction } from "@/server/services/coupon.service";
import { despacharOutbound } from "../helpers/outbound";

/**
 * DATA-019 (Regra D) — estorno prospectivo de fidelidade ao cancelar Sale CONCLUIDA.
 * REVERSAL(EARN) sempre; REVERSAL(REDEEM)+invalida cupom só p/ cupom NÃO usado; saldo pode
 * ficar negativo. Idempotente (UNIQUE reversesTransactionId). EARN/REDEEM originais intactos.
 */
const PFX = "data019d-";
let adminId: string;
let productId: string;
let customerId: string;

async function seedCatalog() {
  const ing = await prisma.ingredient.create({ data: { name: `${PFX}ing`, category: "OUTRO" as any, unit: "KG" as any, unitCost: "1.0000" }, select: { id: true } });
  const prod = await prisma.product.create({ data: { name: `${PFX}prod`, category: "EXTRAS" as any }, select: { id: true } });
  const recipe = await prisma.recipe.create({ data: { productId: prod.id }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: recipe.id, ingredientId: ing.id, quantity: "1.0000", unit: "KG" as any, unitCostSnapshot: "1.0000", totalCost: "1.00" } });
  productId = prod.id;
}
async function openSale(unitPrice: string, withCustomer = true): Promise<string> {
  const sale = await prisma.sale.create({ data: { status: "ABERTA", customerName: `${PFX}cli`, customerId: withCustomer ? customerId : null }, select: { id: true } });
  await prisma.saleItem.create({ data: { saleId: sale.id, productId, quantity: "1.0000", unitPrice, unitCost: "1.00", totalPrice: unitPrice, totalCost: "1.00" } });
  return sale.id;
}
/** pré-carrega saldo, conclui uma venda de `unitPrice` reais e retorna o saleId. */
async function concludeWith(preBalance: number, unitPrice: string, withCustomer = true): Promise<string> {
  if (withCustomer) await prisma.customer.update({ where: { id: customerId }, data: { loyaltyPoints: preBalance } });
  const saleId = await openSale(unitPrice, withCustomer);
  await concludeSale(saleId, adminId);
  return saleId;
}
async function balance() {
  return (await prisma.customer.findUniqueOrThrow({ where: { id: customerId }, select: { loyaltyPoints: true } })).loyaltyPoints;
}
async function count(type: string, saleId?: string) {
  return prisma.loyaltyTransaction.count({ where: { type: type as any, ...(saleId ? { saleId } : { customerId }) } });
}
async function fidCoupons() {
  return prisma.coupon.findMany({ where: { code: { startsWith: "FID_" }, description: { contains: customerId } }, orderBy: { createdAt: "asc" } });
}
async function reversalIntents(saleId: string) {
  // intenção LOYALTY_REVERSAL cujo aggregateId é a REVERSAL do EARN dessa Sale
  const revEarn = await prisma.loyaltyTransaction.findFirst({ where: { saleId, type: "REVERSAL", reverses: { type: "EARN" } }, select: { id: true } });
  if (!revEarn) return 0;
  return prisma.outboundNotification.count({ where: { purpose: "LOYALTY_REVERSAL", aggregateId: revEarn.id } });
}
async function clearAll() {
  // Posse da fila. O caso do worker afirma o desfecho TERMINAL da própria intenção depois de
  // UM ciclo de `dispatchOutbound` — e o ciclo reivindica, de propósito, a fila inteira, das
  // mais antigas para as mais novas, até `take: limit`. Com intenções de outro dono à frente,
  // a intenção deste teste simplesmente não é alcançada na rodada e continua PENDING. Filtrar
  // por prefixo não resolve: o que precisa estar vazio é a FILA, não o prefixo.
  await prisma.outboundNotification.deleteMany({}).catch(() => {});
  // REVERSAL aponta EARN/REDEEM (FK SetNull) — deletar todos do customer de uma vez
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { name: { startsWith: PFX } } } });
  await prisma.coupon.deleteMany({ where: { description: { contains: customerId ?? "__none__" } } });
  await prisma.stockMovement.deleteMany({ where: { ingredient: { name: { startsWith: PFX } } } });
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.customer.update({ where: { id: customerId }, data: { loyaltyPoints: 0 } }).catch(() => {});
}

beforeAll(async () => {
  const { seedUsers } = await import("./fixtures");
  ({ adminId } = await seedUsers());
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  const phone = `5514${Math.floor(100000000 + Math.random() * 899999999)}`;
  customerId = (await prisma.customer.create({ data: { name: `${PFX}cli`, phone, loyaltyPoints: 0 }, select: { id: true } })).id;
  await clearAll();
  await prisma.recipeItem.deleteMany({ where: { recipe: { product: { name: { startsWith: PFX } } } } });
  await prisma.recipe.deleteMany({ where: { product: { name: { startsWith: PFX } } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } });
  await seedCatalog();
});
afterAll(async () => {
  await clearAll();
  await prisma.recipeItem.deleteMany({ where: { recipe: { product: { name: { startsWith: PFX } } } } });
  await prisma.recipe.deleteMany({ where: { product: { name: { startsWith: PFX } } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.$disconnect();
});
beforeEach(async () => { wa.sends = 0; await clearAll(); });

describe("DATA-019 Regra D — reversão de fidelidade no cancelamento", () => {
  it("1/2) EARN não usado → REVERSAL integral, saldo volta ao pré-venda (positivo)", async () => {
    const saleId = await concludeWith(50, "20.00"); // 50 + 20 = 70
    expect(await balance()).toBe(70);
    await cancelSale(saleId, adminId, "x");
    expect(await balance()).toBe(50); // -20 revertido
    expect(await count("EARN", saleId)).toBe(1); // EARN preservado (DATA-009)
    expect(await count("REVERSAL", saleId)).toBe(1); // 1 REVERSAL(EARN)
  });
  it("3) saldo exatamente zero", async () => {
    const saleId = await concludeWith(0, "20.00"); // 0+20=20
    await cancelSale(saleId, adminId, "x");
    expect(await balance()).toBe(0);
  });
  it("4/6) auto-redeem + cupom USADO → só REVERSAL(EARN), saldo NEGATIVO, cupom preservado", async () => {
    const saleId = await concludeWith(90, "20.00"); // 90+20=110 → redeem 100 → 10, cupom
    expect(await balance()).toBe(10);
    const [fid] = await fidCoupons();
    await prisma.$transaction((tx) => applyCouponInTransaction(tx, fid.code, 50)); // usa o cupom
    await cancelSale(saleId, adminId, "x");
    expect(await balance()).toBe(-10); // 10 - 20 (EARN) ; REDEEM não revertido (cupom usado)
    expect(await count("REVERSAL", saleId)).toBe(1); // só EARN
    const c = await prisma.coupon.findUniqueOrThrow({ where: { id: fid.id } });
    expect(c.usedCount).toBe(1); expect(c.active).toBe(true); // preservado
  });
  it("5) auto-redeem + cupom NÃO usado → invalida cupom + REVERSAL(REDEEM)+REVERSAL(EARN)", async () => {
    const saleId = await concludeWith(90, "20.00"); // → 10, cupom não usado
    await cancelSale(saleId, adminId, "x");
    expect(await balance()).toBe(90); // 10 +100 (redeem) -20 (earn) = 90 (= pré-venda)
    expect(await count("REVERSAL", saleId)).toBe(2); // EARN + REDEEM
    const [fid] = await fidCoupons();
    expect(fid.active).toBe(false); expect(fid.usedCount).toBe(0); // invalidado, preservado
  });
  it("7) múltiplos auto-redeems, todos não usados → back to pré (80)", async () => {
    const saleId = await concludeWith(80, "250.00"); // 80+250=330 → 3 redeem → 30
    expect(await balance()).toBe(30);
    expect((await fidCoupons()).length).toBe(3);
    await cancelSale(saleId, adminId, "x");
    expect(await balance()).toBe(80); // +300 -250
    expect(await count("REVERSAL", saleId)).toBe(4); // 3 REDEEM + 1 EARN
    expect((await fidCoupons()).every((c) => !c.active)).toBe(true);
  });
  it("8) mistura usado/não usado (1 usado, 2 não) → -20", async () => {
    const saleId = await concludeWith(80, "250.00"); // → 30, 3 cupons
    const coupons = await fidCoupons();
    await prisma.$transaction((tx) => applyCouponInTransaction(tx, coupons[0].code, 50)); // usa 1
    await cancelSale(saleId, adminId, "x");
    expect(await balance()).toBe(-20); // +200 (2 redeem) -250 (earn)
    expect(await count("REVERSAL", saleId)).toBe(3); // 2 REDEEM + 1 EARN
    const after = await fidCoupons();
    expect(after.filter((c) => !c.active).length).toBe(2); // 2 invalidados
    expect(after.filter((c) => c.usedCount > 0).length).toBe(1); // 1 usado preservado
  });
  it("9/15) cancelamento concorrente → 1 REVERSAL(EARN), 1 intent, cupom mexido 1x", async () => {
    const saleId = await concludeWith(90, "20.00"); // cupom não usado
    const [a, b] = await Promise.allSettled([cancelSale(saleId, adminId, "1"), cancelSale(saleId, adminId, "2")]);
    void a; void b;
    expect(await count("REVERSAL", saleId)).toBe(2); // EARN + 1 REDEEM (não duplica)
    expect(await balance()).toBe(90);
    expect(await reversalIntents(saleId)).toBe(1); // OPS/EXT-02 dedup
  });
  it("10) retry sequencial: lança 'já cancelada', sem 2ª reversão/intent", async () => {
    const saleId = await concludeWith(50, "20.00");
    await cancelSale(saleId, adminId, "1");
    await expect(cancelSale(saleId, adminId, "2")).rejects.toThrow(/já está cancelada/i);
    expect(await count("REVERSAL", saleId)).toBe(1);
    expect(await balance()).toBe(50);
    expect(await reversalIntents(saleId)).toBe(1);
  });
  it("12) sem customer → cancela sem reversão", async () => {
    const saleId = await concludeWith(0, "20.00", false);
    await cancelSale(saleId, adminId, "x");
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: saleId } })).status).toBe("CANCELADA");
    expect(await prisma.loyaltyTransaction.count({ where: { saleId, type: "REVERSAL" } })).toBe(0);
  });
  it("13/14) sem EARN (líquido 0) → sem reversão; DATA-009 intacto (1 EARN por Sale)", async () => {
    const saleId = await concludeWith(50, "0.00"); // liquido 0 → sem EARN
    await cancelSale(saleId, adminId, "x");
    expect(await count("EARN", saleId)).toBe(0);
    expect(await count("REVERSAL", saleId)).toBe(0);
    expect(await balance()).toBe(50);
  });
  it("16) worker processa LOYALTY_REVERSAL (intent → terminal, provider mockado)", async () => {
    const saleId = await concludeWith(50, "20.00");
    await cancelSale(saleId, adminId, "x");
    expect(await reversalIntents(saleId)).toBe(1);
    await despacharOutbound();
    const revEarn = await prisma.loyaltyTransaction.findFirstOrThrow({ where: { saleId, type: "REVERSAL", reverses: { type: "EARN" } }, select: { id: true } });
    const intent = await prisma.outboundNotification.findFirstOrThrow({ where: { purpose: "LOYALTY_REVERSAL", aggregateId: revEarn.id } });
    expect(["SENT", "SKIPPED"]).toContain(intent.status); // terminal (WhatsApp on→SENT / off→SKIPPED)
  });
});
