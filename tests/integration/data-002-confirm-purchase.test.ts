import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn() }));

import { prisma } from "@/lib/prisma";
import { confirmPurchase } from "@/server/services/purchase.service";
import { seedUsers } from "./fixtures";

/**
 * DATA-002 — Duas confirmações concorrentes da mesma compra.
 *
 * confirmPurchase (purchase.service.ts:133) lê a compra e checa
 * `status !== "RASCUNHO"` **FORA** da transação (linhas 134-148); só depois
 * abre `$transaction` e cria StockMovement ENTRADA por item. Duas chamadas
 * concorrentes leem RASCUNHO antes de qualquer COMMIT e ambas entram → **dobra
 * a ENTRADA** de estoque. Efeito contável = ENTRADA com referenceId=purchaseId.
 *
 * DEVE FALHAR agora (2 ENTRADAs por item).
 */
let adminId: string;
let ingredientId: string;

async function clearAll() {
  await prisma.stockMovement.deleteMany();
  await prisma.purchaseItem.deleteMany();
  await prisma.purchase.deleteMany();
  await prisma.ingredient.deleteMany();
}

async function makeDraftPurchase() {
  const purchase = await prisma.purchase.create({
    data: { invoiceDate: new Date(), status: "RASCUNHO" },
    select: { id: true },
  });
  await prisma.purchaseItem.create({
    data: {
      purchaseId: purchase.id,
      ingredientId,
      quantity: "5.0000",
      unitCost: "10.0000",
      totalCost: "50.00",
      updateIngredientCost: false, // isola o efeito na ENTRADA (sem cascata)
    },
  });
  return purchase.id;
}

describe("DATA-002 · confirmar compra é atômico?", () => {
  beforeAll(async () => {
    await clearAll();
    ({ adminId } = await seedUsers());
    const ing = await prisma.ingredient.create({
      data: { name: "Ingrediente 002", category: "OUTRO" as any, unit: "KG" as any, unitCost: "10.0000" },
      select: { id: true },
    });
    ingredientId = ing.id;
  });
  afterAll(async () => {
    await clearAll();
    await prisma.$disconnect();
  });

  it("2 confirmPurchase concorrentes → 1 ENTRADA por item (5 rodadas)", async () => {
    let maxEntradas = 0;

    for (let round = 0; round < 5; round++) {
      const purchaseId = await makeDraftPurchase();

      await Promise.allSettled([
        confirmPurchase(purchaseId, adminId),
        confirmPurchase(purchaseId, adminId),
      ]);

      const entradas = await prisma.stockMovement.count({
        where: { referenceType: "PURCHASE", referenceId: purchaseId, type: "ENTRADA" },
      });
      maxEntradas = Math.max(maxEntradas, entradas);

      // limpa movimentos entre rodadas p/ contagem por compra ficar limpa
      await prisma.stockMovement.deleteMany({ where: { referenceId: purchaseId } });
    }

    // 1 item → no máximo 1 ENTRADA por compra.
    expect(maxEntradas).toBe(1);
  });
});
