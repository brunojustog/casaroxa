"use client";

// PAY-12/DATA-030 (schema61) — botão "Marcar em análise". NÃO move dinheiro (v1 sem refund/adjustment).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { markCaseUnderReviewAction } from "@/server/actions/payment-reconciliation";

export function ReviewCaseButton({ caseId }: { caseId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const res = await markCaseUnderReviewAction(caseId);
            if (!res.ok) setError(res.error);
            router.refresh();
          })
        }
        className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
      >
        Marcar em análise
      </button>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </div>
  );
}
