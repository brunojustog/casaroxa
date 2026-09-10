"use server";

// PAY-13b1 (schema59, docs 171/172) — actions ADMIN da sincronização in-place de cobrança (UPDATE_VALUE).
// RBAC no boundary do servidor (GO §16): "Atualizar cobrança" e "Verificar estado" são ADMIN-only; OPERADOR negado.
import { revalidatePath } from "next/cache";
import {
  updateStaleChargeForSale,
  verifyOperation,
} from "@/server/services/payment-operation.service";
import { requireRole, runAction, type ActionResult } from "@/server/auth-helpers";
import type { OnlinePaymentOperationState } from "@prisma/client";

export interface OperationSummary {
  operationId: string;
  state: OnlinePaymentOperationState;
}

/** "Atualizar cobrança" (ADMIN) — claim + sync completo. Gate composto (asaasEnabled × PAYMENT_UPDATE_VALUE_ENABLED). */
export async function updateStaleChargeAction(saleId: string): Promise<ActionResult<OperationSummary>> {
  return runAction(async () => {
    const user = await requireRole("ADMIN");
    const op = await updateStaleChargeForSale(saleId, user.id);
    revalidatePath(`/vendas/${saleId}`);
    revalidatePath("/vendas");
    return { operationId: op.id, state: op.state };
  });
}

/** "Verificar estado" (ADMIN) — recovery GET-only; funciona mesmo com o gate desligado (nunca autoriza PUT novo). */
export async function verifyPaymentOperationAction(
  operationId: string,
  saleId: string,
): Promise<ActionResult<OperationSummary>> {
  return runAction(async () => {
    await requireRole("ADMIN");
    const op = await verifyOperation(operationId);
    revalidatePath(`/vendas/${saleId}`);
    revalidatePath("/vendas");
    return { operationId: op.id, state: op.state };
  });
}
