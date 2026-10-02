"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { saveRecipeSchema } from "@/schemas/recipe.schema";
import { saveRecipe } from "@/server/services/recipe.service";
import {
  BusinessError,
  requireRole,
  runAction,
  type ActionResult,
} from "@/server/auth-helpers";

/**
 * Salvar receita pela tela da cozinha.
 *
 * POR QUE NÃO USA `saveRecipeAction` DIRETO: aquela action é `requireRole("ADMIN")`, e
 * quem cadastra aqui é a cozinheira (OPERADOR). Afrouxar o gate de lá abriria junto o
 * `/fichas-tecnicas` inteiro, que é tela de gestão — inclusive versionamento e aprovação.
 *
 * O que importa é preservado: valida com o MESMO `saveRecipeSchema` e chama o MESMO
 * `saveRecipe`, que roda em transação, grava os snapshots de custo, dispara a cascata de
 * recálculo e zera `Recipe.reviewed`. Nada escreve em RecipeItem por fora.
 *
 * `reviewed` zerado é de propósito: o que ela cadastra nasce "aguardando conferência" e o
 * Bruno aprova depois em /fichas-tecnicas.
 */

/** Pendência vira observação da receita — cai na mesma tela onde o Bruno já revisa. */
const PREFIXO_PENDENCIA = "PENDÊNCIA DA COZINHA:";

const receitaDaCozinhaSchema = saveRecipeSchema.extend({
  /** "não achei o ingrediente, é isto:" — saída para ela não travar. */
  naoAchei: z.string().trim().max(500).nullish(),
});

export async function salvarReceitaDaCozinhaAction(
  raw: unknown,
): Promise<ActionResult<{ id: string }>> {
  const result = await runAction(async () => {
    await requireRole(["ADMIN", "OPERADOR", "COZINHA"]);

    const parsed = receitaDaCozinhaSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(
        parsed.error.errors[0]?.message ?? "Confira os ingredientes e as quantidades.",
      );
    }

    const { naoAchei, ...dados } = parsed.data;

    if (!dados.items.length && !naoAchei) {
      throw new BusinessError("Coloque pelo menos um ingrediente antes de salvar.");
    }

    const notes = naoAchei
      ? [dados.notes, `${PREFIXO_PENDENCIA} ${naoAchei}`].filter(Boolean).join("\n")
      : dados.notes;

    const recipe = await saveRecipe({ ...dados, notes: notes ?? null });
    return { id: recipe.id };
  });

  if (result.ok) {
    const productId = (raw as { productId?: string })?.productId;
    revalidatePath("/cozinha/receitas");
    if (productId) {
      revalidatePath(`/cozinha/receitas/${productId}`);
      revalidatePath(`/fichas-tecnicas/${productId}`);
    }
    revalidatePath("/fichas-tecnicas");
  }
  return result;
}

/**
 * Marca se um produto exige receita.
 *
 * Revenda (empório, estufa, taxa de entrega, congelado de terceiro) não tem ficha: o custo
 * vem da compra. Sem isso a lista da cozinha nunca zera e ela trava no primeiro item que
 * não tem como cadastrar.
 */
const marcarSchema = z.object({
  productId: z.string().min(1),
  requiresRecipe: z.boolean(),
});

export async function marcarExigeReceitaAction(raw: unknown): Promise<ActionResult<null>> {
  const result = await runAction(async () => {
    await requireRole("ADMIN");
    const parsed = marcarSchema.safeParse(raw);
    if (!parsed.success) throw new BusinessError("Produto inválido.");

    const { prisma } = await import("@/lib/prisma");
    await prisma.product.update({
      where: { id: parsed.data.productId },
      data: { requiresRecipe: parsed.data.requiresRecipe },
    });
    return null;
  });

  if (result.ok) {
    revalidatePath("/cozinha/receitas");
    revalidatePath("/produtos/exigem-receita");
  }
  return result;
}
