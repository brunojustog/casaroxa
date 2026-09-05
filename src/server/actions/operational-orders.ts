"use server";

import { revalidatePath } from "next/cache";
import { operationalActionSchema } from "@/schemas/operational-order.schema";
import {
  advanceOperationalOrder, type OperationalActionResult,
} from "@/server/services/operational-order-orchestrator.service";
import {
  BusinessError, requireRole, runAction, type ActionResult,
} from "@/server/auth-helpers";

/**
 * Ação canônica de pedido (B2.5 / doc 98). Único entrypoint para a UI futura avançar o
 * fulfillment sem escolher primitive. RBAC: ações normais (CONFIRM/START_PRODUCTION/MARK_READY/
 * START_DELIVERY/COMPLETE) = OPERADOR+ADMIN, alinhado às primitives subjacentes (UX-RBAC-01) —
 * NÃO é bypass (CANCEL/REOPEN/CORRECT não passam por aqui; o orchestrator não expõe ação ADMIN-only).
 */
export async function advanceOperationalOrderAction(
  raw: unknown,
): Promise<ActionResult<OperationalActionResult>> {
  const result = await runAction(async () => {
    const user = await requireRole(["ADMIN", "OPERADOR"]);
    const parsed = operationalActionSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(parsed.error.errors[0]?.message ?? "Dados inválidos");
    }
    return await advanceOperationalOrder(parsed.data.canonicalId, parsed.data.action, {
      userId: user.id,
      role: user.role,
    });
  });
  if (result.ok) {
    revalidatePath("/hoje");
    revalidatePath("/pedidos");
    revalidatePath("/agenda");
    revalidatePath("/encomendas");
    revalidatePath("/vendas");
  }
  return result;
}
