"use server";

// PAY-12/DATA-030 (schema61) — actions do Financeiro/conciliação. Slice v1: NENHUMA ação move dinheiro
// (sem refund/adjustment/cash). ADMIN pode marcar em análise. requireRole ADMIN no servidor (doc 182 §34).
import { revalidatePath } from "next/cache";
import { markCaseUnderReview } from "@/server/services/payment-reconciliation.service";
import { requireRole, runAction, type ActionResult } from "@/server/auth-helpers";

export async function markCaseUnderReviewAction(caseId: string, note?: string): Promise<ActionResult<{ ok: true }>> {
  return runAction(async () => {
    const user = await requireRole("ADMIN");
    await markCaseUnderReview(caseId, user.id, note ?? null);
    revalidatePath("/financeiro/conciliacao");
    return { ok: true as const };
  });
}
