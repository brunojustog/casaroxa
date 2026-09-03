import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  return { BusinessError, UnauthorizedError };
});
vi.mock("@/server/services/customer.service", () => ({ upsertCustomerFromCheckout: vi.fn(async () => null) }));
vi.mock("@/server/services/push.service", () => ({ sendPushToAllUsers: vi.fn(async () => {}) }));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn(async () => {}) }));

import { prisma } from "@/lib/prisma";
import { getPublicMenu, getPublicMenuItem, getEmporioMenu } from "@/server/services/public-menu.service";
import { listProducts, getProductById } from "@/server/services/product.service";
import { createPublicOrder } from "@/server/services/public-order.service";
import { publicOrderSchema } from "@/schemas/public-order.schema";
import { productFormSchema } from "@/schemas/product.schema";
import { PRODUCT_CATEGORY_LABEL } from "@/lib/enums";

/**
 * RC E-A · TAXONOMY COMPATIBILITY FOUNDATION (schema 57) — o teste mais importante (pontos 11–15):
 * a app E-A precisa LER uma row CASA_CHURRASCO funcionalmente (futuro alvo de rollback pós-E-B), sem 500, sem
 * erro de enum e sem perder o item; e NÃO pode CRIAR uma row CASA_CHURRASCO nesta release (UI ou request direto).
 */
let ccId = "";
let emporioId = "";
let savedSettings: unknown = null;

beforeAll(async () => {
  savedSettings = await prisma.settings.findUnique({ where: { id: 1 } });
  await prisma.settings.upsert({
    where: { id: 1 },
    update: { cardapioClosed: false, minimumOrderValue: 0, kitchenScheduleEnabled: true },
    create: { id: 1, cardapioClosed: false, minimumOrderValue: 0, kitchenScheduleEnabled: true },
  });
  await prisma.product.deleteMany({ where: { name: { startsWith: "EA-" } } });
  // Fixture controlada = exatamente o que E-B produzirá em prod (categoria + subcategoria "Carvão").
  ccId = (await prisma.product.create({
    data: { name: "EA-Carvão 4kg", category: "CASA_CHURRASCO", subcategory: "Carvão", salePrice: 39.9, totalCost: 10, active: true, showInMenu: true, requiresKitchen: false, imageUrl: "/logo.png" },
    select: { id: true },
  })).id;
  emporioId = (await prisma.product.create({
    data: { name: "EA-Queijo", category: "EMPORIO", salePrice: 59.9, totalCost: 10, active: true, showInMenu: true, requiresKitchen: false },
    select: { id: true },
  })).id;
});
afterAll(async () => {
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: "EA-cliente" } } });
  await prisma.sale.deleteMany({ where: { customerName: "EA-cliente" } });
  await prisma.guestCapability.deleteMany({ where: { resourceType: "SALE" } });
  await prisma.product.deleteMany({ where: { name: { startsWith: "EA-" } } });
  if (savedSettings) await prisma.settings.update({ where: { id: 1 }, data: savedSettings as never });
  await prisma.$disconnect();
});

describe("RC E-A · LEITURA de row CASA_CHURRASCO (futuro rollback target) — 500=0, enum errors=0, item não perdido", () => {
  it("Product query direta e admin detail leem a row com o enum novo", async () => {
    const p = await prisma.product.findUnique({ where: { id: ccId } });
    expect(p?.category).toBe("CASA_CHURRASCO");
    expect(p?.subcategory).toBe("Carvão");
    expect((await getProductById(ccId))?.category).toBe("CASA_CHURRASCO");
  });
  it("public-menu.getPublicMenu (Home/Cardápio): categoria presente com label humano; item NÃO some", async () => {
    const menu = await getPublicMenu();
    const cc = menu.find((c) => String(c.category) === "CASA_CHURRASCO");
    expect(cc).toBeDefined();
    expect(cc!.label).toBe("Casa & Churrasco");
    expect(cc!.items.some((i) => i.id === ccId)).toBe(true);
    expect(PRODUCT_CATEGORY_LABEL.CASA_CHURRASCO).toBe("Casa & Churrasco");
  });
  it("getPublicMenuItem (detalhe público) e getEmporioMenu (não vaza para o Empório)", async () => {
    const item = await getPublicMenuItem("PRODUTO", ccId);
    expect(item?.name).toBe("EA-Carvão 4kg");
    expect(item?.category).toBe("CASA_CHURRASCO");
    expect((await getEmporioMenu()).some((i) => i.id === ccId)).toBe(false);
  });
  it("admin Product list (todos + filtro CASA_CHURRASCO) retorna a row", async () => {
    const all = await listProducts({ active: "active" } as never);
    expect(all.some((p) => p.id === ccId)).toBe(true);
    const only = await listProducts({ active: "active", category: "CASA_CHURRASCO" } as never);
    expect(only.map((p) => p.id)).toContain(ccId);
  });
  it("cart/checkout: createPublicOrder com o item CC (pronta-entrega) carrega o Product e cria a Sale", async () => {
    const input = publicOrderSchema.parse({
      customerName: "EA-cliente", customerPhone: "+5514900000090", deliveryMode: "PICKUP",
      items: [{ id: ccId, kind: "PRODUTO", quantity: 2 }, { id: emporioId, kind: "PRODUTO", quantity: 1 }],
    });
    const res = await createPublicOrder(input);
    expect(res.saleId).toBeTruthy();
    const sale = await prisma.sale.findUnique({ where: { id: res.saleId }, include: { items: true } });
    expect(sale?.items.length).toBe(2);
    expect(sale?.items.some((i) => i.productId === ccId)).toBe(true);
  });
});

describe("RC E-B · WRITE ACTIVATION (o guard da E-A foi removido nesta release; enum segue validado server-side)", () => {
  const base = { name: "EA-tentativa", type: "SIMPLES", status: "ATIVO", active: true, showInMenu: true, requiresKitchen: false, salePrice: 20 };
  it("server-side: productFormSchema ACEITA category=CASA_CHURRASCO e recusa enum inválido", () => {
    expect(productFormSchema.safeParse({ ...base, category: "CASA_CHURRASCO" }).success).toBe(true);
    expect(productFormSchema.safeParse({ ...base, category: "EMPORIO" }).success).toBe(true);
    expect(productFormSchema.safeParse({ ...base, category: "NAO_EXISTE" }).success).toBe(false);
  });
  it("subcategory: normalizada (trim/espaços), vazio → null, máx. 60", () => {
    expect(productFormSchema.parse({ ...base, category: "CASA_CHURRASCO", subcategory: "  Carvão   Premium " }).subcategory).toBe("Carvão Premium");
    expect(productFormSchema.parse({ ...base, category: "CASA_CHURRASCO", subcategory: "   " }).subcategory).toBeNull();
    expect(productFormSchema.safeParse({ ...base, category: "CASA_CHURRASCO", subcategory: "x".repeat(61) }).success).toBe(false);
  });
});
