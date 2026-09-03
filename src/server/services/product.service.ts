import { canonicalSubcategory, distinctSubcategories } from "@/domain/catalog-taxonomy";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { toDecimal } from "@/lib/decimal";
import { slugify } from "@/lib/slug";
import { BusinessError } from "@/server/auth-helpers";
import type {
  ProductFormData,
  ProductListFilters,
} from "@/schemas/product.schema";

// ---------- Listagem ----------

export async function listProducts(filters: ProductListFilters) {
  const where: Prisma.ProductWhereInput = {};

  if (filters.active === "active") where.active = true;
  else if (filters.active === "inactive") where.active = false;

  if (filters.category) where.category = filters.category;
  if (filters.subcategory) where.subcategory = filters.subcategory;
  if (filters.status) where.status = filters.status;

  if (filters.search && filters.search.trim().length > 0) {
    const term = filters.search.trim();
    where.OR = [{ name: { contains: term, mode: "insensitive" } }];
    // Busca por código da balança: "343" acha o scaleCode "000343".
    if (/^\d+$/.test(term)) {
      where.OR.push({ scaleCode: term.padStart(6, "0") });
    }
  }

  return prisma.product.findMany({
    where,
    orderBy: [{ category: "asc" }, { name: "asc" }],
    include: {
      recipe: { select: { id: true, reviewed: true } },
      _count: { select: { comboItems: true } },
    },
  });
}

export type ProductListItem = Awaited<ReturnType<typeof listProducts>>[number];

/** Fase E (ponto 10) — subcategorias já usadas (distintas, não-nulas), para reuso no cadastro
 *  via datalist e evitar variantes acidentais ("Queijo" / "queijos" / "QUEIJOS"). */
export async function listProductSubcategories(): Promise<string[]> {
  const rows = await prisma.product.findMany({
    where: { subcategory: { not: null } },
    select: { subcategory: true },
    distinct: ["subcategory"],
    orderBy: { subcategory: "asc" },
  });
  // E-B: uma grafia por subcategoria (chave case-insensitive; primeira grafia vence), ordenada pt-BR.
  return distinctSubcategories(rows.map((r) => r.subcategory));
}

/**
 * E-B (doc 110 §normalização): ao gravar, reutiliza a grafia já cadastrada com a mesma chave ("carvão" → "Carvão").
 * Não é fuzzy: só case/espaços. Sem tabela de subcategorias.
 */
async function canonicalizeSubcategoryForWrite(raw: string | null | undefined): Promise<string | null> {
  if (raw == null || raw.trim().length === 0) return null;
  return canonicalSubcategory(raw, await listProductSubcategories());
}

// ---------- Get/detail ----------

export function getProductById(id: string) {
  return prisma.product.findUnique({
    where: { id },
    include: {
      recipe: {
        include: {
          items: { include: { ingredient: true }, orderBy: { createdAt: "asc" } },
        },
      },
      _count: { select: { comboItems: true } },
    },
  });
}

export function getProductPriceHistory(id: string) {
  return prisma.productPriceHistory.findMany({
    where: { productId: id },
    orderBy: { changedAt: "desc" },
    take: 50,
  });
}

// ---------- Create ----------

/** Slug único a partir do nome (colisão ganha sufixo -2, -3…). */
async function uniqueProductSlug(name: string): Promise<string> {
  const base = slugify(name) || "produto";
  let candidate = base;
  for (let i = 2; i < 50; i++) {
    const dup = await prisma.product.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!dup) return candidate;
    candidate = `${base}-${i}`;
  }
  return `${base}-${Date.now()}`;
}

export async function createProduct(input: ProductFormData) {
  const dup = await prisma.product.findUnique({
    where: { name: input.name },
    select: { id: true },
  });
  if (dup) throw new BusinessError(`Já existe um produto chamado "${input.name}".`);

  if (input.scaleCode) {
    const dupScale = await prisma.product.findUnique({
      where: { scaleCode: input.scaleCode },
      select: { name: true },
    });
    if (dupScale) {
      throw new BusinessError(
        `O código de balança ${input.scaleCode} já está em uso por "${dupScale.name}".`,
      );
    }
  }

  if (input.barcode) {
    const dupBarcode = await prisma.product.findUnique({
      where: { barcode: input.barcode },
      select: { name: true },
    });
    if (dupBarcode) {
      throw new BusinessError(
        `O código de barras ${input.barcode} já está em uso por "${dupBarcode.name}".`,
      );
    }
  }

  return prisma.product.create({
    data: {
      name: input.name,
      slug: await uniqueProductSlug(input.name),
      category: input.category,
      type: input.type,
      subcategory: await canonicalizeSubcategoryForWrite(input.subcategory),
      portionLabel: input.portionLabel,
      salePrice: input.salePrice ?? null,
      targetCmv: input.targetCmv ?? null,
      description: input.description,
      notes: input.notes,
      status: input.status,
      active: input.active,
      imageUrl: input.imageUrl,
      showInMenu: input.showInMenu,
      requiresKitchen: input.requiresKitchen,
      ingredientsPublic: input.ingredientsPublic,
      gallery: input.gallery ?? Prisma.DbNull,
      youtubeUrl: input.youtubeUrl,
      scaleCode: input.scaleCode,
      scaleValidityDays: input.scaleValidityDays,
      scaleName: input.scaleName,
      barcode: input.barcode,
      ncm: input.ncm,
      cest: input.cest,
      cfop: input.cfop,
      priceHistory: input.salePrice
        ? { create: { oldPrice: null, newPrice: input.salePrice } }
        : undefined,
    },
  });
}

// ---------- Update ----------

export async function updateProduct(id: string, input: ProductFormData) {
  const current = await prisma.product.findUnique({ where: { id } });
  if (!current) throw new BusinessError("Produto não encontrado.");

  if (current.name !== input.name) {
    const dup = await prisma.product.findUnique({
      where: { name: input.name },
      select: { id: true },
    });
    if (dup && dup.id !== id) {
      throw new BusinessError(`Já existe um produto chamado "${input.name}".`);
    }
  }

  if (input.scaleCode && input.scaleCode !== current.scaleCode) {
    const dupScale = await prisma.product.findUnique({
      where: { scaleCode: input.scaleCode },
      select: { id: true, name: true },
    });
    if (dupScale && dupScale.id !== id) {
      throw new BusinessError(
        `O código de balança ${input.scaleCode} já está em uso por "${dupScale.name}".`,
      );
    }
  }

  if (input.barcode && input.barcode !== current.barcode) {
    const dupBarcode = await prisma.product.findUnique({
      where: { barcode: input.barcode },
      select: { id: true, name: true },
    });
    if (dupBarcode && dupBarcode.id !== id) {
      throw new BusinessError(
        `O código de barras ${input.barcode} já está em uso por "${dupBarcode.name}".`,
      );
    }
  }

  const oldPrice = current.salePrice ? toDecimal(current.salePrice) : null;
  const newPrice = input.salePrice ?? null;
  const priceChanged =
    (oldPrice === null && newPrice !== null) ||
    (oldPrice !== null && newPrice === null) ||
    (oldPrice !== null && newPrice !== null && !oldPrice.equals(newPrice));

  return prisma.$transaction(async (tx) => {
    const updated = await tx.product.update({
      where: { id },
      data: {
        name: input.name,
        category: input.category,
        type: input.type,
        subcategory: await canonicalizeSubcategoryForWrite(input.subcategory),
        portionLabel: input.portionLabel,
        salePrice: input.salePrice ?? null,
        targetCmv: input.targetCmv ?? null,
        description: input.description,
        notes: input.notes,
        status: input.status,
        active: input.active,
        imageUrl: input.imageUrl,
        showInMenu: input.showInMenu,
        ingredientsPublic: input.ingredientsPublic,
        gallery: input.gallery ?? Prisma.DbNull,
        youtubeUrl: input.youtubeUrl,
        scaleCode: input.scaleCode,
        scaleValidityDays: input.scaleValidityDays,
        scaleName: input.scaleName,
        barcode: input.barcode,
        ncm: input.ncm,
        cest: input.cest,
        cfop: input.cfop,
      },
    });

    if (priceChanged) {
      await tx.productPriceHistory.create({
        data: {
          productId: id,
          oldPrice: current.salePrice,
          newPrice: input.salePrice ?? null,
        },
      });
    }

    return updated;
  });
}

// ---------- Aplicar preço (vindo do simulador) ----------

export async function setProductSalePrice(id: string, newPrice: number) {
  const current = await prisma.product.findUnique({ where: { id } });
  if (!current) throw new BusinessError("Produto não encontrado.");

  const oldPrice = current.salePrice ? toDecimal(current.salePrice) : null;
  const changed =
    (oldPrice === null) || !oldPrice.equals(newPrice);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.product.update({
      where: { id },
      data: { salePrice: newPrice },
    });
    if (changed) {
      await tx.productPriceHistory.create({
        data: {
          productId: id,
          oldPrice: current.salePrice,
          newPrice,
        },
      });
    }
    return updated;
  });
}

// ---------- Soft activate/deactivate ----------

export async function setProductActive(id: string, active: boolean) {
  const p = await prisma.product.findUnique({ where: { id }, select: { id: true } });
  if (!p) throw new BusinessError("Produto não encontrado.");
  return prisma.product.update({ where: { id }, data: { active } });
}

export async function setProductShowInMenu(id: string, show: boolean) {
  const p = await prisma.product.findUnique({ where: { id }, select: { id: true } });
  if (!p) throw new BusinessError("Produto não encontrado.");
  return prisma.product.update({ where: { id }, data: { showInMenu: show } });
}

// ---------- Hard delete ----------

export async function deleteProduct(id: string) {
  const [comboCount, recipeItems] = await Promise.all([
    prisma.comboItem.count({ where: { productId: id } }),
    prisma.recipeItem.count({ where: { recipe: { productId: id } } }),
  ]);

  if (comboCount > 0) {
    throw new BusinessError(
      `Este produto está em ${comboCount} combo(s). Inative-o em vez de excluir.`,
    );
  }
  if (recipeItems > 0) {
    throw new BusinessError(
      "Este produto tem ficha técnica com ingredientes. Remova os itens da ficha antes de excluir.",
    );
  }

  await prisma.product.delete({ where: { id } });
}

// ---------- Duplicar ----------

export async function duplicateProduct(id: string) {
  const original = await prisma.product.findUnique({
    where: { id },
    include: { recipe: { include: { items: true } } },
  });
  if (!original) throw new BusinessError("Produto não encontrado.");

  // Garante nome único: appendizing "(cópia)" e número se necessário
  let name = `${original.name} (cópia)`;
  let suffix = 2;
  while (await prisma.product.findUnique({ where: { name }, select: { id: true } })) {
    name = `${original.name} (cópia ${suffix++})`;
  }

  return prisma.$transaction(async (tx) => {
    const copy = await tx.product.create({
      data: {
        name,
        category: original.category,
        type: original.type,
        portionLabel: original.portionLabel,
        salePrice: original.salePrice,
        targetCmv: original.targetCmv,
        description: original.description,
        notes: original.notes,
        status: "INATIVO", // cópia começa inativa para revisão
        active: true,
        totalCost: original.totalCost,
      },
    });

    if (original.recipe) {
      const newRecipe = await tx.recipe.create({
        data: {
          productId: copy.id,
          totalCost: original.recipe.totalCost,
          reviewed: false,
          notes: original.recipe.notes,
        },
      });

      for (const item of original.recipe.items) {
        await tx.recipeItem.create({
          data: {
            recipeId: newRecipe.id,
            ingredientId: item.ingredientId,
            quantity: item.quantity,
            unit: item.unit,
            unitCostSnapshot: item.unitCostSnapshot,
            totalCost: item.totalCost,
            notes: item.notes,
          },
        });
      }
    }

    return copy;
  });
}
