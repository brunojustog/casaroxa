import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
vi.mock("@/server/auth-helpers", () => { class BusinessError extends Error {} class UnauthorizedError extends Error {} return { BusinessError, UnauthorizedError }; });
vi.mock("@/server/services/customer.service", () => ({ upsertCustomerFromCheckout: vi.fn(async () => null) }));
vi.mock("@/server/services/push.service", () => ({ sendPushToAllUsers: vi.fn(async () => {}) }));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn(async () => {}) }));

import { prisma } from "@/lib/prisma";
import { CASA_CHURRASCO_MAP, activate } from "../../scripts/data/reclassify-casa-churrasco.mjs";
import { getPublicMenu, getEmporioMenu, getPublicMenuItem, getPublicCommerceContext } from "@/server/services/public-menu.service";
import { createProduct, updateProduct, listProducts, listProductSubcategories } from "@/server/services/product.service";
import { productFormSchema } from "@/schemas/product.schema";
import { createPublicOrderRequest } from "@/server/services/order-request.service";
import { publicOrderRequestSchema } from "@/schemas/order-request.schema";
import { generateKitchenDays, kitchenConfigFromSettings } from "@/lib/kitchen-schedule";
import { PRODUCT_CATEGORY_LABEL } from "@/lib/enums";
import { GET as googleCatalogGET } from "@/app/api/public/google-catalog/route";
import { FAMILY_OF_CATEGORY } from "@/domain/public-commerce";
import { pluralizeItens } from "@/domain/catalog-taxonomy";

/**
 * RC E-B · ativação comercial sobre a base 01e3520 (doc 111 §8–§12):
 * vitrine por família, admin CRUD com canonicalização, elegibilidade dos 13 no feed (carvão ≠ cookware), carrinho misto D.
 */
const ALL_DAYS = Object.fromEntries(["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SAB"].map((d) => [d, { open: "00:00", close: "23:00" }]));
const KITCHEN = { kitchenScheduleEnabled: true, kitchenHours: ALL_DAYS, kitchenSlotStepMinutes: 60, kitchenScheduleWeeksAhead: 4, kitchenCutoffHours: 2 };
const PHONE = "+5514900000078";
const FIX = "RCEB2-";
const ids = () => CASA_CHURRASCO_MAP.map((m) => m.id);
let roastId = "";
let lasagnaId = "";
let cheeseId = "";
let savedSettings: unknown = null;

async function clean() {
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerPhone: PHONE } } });
  await prisma.orderRequest.deleteMany({ where: { customerPhone: PHONE } });
  await prisma.product.deleteMany({ where: { name: { startsWith: FIX } } });
}
beforeAll(async () => {
  await clean();
  savedSettings = await prisma.settings.findUnique({ where: { id: 1 } });
  await prisma.settings.upsert({ where: { id: 1 }, update: { cardapioClosed: false, minimumOrderValue: 0, ...KITCHEN }, create: { id: 1, cardapioClosed: false, minimumOrderValue: 0, ...KITCHEN } });
  // Estado de prod: 13 em EMPORIO/NULL; panelas com imagem e no menu; carvão sem imagem e fora do menu.
  for (const m of CASA_CHURRASCO_MAP) {
    const charcoal = m.subcategory === "Carvão";
    await prisma.product.upsert({
      where: { id: m.id },
      update: { name: m.name, category: "EMPORIO", subcategory: null, active: true, showInMenu: !charcoal, imageUrl: charcoal ? null : "/logo.png", salePrice: 99.9 },
      create: { id: m.id, name: m.name, category: "EMPORIO", salePrice: 99.9, totalCost: 10, active: true, showInMenu: !charcoal, requiresKitchen: false, imageUrl: charcoal ? null : "/logo.png" },
    });
  }
  const mk = async (name: string, category: string, extra: Record<string, unknown> = {}) =>
    (await prisma.product.create({ data: { name, category: category as never, salePrice: 30, totalCost: 5, active: true, showInMenu: true, requiresKitchen: false, imageUrl: "/logo.png", ...extra } as never, select: { id: true } })).id;
  roastId = await mk(`${FIX}Frango Assado`, "FRANGO", { requiresKitchen: true });
  lasagnaId = await mk(`${FIX}Lasanha`, "CONGELADOS");
  cheeseId = await mk(`${FIX}Queijo`, "EMPORIO");
  const r = await activate(prisma, { apply: true, log: () => {} });
  if (r.stopped) throw new Error("fixture: ativação não aplicou");
});
afterAll(async () => {
  await clean();
  if (savedSettings) await prisma.settings.update({ where: { id: 1 }, data: savedSettings as never });
  await prisma.$disconnect();
});

describe("vitrine (Home/Cardápio) — famílias estruturais", () => {
  it("Casa & Churrasco presente com label humano; 10 panelas visíveis (carvão fora do menu); Empório não contém CC; famílias de todas as categorias", async () => {
    const menu = await getPublicMenu();
    const cc = menu.find((c) => String(c.category) === "CASA_CHURRASCO");
    expect(cc?.label).toBe("Casa & Churrasco");
    const visible = cc!.items.filter((i) => ids().includes(i.id));
    expect(visible.length).toBe(10);
    expect(new Set(visible.map((i) => i.subcategory))).toEqual(new Set(["Panelas de Ferro"]));
    for (const c of menu) expect(FAMILY_OF_CATEGORY[String(c.category)]).toBeDefined();
    expect((await getEmporioMenu()).some((i) => ids().includes(i.id))).toBe(false);
    expect((await getEmporioMenu()).some((i) => i.id === cheeseId)).toBe(true);
    expect((await getPublicMenuItem("PRODUTO", ids()[0]))?.category).toBe("CASA_CHURRASCO");
    expect(PRODUCT_CATEGORY_LABEL.CASA_CHURRASCO).toBe("Casa & Churrasco");
    expect(pluralizeItens(10)).toBe("10 itens disponíveis");
    expect(pluralizeItens(1)).toBe("1 item disponível");
  });

  it("contexto comercial (prioridade Fase C) deriva sem erro e nunca elege Casa & Churrasco como hero", async () => {
    const ctx = await getPublicCommerceContext();
    expect(["ASSADOS", "CONGELADOS"]).toContain(ctx.primaryFamily);
  });
});

describe("admin — CRUD, canonicalização, filtros (server-side)", () => {
  it("CASA_CHURRASCO gravável; enum inválido recusado; 'carvão' → 'Carvão' (grafia existente); vazio → NULL; filtros por categoria+subcategoria", async () => {
    expect(productFormSchema.safeParse({ name: `${FIX}bad`, category: "CHURRASCO_CASA", type: "SIMPLES", status: "ATIVO", active: true, showInMenu: true, requiresKitchen: false, salePrice: 20 }).success).toBe(false);
    const base = { name: `${FIX}Carvão Premium`, category: "CASA_CHURRASCO", type: "SIMPLES", status: "ATIVO", active: true, showInMenu: true, requiresKitchen: false, salePrice: 20 };
    const created = await createProduct(productFormSchema.parse({ ...base, subcategory: "  carvão " }));
    expect(created.category).toBe("CASA_CHURRASCO");
    expect(created.subcategory).toBe("Carvão");
    const edited = await updateProduct(created.id, productFormSchema.parse({ ...base, subcategory: "Espetos   de Aço" }));
    expect(edited.subcategory).toBe("Espetos de Aço");
    const subs = await listProductSubcategories();
    expect(subs.filter((s) => s.toLocaleLowerCase("pt-BR") === "carvão")).toEqual(["Carvão"]);
    expect(subs).toContain("Espetos de Aço");
    const carvao = await listProducts({ active: "active", category: "CASA_CHURRASCO", subcategory: "Carvão" } as never);
    expect(carvao.map((p) => p.id).sort()).toEqual(ids().slice(10).sort());
    const cleared = await updateProduct(created.id, productFormSchema.parse({ ...base, subcategory: "   " }));
    expect(cleared.subcategory).toBeNull();
    expect(productFormSchema.safeParse({ ...base, subcategory: "x".repeat(61) }).success).toBe(false);
  });
});

describe("Google Catalog — elegibilidade individual dos 13 (família ≠ elegibilidade)", () => {
  it("10 panelas entram (cookware, product_type 'Casa & Churrasco > Panelas de Ferro'); 3 carvões ficam fora (sem imagem/fora do menu); assado nunca entra", async () => {
    const xml = await (await googleCatalogGET()).text();
    const pans = CASA_CHURRASCO_MAP.filter((m) => m.subcategory === "Panelas de Ferro");
    const coals = CASA_CHURRASCO_MAP.filter((m) => m.subcategory === "Carvão");
    for (const m of pans) expect(xml).toContain(`<g:id>${m.id}</g:id>`);
    for (const m of coals) expect(xml).not.toContain(`<g:id>${m.id}</g:id>`);
    expect((xml.match(/<g:product_type>Casa &amp; Churrasco &gt; Panelas de Ferro<\/g:product_type>/g) ?? []).length).toBe(10);
    expect((xml.match(/Home &amp; Garden &gt; Kitchen &amp; Dining &gt; Cookware &amp; Bakeware<\/g:google_product_category>/g) ?? []).length).toBe(10);
    expect(xml).toContain(`<g:id>${lasagnaId}</g:id>`);
    expect(xml).toContain(`<g:id>${cheeseId}</g:id>`);
    expect(xml).not.toContain(`<g:id>${roastId}</g:id>`);
    expect(xml).toContain("<g:product_type>Congelados</g:product_type>"); // formato sem subcategoria preservado
  });

  it("carvão COM imagem e no menu → entra com categoria Google de carvão (Charcoal Briquettes), nunca cookware; product_type 'Casa & Churrasco > Carvão'", async () => {
    const coal = CASA_CHURRASCO_MAP.find((m) => m.subcategory === "Carvão")!;
    await prisma.product.update({ where: { id: coal.id }, data: { imageUrl: "/logo.png", showInMenu: true } });
    try {
      const xml = await (await googleCatalogGET()).text();
      const item = xml.slice(xml.indexOf(`<g:id>${coal.id}</g:id>`), xml.indexOf("</item>", xml.indexOf(`<g:id>${coal.id}</g:id>`)));
      expect(item.length).toBeGreaterThan(0);
      expect(item).toContain("<g:google_product_category>Home &amp; Garden &gt; Kitchen &amp; Dining &gt; Kitchen Appliance Accessories &gt; Outdoor Grill Accessories &gt; Charcoal Briquettes</g:google_product_category>");
      expect(item).toContain("<g:product_type>Casa &amp; Churrasco &gt; Carvão</g:product_type>");
      expect(item).not.toContain("Cookware");
      expect(item).toContain("<g:availability>in_stock</g:availability>");
      expect(item).toContain("<g:price>99.90 BRL</g:price>");
    } finally {
      await prisma.product.update({ where: { id: coal.id }, data: { imageUrl: null, showInMenu: false } });
    }
  });
});

describe("carrinho misto — taxonomia não altera materialização (D)", () => {
  it("assado agendado + 2 produtos CASA_CHURRASCO → 1 OrderRequest, mesmo requestedFor, 0 Sale/estoque, zero split", async () => {
    const slot = generateKitchenDays(kitchenConfigFromSettings(KITCHEN))[0]!.slots[0]!.value;
    const input = publicOrderRequestSchema.parse({
      customerName: "RCEB", customerPhone: PHONE, requestedFor: slot, kind: "SEMANAL", kitchenScheduled: true, deliveryMode: "PICKUP",
      items: [{ productId: roastId, quantity: 1 }, { productId: ids()[0], quantity: 1 }, { productId: ids()[10], quantity: 2 }],
    });
    const salesBefore = await prisma.sale.count();
    const movesBefore = await prisma.stockMovement.count();
    const res = await createPublicOrderRequest(input);
    const ors = await prisma.orderRequest.findMany({ where: { customerPhone: PHONE }, include: { items: true } });
    expect(ors.length).toBe(1);
    const returnedId = (res as unknown as { id?: string; orderRequestId?: string }).orderRequestId ?? (res as unknown as { id?: string }).id;
    if (returnedId) expect(ors[0].id).toBe(returnedId);
    expect(ors[0].items.length).toBe(3);
    expect(ors[0].items.map((i) => i.productId).sort()).toEqual([roastId, ids()[0], ids()[10]].sort());
    expect(ors[0].requestedFor.toISOString()).toBe(new Date(slot).toISOString());
    expect(await prisma.sale.count()).toBe(salesBefore);
    expect(await prisma.stockMovement.count()).toBe(movesBefore);
  });
});
