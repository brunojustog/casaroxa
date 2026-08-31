import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => { class BusinessError extends Error {} return { BusinessError }; });
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn(async () => ({ ok: true })) }));

import { prisma } from "@/lib/prisma";
import {
  getStockBalances,
  getAllStockBalances,
  getStockBalance,
  movementSign,
  countBelowMinStock,
  countEmptyButUsed,
} from "@/server/services/stock.service";

/**
 * DATA-012 — correctness gate: aggregate SQL == findMany+reduce (OLD), para todos
 * os movement types, Decimals fracionários e saldos negativos. Sem migration.
 */
const PFX = "data012-";
let ids: string[] = [];

/** OLD (referência): findMany + reduce em JS — o cálculo que estamos substituindo. */
async function oldBalance(ingredientId: string): Promise<number> {
  const movs = await prisma.stockMovement.findMany({ where: { ingredientId }, select: { type: true, quantity: true } });
  return movs.reduce((a, m) => a + movementSign(m.type) * Number(m.quantity), 0);
}
async function mkIng(tag: string): Promise<string> {
  return (await prisma.ingredient.create({ data: { name: `${PFX}${tag}`, category: "OUTRO" as any, unit: "KG" as any, unitCost: "1.0000" }, select: { id: true } })).id;
}
function mov(ingredientId: string, type: string, quantity: string, expiryDate?: Date) {
  return prisma.stockMovement.create({ data: { ingredientId, type: type as any, quantity, expiryDate: expiryDate ?? null } });
}
async function clear() {
  await prisma.stockMovement.deleteMany({ where: { ingredient: { name: { startsWith: PFX } } } });
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } });
}

beforeAll(async () => { const { seedUsers } = await import("./fixtures"); await seedUsers(); await clear(); });
afterAll(async () => { await clear(); await prisma.$disconnect(); });
beforeEach(async () => { await clear(); ids = []; });

describe("DATA-012 — saldo por aggregate == reduce", () => {
  it("(9) todos os types + Decimais fracionários no mesmo ingrediente → NEW == OLD", async () => {
    const a = await mkIng("A"); ids = [a];
    await mov(a, "ENTRADA", "12.5000");
    await mov(a, "SAIDA", "0.3333");
    await mov(a, "PERDA", "0.2500");   // subtrai
    await mov(a, "AJUSTE", "1.1900");  // soma
    await mov(a, "ENTRADA", "0.9800");
    const old = await oldBalance(a);
    const neu = (await getStockBalances([a])).get(a)!;
    expect(Math.abs(neu - old)).toBeLessThan(1e-9);
    // valor esperado exato: 12.5 - 0.3333 - 0.25 + 1.19 + 0.98 = 14.0867
    expect(Number(neu.toFixed(4))).toBe(14.0867);
  });

  it("(7/18) saldo NEGATIVO preservado (sem clamp)", async () => {
    const a = await mkIng("neg"); ids = [a];
    await mov(a, "ENTRADA", "1.0000");
    await mov(a, "SAIDA", "3.5000");
    const neu = (await getStockBalances([a])).get(a)!;
    expect(neu).toBeCloseTo(-2.5, 9);
    expect(neu).toBeLessThan(0); // NÃO Math.max(0, ...)
  });

  it("(10) ingrediente SEM movimentos → ausente no mapa (caller trata como 0)", async () => {
    const a = await mkIng("empty"); ids = [a];
    const map = await getStockBalances([a]);
    expect(map.has(a)).toBe(false);
    expect(map.get(a) ?? 0).toBe(0);
  });

  it("(2) getStockBalance (inalterado) == getStockBalances (consistência)", async () => {
    const a = await mkIng("cons"); ids = [a];
    await mov(a, "ENTRADA", "10.0000"); await mov(a, "SAIDA", "4.2500");
    const single = await getStockBalance(a);
    const viaAgg = (await getStockBalances([a])).get(a)!;
    expect(Math.abs(single - viaAgg)).toBeLessThan(1e-9);
  });

  it("(8) gate global: N ingredientes, todos os types → 0 mismatches, maxDelta≈0", async () => {
    const A: string[] = [];
    for (let i = 0; i < 8; i++) A.push(await mkIng(`g${i}`));
    const types = ["ENTRADA", "SAIDA", "PERDA", "AJUSTE"];
    const qtys = ["0.3333", "12.5000", "1.0000", "0.2500", "5.5560", "0.9900"];
    let k = 0;
    for (const id of A) for (let j = 0; j < 6; j++) await mov(id, types[(k++) % 4], qtys[(k) % qtys.length]);
    const neu = await getStockBalances(A);
    let mismatches = 0, maxDelta = 0;
    for (const id of A) { const o = await oldBalance(id); const n = neu.get(id) ?? 0; const d = Math.abs(o - n); if (d > 1e-9) mismatches++; maxDelta = Math.max(maxDelta, d); }
    console.log(`[DATA-012] gate: ingredientes=${A.length} mismatches=${mismatches} maxDelta=${maxDelta}`);
    expect(mismatches).toBe(0);
    // getAllStockBalances (sem filtro) inclui os mesmos
    const all = await getAllStockBalances();
    for (const id of A) expect(Math.abs((all.get(id) ?? 0) - (neu.get(id) ?? 0))).toBeLessThan(1e-9);
  });

  it("(11) countBelowMinStock/countEmptyButUsed com snapshot compartilhado == sem", async () => {
    const a = await mkIng("min"); ids = [a];
    await prisma.ingredient.update({ where: { id: a }, data: { minStock: "5.0000" } });
    await mov(a, "ENTRADA", "2.0000"); // saldo 2 < min 5 → belowMin
    const shared = await getStockBalances();
    const withShared = await countBelowMinStock(shared);
    const without = await countBelowMinStock();
    expect(withShared).toBe(without);
    expect(withShared).toBeGreaterThanOrEqual(1);
    // countEmptyButUsed: ingrediente usado em ficha com saldo <=0
    expect(await countEmptyButUsed(shared)).toBe(await countEmptyButUsed());
  });
});
