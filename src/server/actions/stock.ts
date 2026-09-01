"use server";

import { revalidatePath } from "next/cache";
import { stockMovementFormSchema } from "@/schemas/stock.schema";
import { registerStockMovement } from "@/server/services/stock.service";
import {
  BusinessError,
  requireAuth,
  requireRole,
  runAction,
  type ActionResult,
} from "@/server/auth-helpers";

export async function registerStockMovementAction(
  raw: unknown,
): Promise<ActionResult<{ id: string; balance: number }>> {
  const result = await runAction(async () => {
    const user = await requireAuth();
    const parsed = stockMovementFormSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(parsed.error.errors[0]?.message ?? "Dados inválidos");
    }
    // UX-RBAC-02: autorização por TIPO, APÓS validar o input (não confiar no valor cru
    // do cliente). PERDA = evento operacional legítimo (OPERADOR); AJUSTE/ENTRADA/SAIDA =
    // correção/atalho manual do ledger com primitives canônicas (Compras/Sale) → ADMIN.
    if (parsed.data.type !== "PERDA") await requireRole("ADMIN");
    return registerStockMovement(parsed.data, user.id);
  });
  if (result.ok) {
    revalidatePath("/estoque");
    revalidatePath("/dashboard");
    if ((raw as { ingredientId?: string })?.ingredientId) {
      revalidatePath(`/estoque/${(raw as { ingredientId: string }).ingredientId}`);
    }
  }
  return result;
}
