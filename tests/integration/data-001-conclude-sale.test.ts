import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn().mockResolvedValue({ ok: true }),
}));

import { prisma } from "@/lib/prisma";
import { limparCatalogoEVendas } from "../helpers/limpeza";
import { concludeSale } from "@/server/services/sales.service";
import { seedUsers } from "./fixtures";

/**
 * DATA-001 — Dois `concludeSale` concorrentes na mesma venda.
 *
 * concludeSale (sales.service.ts:628) roda numa transação, mas a guarda é
 * "ler sale → checar status==ABERTA → escrever". Sob READ COMMITTED, duas
 * transações concorrentes leem ABERTA antes de qualquer COMMIT e ambas baixam
 * estoque → **dobra a SAIDA** (e conclui 2x). Efeito contável = nº de
 * StockMovement SAIDA com referenceId = saleId.
 *
 * DEVE FALHAR agora (2 baixas por ingrediente) e passar após guarda atômica.
 */
let adminId: string;
let ingredientId: string;
let productId: string;

async function seedCatalog() {
  const ing = await prisma.ingredient.create({
    data: { name: "Farinha teste", category: "OUTRO" as any, unit: "KG" as any, unitCost: "10.0000" },
    select: { id: true },
  });
  const prod = await prisma.product.create({
    data: { name: "Produto teste", category: "EXTRAS" as any },
    select: { id: true },
  });
  const recipe = await prisma.recipe.create({
    data: { productId: prod.id },
    select: { id: true },
  });
  await prisma.recipeItem.create({
    data: {
      recipeId: recipe.id,
      ingredientId: ing.id,
      quantity: "1.0000",
      unit: "KG" as any,
      unitCostSnapshot: "10.0000",
      totalCost: "10.00",
    },
  });
  ingredientId = ing.id;
  productId = prod.id;
}

async function makeOpenSaleWithItem() {
  const sale = await prisma.sale.create({
    data: { status: "ABERTA", customerName: "Balcão" }, // sem customerId → isola estoque
    select: { id: true },
  });
  await prisma.saleItem.create({
    data: {
      saleId: sale.id,
      productId,
      quantity: "1.0000",
      unitPrice: "20.00",
      unitCost: "10.00",
      totalPrice: "20.00",
      totalCost: "10.00",
    },
  });
  return sale.id;
}

/**
 * A limpeza é do helper canônico porque `Product` tem QUATRO dependentes RESTRICT
 * (ComboItem, OrderRequestItem, SaleItem, SalesEventProduct) e a versão anterior daqui
 * tratava só um. Com combos residuais no banco, a fixture morria na preparação.
 */
async function clearAll() {
  await limparCatalogoEVendas();
}

describe("DATA-001 · concluir venda é atômico?", () => {
  beforeAll(async () => {
    await clearAll();
    ({ adminId } = await seedUsers());
    await seedCatalog();
  });
  afterAll(async () => {
    await clearAll();
    await prisma.$disconnect();
  });

  it("2 concludeSale concorrentes → 1 baixa de estoque por ingrediente (5 rodadas)", async () => {
    let maxSaidas = 0;

    for (let round = 0; round < 5; round++) {
      const saleId = await makeOpenSaleWithItem();

      await Promise.allSettled([
        concludeSale(saleId, adminId),
        concludeSale(saleId, adminId),
      ]);

      const saidas = await prisma.stockMovement.count({
        where: { referenceType: "SALE", referenceId: saleId, type: "SAIDA" },
      });
      maxSaidas = Math.max(maxSaidas, saidas);
    }

    // 1 ingrediente na ficha → no máximo 1 SAIDA por venda.
    expect(maxSaidas).toBe(1);
  });
});
