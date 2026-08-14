/**
 * GET /api/public/google-catalog — feed de produtos pro Google Merchant Center.
 *
 * RSS 2.0 com namespace g: (formato oficial do Merchant Center / Google
 * Shopping e listagens gratuitas). O Merchant Center busca esta URL em agenda
 * (diária) — endpoint público de propósito.
 *
 * Regras:
 *  - Entram produtos e combos ativos, com showInMenu, preço > 0 e FOTO
 *    (o Google rejeita itens sem image_link).
 *  - `g:id` = id interno do produto/combo (mesmo do catálogo Meta e do Pixel).
 *  - Comida caseira não tem código de barras → g:identifier_exists = no.
 *  - Link usa slug (URL amigável); a rota resolve slug OU id.
 *  - Sob encomenda → availability "preorder"; demais "in_stock".
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

const SITE = "https://casaroxa.com.br";
const BRAND = "Casa Roxa Assados";

/** product_type (categoria pt-BR, base pra regras de campanha no Google). */
const PRODUCT_TYPE: Record<string, string> = {
  FRANGO: "Assados",
  COSTELA: "Assados",
  SUINOS: "Assados",
  ACOMPANHAMENTOS: "Acompanhamentos",
  EXTRAS: "Extras",
  BEBIDAS: "Bebidas",
  EMPORIO: "Empório",
  CONGELADOS: "Congelados",
};

/** Categoria oficial do Google (taxonomia) por categoria interna. */
const GOOGLE_CATEGORY: Record<string, string> = {
  BEBIDAS: "Food, Beverages & Tobacco > Beverages",
  EMPORIO: "Food, Beverages & Tobacco > Food Items",
  CONGELADOS: "Food, Beverages & Tobacco > Food Items > Frozen Meals",
};
const GOOGLE_CATEGORY_DEFAULT =
  "Food, Beverages & Tobacco > Food Items > Prepared Foods";

function xml(v: string): string {
  return v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    .replace(/\r?\n/g, " ")
    .trim();
}

function absUrl(pathOrUrl: string): string {
  return pathOrUrl.startsWith("http") ? pathOrUrl : `${SITE}${pathOrUrl}`;
}

function item(fields: Record<string, string>): string {
  const inner = Object.entries(fields)
    .map(([k, v]) => `      <g:${k}>${xml(v)}</g:${k}>`)
    .join("\n");
  return `    <item>\n${inner}\n    </item>`;
}

export const dynamic = "force-dynamic";

export async function GET() {
  const [products, combos] = await Promise.all([
    prisma.product.findMany({
      where: {
        active: true,
        showInMenu: true,
        salePrice: { gt: 0 },
        imageUrl: { not: null },
      },
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        ingredientsPublic: true,
        portionLabel: true,
        salePrice: true,
        imageUrl: true,
        status: true,
        category: true,
      },
      orderBy: { name: "asc" },
    }),
    prisma.combo.findMany({
      where: {
        active: true,
        showInMenu: true,
        salePrice: { gt: 0 },
        imageUrl: { not: null },
      },
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        ingredientsPublic: true,
        salePrice: true,
        imageUrl: true,
      },
      orderBy: { name: "asc" },
    }),
  ]);

  const items: string[] = [];

  for (const p of products) {
    const description =
      p.description ??
      p.ingredientsPublic ??
      `${p.name}${p.portionLabel ? ` (${p.portionLabel})` : ""} — ${BRAND}.`;
    items.push(
      item({
        id: p.id,
        title: p.name,
        description,
        link: `${SITE}/cardapio/produto/${p.slug ?? p.id}`,
        image_link: absUrl(p.imageUrl as string),
        availability: p.status === "SOB_ENCOMENDA" ? "preorder" : "in_stock",
        condition: "new",
        price: `${Number(p.salePrice ?? 0).toFixed(2)} BRL`,
        brand: BRAND,
        identifier_exists: "no",
        google_product_category:
          GOOGLE_CATEGORY[p.category] ?? GOOGLE_CATEGORY_DEFAULT,
        product_type: PRODUCT_TYPE[p.category] ?? "Outros",
      }),
    );
  }

  for (const c of combos) {
    const description =
      c.description ?? c.ingredientsPublic ?? `${c.name} — combo da ${BRAND}.`;
    items.push(
      item({
        id: c.id,
        title: c.name,
        description,
        link: `${SITE}/cardapio/combo/${c.slug ?? c.id}`,
        image_link: absUrl(c.imageUrl as string),
        availability: "in_stock",
        condition: "new",
        price: `${Number(c.salePrice ?? 0).toFixed(2)} BRL`,
        brand: BRAND,
        identifier_exists: "no",
        google_product_category: GOOGLE_CATEGORY_DEFAULT,
        product_type: "Combos",
      }),
    );
  }

  const feed =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<rss xmlns:g="http://base.google.com/ns/1.0" version="2.0">\n` +
    `  <channel>\n` +
    `    <title>${xml(BRAND)}</title>\n` +
    `    <link>${SITE}</link>\n` +
    `    <description>Catálogo de produtos da ${xml(BRAND)}.</description>\n` +
    items.join("\n") +
    `\n  </channel>\n</rss>\n`;

  return new NextResponse(feed, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}
