import { Prisma, StockMovementType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { toDecimal, sumDecimal, toNumber } from "@/lib/decimal";
import { BusinessError } from "@/server/auth-helpers";
import type {
  StockListFilters,
  StockMovementFormData,
} from "@/schemas/stock.schema";

// ---------- Direção do movimento ----------

/** Sinal do movimento: +1 adiciona ao saldo, -1 subtrai. */
export function movementSign(type: StockMovementType): 1 | -1 {
  switch (type) {
    case "ENTRADA":
    case "AJUSTE":
      return 1;
    case "SAIDA":
    case "PERDA":
      return -1;
  }
}

// ---------- Saldo ----------

/**
 * Saldo de um ingrediente: soma assinada de todos os movimentos.
 * Calculado em SQL para ser eficiente quando houver muitos movimentos.
 */
export async function getStockBalance(ingredientId: string): Promise<number> {
  const movements = await prisma.stockMovement.findMany({
    where: { ingredientId },
    select: { type: true, quantity: true },
  });
  return movements.reduce(
    (acc, m) => acc + movementSign(m.type) * Number(m.quantity),
    0,
  );
}

/**
 * DATA-012: primitive central de saldo por ingrediente via AGGREGATE no
 * PostgreSQL (`groupBy [ingredientId, type] + _sum(quantity)`), aplicando o sinal
 * do type sobre os poucos grupos (≤4 por ingrediente) em Decimal (exato). Em vez
 * de transferir o ledger inteiro pra Node (findMany + reduce), transfere só
 * ~(nº ingredientes × nº types) linhas. `StockMovement` continua sendo a ÚNICA
 * fonte de verdade — nada é materializado. Ingredientes sem movimento NÃO
 * aparecem no mapa (o caller trata ausência como 0).
 * @param ingredientIds opcional — restringe o cálculo a esses ingredientes.
 */
export async function getStockBalances(
  ingredientIds?: string[],
): Promise<Map<string, number>> {
  const groups = await prisma.stockMovement.groupBy({
    by: ["ingredientId", "type"],
    where: ingredientIds ? { ingredientId: { in: ingredientIds } } : undefined,
    _sum: { quantity: true },
  });
  // Acumula por ingrediente em Decimal (exato) — o sinal vem do type.
  const parts = new Map<string, Prisma.Decimal[]>();
  for (const g of groups) {
    const signed = toDecimal(g._sum.quantity ?? 0).times(movementSign(g.type));
    const arr = parts.get(g.ingredientId);
    if (arr) arr.push(signed);
    else parts.set(g.ingredientId, [signed]);
  }
  const balances = new Map<string, number>();
  for (const [id, arr] of parts) balances.set(id, toNumber(sumDecimal(arr)));
  return balances;
}

/** Saldo de todos os ingredientes. Retorna mapa ingredientId → saldo. */
export async function getAllStockBalances(): Promise<Map<string, number>> {
  return getStockBalances();
}

// ---------- Tipo enriquecido para listagem ----------

export type IngredientStockRow = {
  id: string;
  name: string;
  category: string;
  unit: string;
  unitCost: number;
  active: boolean;
  balance: number;
  /** Mínimo desejado (null = sem alerta configurado). */
  minStock: number | null;
  /** true se minStock > 0 e balance < minStock. */
  belowMin: boolean;
  lastMovementAt: Date | null;
  /** Próxima data de validade (entre as ENTRADAs com expiryDate definido). */
  nextExpiryDate: Date | null;
  /** Movimentos do mês (últimos 30 dias). */
  movementsLast30Days: number;
};

/**
 * Lista ingredientes com saldo + dados úteis para a página /estoque.
 * Filtros:
 *  - search: nome do ingrediente (case-insensitive)
 *  - filter:
 *    - "expiring": ingredientes com nextExpiryDate em até 7 dias
 *    - "empty": ingredientes com saldo zerado/negativo MAS usados em fichas
 *    - "all": todos ativos
 */
export async function listStockOverview(
  filters: StockListFilters,
): Promise<IngredientStockRow[]> {
  const where: Prisma.IngredientWhereInput = { active: true };
  if (filters.search && filters.search.trim().length > 0) {
    where.name = { contains: filters.search, mode: "insensitive" };
  }

  const ingredients = await prisma.ingredient.findMany({
    where,
    orderBy: [{ category: "asc" }, { name: "asc" }],
    include: {
      _count: { select: { recipeItems: true } },
    },
  });

  const now = new Date();
  const last30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const sevenDays = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  // DATA-012: em vez de carregar todos os movimentos de cada ingrediente e
  // reduzir em JS, deriva saldo + metadados por AGGREGATE no Postgres. Query
  // count constante (não N+1): 1 balances + 1 max(createdAt) + 1 min(expiryDate) +
  // 1 count(30d).
  const ids = ingredients.map((i) => i.id);
  const [balances, meta, expiry, recent] = await Promise.all([
    getStockBalances(ids),
    prisma.stockMovement.groupBy({
      by: ["ingredientId"],
      where: { ingredientId: { in: ids } },
      _max: { createdAt: true },
    }),
    prisma.stockMovement.groupBy({
      by: ["ingredientId"],
      where: { ingredientId: { in: ids }, expiryDate: { gte: now } },
      _min: { expiryDate: true },
    }),
    prisma.stockMovement.groupBy({
      by: ["ingredientId"],
      where: { ingredientId: { in: ids }, createdAt: { gte: last30 } },
      _count: { _all: true },
    }),
  ]);
  const lastMovementByIng = new Map(meta.map((m) => [m.ingredientId, m._max.createdAt]));
  const nextExpiryByIng = new Map(expiry.map((e) => [e.ingredientId, e._min.expiryDate]));
  const recent30ByIng = new Map(recent.map((r) => [r.ingredientId, r._count._all]));

  const rows: IngredientStockRow[] = ingredients.map((ing) => {
    const balance = balances.get(ing.id) ?? 0;
    const lastMovementAt = lastMovementByIng.get(ing.id) ?? null;
    const nextExpiryDate = nextExpiryByIng.get(ing.id) ?? null;
    const movementsLast30Days = recent30ByIng.get(ing.id) ?? 0;

    const minStock = ing.minStock !== null ? Number(ing.minStock) : null;
    const belowMin = minStock !== null && minStock > 0 && balance < minStock;
    return {
      id: ing.id,
      name: ing.name,
      category: ing.category,
      unit: ing.unit,
      unitCost: Number(ing.unitCost),
      active: ing.active,
      balance,
      minStock,
      belowMin,
      lastMovementAt,
      nextExpiryDate,
      movementsLast30Days,
    };
  });

  // Filtros derivados
  if (filters.filter === "expiring") {
    return rows.filter(
      (r) => r.nextExpiryDate && r.nextExpiryDate <= sevenDays,
    );
  }
  if (filters.filter === "empty") {
    const usedInRecipes = new Set(
      ingredients.filter((i) => i._count.recipeItems > 0).map((i) => i.id),
    );
    return rows.filter((r) => r.balance <= 0 && usedInRecipes.has(r.id));
  }
  if (filters.filter === "below_min") {
    return rows.filter((r) => r.belowMin);
  }
  return rows;
}

/**
 * Conta ingredientes ativos com saldo abaixo do mínimo configurado.
 * Usado no dashboard como alerta.
 */
export async function countBelowMinStock(
  sharedBalances?: Map<string, number>,
): Promise<number> {
  const ingredients = await prisma.ingredient.findMany({
    where: { active: true, minStock: { not: null, gt: 0 } },
    select: { id: true, minStock: true },
  });
  // DATA-012: saldo via aggregate (não carrega movimentos). No dashboard, reutiliza
  // um único snapshot agregado (evita rodar o aggregate 3×).
  const balances = sharedBalances ?? (await getStockBalances(ingredients.map((i) => i.id)));
  let count = 0;
  for (const ing of ingredients) {
    if (ing.minStock === null) continue;
    const balance = balances.get(ing.id) ?? 0;
    if (balance < Number(ing.minStock)) count += 1;
  }
  return count;
}

// ---------- Histórico de movimentos ----------

export async function listMovementsByIngredient(ingredientId: string, limit = 100) {
  return prisma.stockMovement.findMany({
    where: { ingredientId },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { user: { select: { name: true } } },
  });
}

// ---------- Registrar movimento ----------

export async function registerStockMovement(
  input: StockMovementFormData,
  userId?: string,
): Promise<{ id: string; balance: number }> {
  const ing = await prisma.ingredient.findUnique({
    where: { id: input.ingredientId },
    select: { id: true, name: true, active: true },
  });
  if (!ing) throw new BusinessError("Ingrediente não encontrado.");
  if (!ing.active) throw new BusinessError(`Ingrediente "${ing.name}" está inativo.`);

  const movement = await prisma.stockMovement.create({
    data: {
      ingredientId: input.ingredientId,
      type: input.type,
      quantity: input.quantity,
      unitCost: input.unitCost ?? null,
      lotNumber: input.lotNumber,
      expiryDate: input.expiryDate,
      notes: input.notes,
      referenceType: "MANUAL",
      userId: userId ?? null,
    },
  });

  const balance = await getStockBalance(input.ingredientId);
  return { id: movement.id, balance };
}

// ---------- Métricas para dashboard ----------

export async function countMovementsLast30Days(): Promise<number> {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  return prisma.stockMovement.count({ where: { createdAt: { gte: since } } });
}

export async function countExpiringSoon(
  daysThreshold = 7,
  sharedBalances?: Map<string, number>,
): Promise<number> {
  const now = new Date();
  const limit = new Date(now.getTime() + daysThreshold * 24 * 60 * 60 * 1000);

  // Conta ingredientes ativos cuja próxima validade ∈ [now, limit] E que ainda
  // têm saldo positivo (caso contrário, não temos o lote).
  // DATA-012: saldo por aggregate + presença de validade próxima por aggregate
  // (mantém a semântica; a parte de expiryDate exige linhas, mas só as do range).
  const actives = await prisma.ingredient.findMany({
    where: { active: true },
    select: { id: true },
  });
  const ids = actives.map((i) => i.id);
  const [balances, upcoming] = await Promise.all([
    sharedBalances
      ? Promise.resolve(sharedBalances)
      : getStockBalances(ids),
    prisma.stockMovement.groupBy({
      by: ["ingredientId"],
      where: { ingredientId: { in: ids }, expiryDate: { gte: now, lte: limit } },
      _count: { _all: true },
    }),
  ]);
  const upcomingSet = new Set(upcoming.map((u) => u.ingredientId));

  let count = 0;
  for (const ing of actives) {
    if ((balances.get(ing.id) ?? 0) <= 0) continue;
    if (upcomingSet.has(ing.id)) count += 1;
  }
  return count;
}

export async function countEmptyButUsed(
  sharedBalances?: Map<string, number>,
): Promise<number> {
  const ingredients = await prisma.ingredient.findMany({
    where: { active: true },
    select: { id: true, _count: { select: { recipeItems: true } } },
  });
  // DATA-012: só ingredientes usados em fichas importam; saldo via aggregate.
  const used = ingredients.filter((i) => i._count.recipeItems > 0);
  const balances = sharedBalances ?? (await getStockBalances(used.map((i) => i.id)));
  let count = 0;
  for (const ing of used) {
    if ((balances.get(ing.id) ?? 0) <= 0) count += 1;
  }
  return count;
}

// ---------- Util para forms ----------

export async function getActiveIngredientsForStock() {
  return prisma.ingredient.findMany({
    where: { active: true },
    orderBy: [{ category: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      category: true,
      unit: true,
      unitCost: true,
    },
  });
}

export function getIngredient(id: string) {
  return prisma.ingredient.findUnique({ where: { id } });
}

/** Movimentos com mais detalhes (usado em /estoque/[ingredientId]). */
export type MovementWithUser = Prisma.StockMovementGetPayload<{
  include: { user: { select: { name: true } } };
}>;
