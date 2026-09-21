import type { Prisma } from "@prisma/client";

/**
 * A ÚNICA definição de "este item está à venda para o cliente".
 *
 * Existe porque o atendente de IA montava seu próprio filtro (`active + salePrice > 0`) e
 * acabava oferecendo 148 produtos ocultos — incluindo a Coxa Recheada e três cachaças
 * (AI-SAFE-002). A causa não foi esquecimento: foi haver DUAS definições de "público" no
 * sistema, uma no fluxo do site e outra no prompt.
 *
 * Com este módulo há uma só. O site e o agente importam a mesma constante, então
 * despublicar um item no admin o remove dos dois caminhos no mesmo instante — não existe
 * snapshot, cópia nem cache intermediário a invalidar.
 *
 * `category` NÃO entra aqui de propósito: ela decide apenas ONDE o item aparece
 * (`/cardapio` x `/emporio`), não SE ele está à venda. Misturar as duas coisas esconderia
 * o empório inteiro do agente.
 */
export const PUBLICAMENTE_A_VENDA = {
  showInMenu: true,
  active: true,
  salePrice: { gt: 0 },
} satisfies Prisma.ProductWhereInput;

/** Mesma regra para combos. */
export const COMBO_PUBLICAMENTE_A_VENDA = {
  showInMenu: true,
  active: true,
  salePrice: { gt: 0 },
} satisfies Prisma.ComboWhereInput;

/**
 * Campos que podem chegar ao cliente.
 *
 * Lista de permissão, não de bloqueio: o agente recebe exatamente isto e nada mais. Se
 * amanhã alguém acrescentar `custoOculto` ao Product, ele não vaza por omissão — teria
 * que ser adicionado aqui de propósito.
 *
 * Fora daqui, e deliberadamente: totalCost, targetCmv, margem, fornecedor, histórico de
 * compra, notas internas, status administrativo, estoque bruto.
 */
export const CAMPOS_SEGUROS_DO_PRODUTO = {
  id: true,
  slug: true,
  name: true,
  description: true,
  salePrice: true,
  imageUrl: true,
  gallery: true,
  portionLabel: true,
  category: true,
  subcategory: true,
  ingredientsPublic: true,
  availableDays: true,
  requiresKitchen: true,
} satisfies Prisma.ProductSelect;

/**
 * Link canônico público. Mesma forma que o site usa (`/cardapio/${tipo}/${slug ?? id}`),
 * derivada de um só lugar para o agente não montar slug provável por conta própria.
 */
export function linkCanonico(
  tipo: "produto" | "combo",
  item: { slug: string | null; id: string },
  base?: string | null,
): string {
  const caminho = `/cardapio/${tipo}/${item.slug ?? item.id}`;
  const raiz = (base ?? process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/+$/, "");
  return raiz ? `${raiz}${caminho}` : caminho;
}
