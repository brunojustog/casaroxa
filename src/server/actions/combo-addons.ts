"use server";

import { revalidatePath } from "next/cache";
import { comboAddonSchema } from "@/schemas/combo-addon.schema";
import {
  createComboAddon,
  updateComboAddon,
  deleteComboAddon,
} from "@/server/services/combo.service";
import {
  BusinessError,
  requireRole,
  runAction,
  type ActionResult,
} from "@/server/auth-helpers";
import { PAPEIS_DO_CATALOGO } from "@/domain/papeis-do-catalogo";

function revalidateComboAddons(comboId: string) {
  revalidatePath(`/combos/${comboId}`);
  revalidatePath("/cardapio");
  revalidatePath(`/cardapio/combo/${comboId}`);
}

export async function createComboAddonAction(
  comboId: string,
  raw: unknown,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireRole(PAPEIS_DO_CATALOGO);
    const parsed = comboAddonSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(
        parsed.error.errors[0]?.message ?? "Dados inválidos",
      );
    }
    await createComboAddon(comboId, parsed.data);
  });
  if (result.ok) revalidateComboAddons(comboId);
  return result;
}

export async function updateComboAddonAction(
  id: string,
  comboId: string,
  raw: unknown,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireRole(PAPEIS_DO_CATALOGO);
    const parsed = comboAddonSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(
        parsed.error.errors[0]?.message ?? "Dados inválidos",
      );
    }
    await updateComboAddon(id, parsed.data);
  });
  if (result.ok) revalidateComboAddons(comboId);
  return result;
}

export async function deleteComboAddonAction(
  id: string,
  comboId: string,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireRole(PAPEIS_DO_CATALOGO);
    await deleteComboAddon(id);
  });
  if (result.ok) revalidateComboAddons(comboId);
  return result;
}
