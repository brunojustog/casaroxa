/**
 * Cozinha — o que falta cadastrar, e o necessário para cadastrar.
 *
 * A lista só mostra produto que EXIGE receita (`requiresRecipe`). Revenda — taxa de
 * entrega, pão de queijo da estufa, banha, torta congelada, item de empório — não tem
 * ficha: o custo vem da compra. Se entrassem aqui, a cozinheira travaria no primeiro item
 * impossível e a lista nunca zeraria.
 */
import { prisma } from "@/lib/prisma";

export type ProdutoSemReceita = {
  id: string;
  name: string;
  imageUrl: string | null;
  category: string;
};

/** Produtos ativos que exigem receita e ainda não têm nenhum ingrediente. */
export async function listarProdutosSemReceita(): Promise<ProdutoSemReceita[]> {
  const produtos = await prisma.product.findMany({
    where: {
      active: true,
      requiresRecipe: true,
      OR: [{ recipe: null }, { recipe: { items: { none: {} } } }],
    },
    select: { id: true, name: true, imageUrl: true, category: true },
    orderBy: { name: "asc" },
  });
  return produtos.map((p) => ({ ...p, category: String(p.category) }));
}

/** Quantos já foram cadastrados, para ela ver a lista encurtando. */
export async function progressoDaCozinha(): Promise<{ faltam: number; prontos: number }> {
  const [faltam, prontos] = await Promise.all([
    prisma.product.count({
      where: {
        active: true,
        requiresRecipe: true,
        OR: [{ recipe: null }, { recipe: { items: { none: {} } } }],
      },
    }),
    prisma.product.count({
      where: { active: true, requiresRecipe: true, recipe: { items: { some: {} } } },
    }),
  ]);
  return { faltam, prontos };
}

export type ProdutoParaReceita = {
  id: string;
  name: string;
  imageUrl: string | null;
  itens: Array<{ ingredientId: string; nome: string; unidade: string; quantidade: string }>;
};

export async function getProdutoParaReceita(id: string): Promise<ProdutoParaReceita | null> {
  const p = await prisma.product.findFirst({
    where: { id, active: true },
    select: {
      id: true,
      name: true,
      imageUrl: true,
      recipe: {
        select: {
          items: {
            select: {
              quantity: true,
              ingredient: { select: { id: true, name: true, unit: true } },
            },
            orderBy: { id: "asc" },
          },
        },
      },
    },
  });
  if (!p) return null;

  return {
    id: p.id,
    name: p.name,
    imageUrl: p.imageUrl,
    itens: (p.recipe?.items ?? []).map((i) => ({
      ingredientId: i.ingredient.id,
      nome: i.ingredient.name,
      unidade: String(i.ingredient.unit),
      quantidade: String(Number(i.quantity)),
    })),
  };
}

export type IngredienteBusca = { id: string; nome: string; unidade: string };

/**
 * Ingredientes para o campo de busca.
 *
 * A unidade vem daqui e nunca é escolhida por ela — ela só digita o número. Escolher
 * unidade errada é a forma mais fácil de estragar um custo sem ninguém notar.
 */
export async function listarIngredientes(): Promise<IngredienteBusca[]> {
  const ings = await prisma.ingredient.findMany({
    where: { active: true },
    select: { id: true, name: true, unit: true },
    orderBy: { name: "asc" },
  });
  return ings.map((i) => ({ id: i.id, nome: i.name, unidade: String(i.unit) }));
}

/** Para a tela do Bruno marcar o que é revenda. */
export async function listarProdutosParaMarcar() {
  return prisma.product.findMany({
    where: { active: true },
    select: {
      id: true,
      name: true,
      category: true,
      requiresRecipe: true,
      recipe: { select: { _count: { select: { items: true } } } },
    },
    orderBy: [{ requiresRecipe: "desc" }, { name: "asc" }],
  });
}
