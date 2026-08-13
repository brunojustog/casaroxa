"use server";

import { revalidatePath } from "next/cache";
import {
  cashOpenSchema,
  cashMovementSchema,
  cashCloseSchema,
} from "@/schemas/cash.schema";
import {
  openSession,
  addMovement,
  closeSession,
} from "@/server/services/cash.service";
import {
  BusinessError,
  requireAuth,
  runAction,
  type ActionResult,
} from "@/server/auth-helpers";

function revalidateCaixa() {
  revalidatePath("/caixa");
  revalidatePath("/dashboard");
}

export async function openCashSessionAction(
  raw: unknown,
): Promise<ActionResult<{ id: string }>> {
  const result = await runAction(async () => {
    const user = await requireAuth();
    const parsed = cashOpenSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(
        parsed.error.errors[0]?.message ?? "Dados inválidos",
      );
    }
    const s = await openSession(parsed.data, user.id);
    return { id: s.id };
  });
  if (result.ok) revalidateCaixa();
  return result;
}

export async function addCashMovementAction(
  sessionId: string,
  raw: unknown,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    const user = await requireAuth();
    const parsed = cashMovementSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(
        parsed.error.errors[0]?.message ?? "Dados inválidos",
      );
    }
    await addMovement(sessionId, parsed.data, user.id);
  });
  if (result.ok) revalidateCaixa();
  return result;
}

export async function closeCashSessionAction(
  id: string,
  raw: unknown,
): Promise<
  ActionResult<{
    expectedCash: number;
    countedCash: number;
    difference: number;
    cashSales: number;
  }>
> {
  const result = await runAction(async () => {
    const user = await requireAuth();
    const parsed = cashCloseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(
        parsed.error.errors[0]?.message ?? "Dados inválidos",
      );
    }
    const r = await closeSession(id, parsed.data, user.id);
    return {
      expectedCash: r.expectedCash,
      countedCash: r.countedCash,
      difference: r.difference,
      cashSales: r.cashSales,
    };
  });
  if (result.ok) revalidateCaixa();
  return result;
}
