"use server";

import { revalidatePath } from "next/cache";
import {
  saleHeaderFormSchema,
  saleItemFormSchema,
  saleItemUpdateSchema,
  salePaymentFormSchema,
  saleProgressUpdateSchema,
  concludeSaleInputSchema,
} from "@/schemas/sale.schema";
import {
  addSaleItem,
  addSalePayment,
  cancelSale,
  completeSaleManually,
  createSale,
  removeSaleItem,
  removeSalePayment,
  reopenSale,
  setSaleProgress,
  updateSaleHeader,
  updateSaleItem,
} from "@/server/services/sales.service";
import {
  BusinessError,
  ForbiddenError,
  requireAuth,
  requireRole,
  runAction,
  type ActionResult,
} from "@/server/auth-helpers";
import { PROGRESSOS_DA_COZINHA } from "@/domain/operational-capabilities";

function revalidateSales(id?: string) {
  revalidatePath("/vendas");
  if (id) revalidatePath(`/vendas/${id}`);
  revalidatePath("/dashboard");
}

function revalidateAfterStockChange(id?: string) {
  revalidateSales(id);
  revalidatePath("/estoque");
}

// ---------- Cabeçalho ----------

export async function createSaleAction(
  raw: unknown,
): Promise<ActionResult<{ id: string }>> {
  const result = await runAction(async () => {
    const user = await requireAuth();
    const parsed = saleHeaderFormSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(parsed.error.errors[0]?.message ?? "Dados inválidos");
    }
    const sale = await createSale(parsed.data, user.id);
    return { id: sale.id };
  });
  if (result.ok) revalidateSales(result.data?.id);
  return result;
}

export async function updateSaleHeaderAction(
  id: string,
  raw: unknown,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireAuth();
    const parsed = saleHeaderFormSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(parsed.error.errors[0]?.message ?? "Dados inválidos");
    }
    await updateSaleHeader(id, parsed.data);
  });
  if (result.ok) revalidateSales(id);
  return result;
}

// ---------- Items ----------

export async function addSaleItemAction(
  saleId: string,
  raw: unknown,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireAuth();
    const parsed = saleItemFormSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(parsed.error.errors[0]?.message ?? "Dados inválidos");
    }
    await addSaleItem(saleId, parsed.data);
  });
  if (result.ok) revalidateSales(saleId);
  return result;
}

export async function removeSaleItemAction(
  itemId: string,
  saleId: string,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireAuth();
    await removeSaleItem(itemId);
  });
  if (result.ok) revalidateSales(saleId);
  return result;
}

export async function updateSaleItemAction(
  itemId: string,
  saleId: string,
  raw: unknown,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireAuth();
    const parsed = saleItemUpdateSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(parsed.error.errors[0]?.message ?? "Dados inválidos");
    }
    await updateSaleItem(itemId, parsed.data);
  });
  if (result.ok) revalidateSales(saleId);
  return result;
}

// ---------- Pagamentos ----------

export async function addSalePaymentAction(
  saleId: string,
  raw: unknown,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireAuth();
    const parsed = salePaymentFormSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(parsed.error.errors[0]?.message ?? "Dados inválidos");
    }
    await addSalePayment(saleId, parsed.data);
  });
  if (result.ok) revalidateSales(saleId);
  return result;
}

export async function removeSalePaymentAction(
  paymentId: string,
  saleId: string,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireAuth();
    await removeSalePayment(paymentId);
  });
  if (result.ok) revalidateSales(saleId);
  return result;
}

// ---------- Concluir / Cancelar ----------

/**
 * F1.2 (DATA-032): conclusão MANUAL. A policy (cancelada/vinculada/quitação) mora em `completeSaleManually`
 * (boundary server-side, DB-current); `concludeSale` é o wrapper de baixo nível, sem policy. `raw.discount` = desconto explícito do PDV (decisão do operador);
 * /vendas/[id] não envia desconto → quitação estrita.
 */
export async function concludeSaleAction(
  saleId: string,
  raw?: unknown,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    const user = await requireAuth();
    const parsed = concludeSaleInputSchema.safeParse(raw ?? {});
    if (!parsed.success) {
      throw new BusinessError(parsed.error.errors[0]?.message ?? "Dados inválidos");
    }
    await completeSaleManually(saleId, user.id, { explicitDiscount: parsed.data.discount ?? null });
  });
  if (result.ok) revalidateAfterStockChange(saleId);
  return result;
}

export async function reopenSaleAction(saleId: string): Promise<ActionResult> {
  const result = await runAction(async () => {
    await requireRole("ADMIN"); // UX-RBAC-01: reabrir venda concluída = correção → ADMIN
    await reopenSale(saleId);
  });
  if (result.ok) revalidateAfterStockChange(saleId);
  return result;
}

export async function cancelSaleAction(
  saleId: string,
  reason: string | null,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    const user = await requireRole("ADMIN"); // UX-RBAC-01: cancelar venda (reversão) → ADMIN
    await cancelSale(saleId, user.id, reason && reason.trim().length > 0 ? reason.trim() : null);
  });
  if (result.ok) revalidateAfterStockChange(saleId);
  return result;
}

// ---------- Tracking / progress ----------

export async function setSaleProgressAction(
  saleId: string,
  raw: unknown,
): Promise<ActionResult> {
  const result = await runAction(async () => {
    const user = await requireAuth();
    const parsed = saleProgressUpdateSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BusinessError(parsed.error.errors[0]?.message ?? "Dados inválidos");
    }
      // COZINHA so avanca PRODUCAO tambem por aqui. Sem esta guarda o tablet da
      // cozinha poderia marcar ENTREGUE — que CONCLUI a venda e carimba quem fechou.
      if (user.role === "COZINHA" && !PROGRESSOS_DA_COZINHA.includes(parsed.data.progress as never)) {
        throw new ForbiddenError();
      }
    // F1.1: ator DB-current propagado — ENTREGUE em venda pura conclui com closedById = user.
    await setSaleProgress(saleId, parsed.data, { byUserId: user.id });
  });
  if (result.ok) revalidateSales(saleId);
  return result;
}
