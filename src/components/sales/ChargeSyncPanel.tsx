"use client";

// PAY-13b1 (schema59, docs 171/172 §38/§39) — painel admin de sincronização in-place da cobrança online.
// Estados: cobrança desatualizada (→ Atualizar cobrança) · atualizando… · requer verificação (→ Verificar estado).
// Ações são ADMIN-only (RBAC também no servidor). OPERADOR vê o estado, sem botão mutativo.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, RefreshCw } from "lucide-react";
import {
  updateStaleChargeAction,
  verifyPaymentOperationAction,
} from "@/server/actions/payment-operations";

type OperationState =
  | "CLAIMED"
  | "PROVIDER_CALL_AUTHORIZED"
  | "FINALIZATION_PENDING"
  | "RECONCILE_REQUIRED"
  | "COMPLETED"
  | "FAILED_DEFINITE";

export function ChargeSyncPanel({
  saleId,
  operationId,
  operationState,
  staleEligible,
  isAdmin,
}: {
  saleId: string;
  operationId: string | null;
  operationState: OperationState | null;
  staleEligible: boolean;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const runUpdate = () =>
    startTransition(async () => {
      setError(null);
      const res = await updateStaleChargeAction(saleId);
      if (!res.ok) setError(res.error);
      router.refresh();
    });

  const runVerify = () =>
    startTransition(async () => {
      if (!operationId) return;
      setError(null);
      const res = await verifyPaymentOperationAction(operationId, saleId);
      if (!res.ok) setError(res.error);
      router.refresh();
    });

  // Operação em andamento (não bloqueia a leitura; só informa/oferece ação segura).
  const updating = operationState === "CLAIMED" || operationState === "PROVIDER_CALL_AUTHORIZED";
  const needsVerify = operationState === "RECONCILE_REQUIRED" || operationState === "FINALIZATION_PENDING";

  if (!updating && !needsVerify && !staleEligible) return null;

  let title = "Cobrança desatualizada";
  let body =
    "O valor da cobrança online não corresponde ao valor atual da venda. Atualize a cobrança para gerar um novo QR Code.";
  if (updating) {
    title = "Atualizando cobrança…";
    body = "Uma sincronização está em andamento. O QR Code será renovado automaticamente ao concluir.";
  } else if (needsVerify) {
    title = "Cobrança requer verificação";
    body = "Uma atualização anterior terminou com resultado a confirmar. Verifique o estado no provedor (somente consulta).";
  }

  return (
    <div
      className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm"
      data-testid="charge-sync-panel"
      data-op-state={operationState ?? (staleEligible ? "STALE" : "")}
    >
      <div className="flex items-start gap-2">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
        <div className="flex-1">
          <p className="font-semibold text-amber-900">{title}</p>
          <p className="mt-0.5 text-amber-800">{body}</p>
          {error && <p className="mt-1 font-medium text-red-700">{error}</p>}
          {isAdmin && (updating || needsVerify || staleEligible) && (
            <div className="mt-2 flex gap-2">
              {needsVerify && (
                <button
                  type="button"
                  onClick={runVerify}
                  disabled={pending}
                  className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-700 disabled:opacity-60"
                  data-testid="charge-verify-btn"
                >
                  <RefreshCw className="h-4 w-4" /> Verificar estado
                </button>
              )}
              {!updating && !needsVerify && staleEligible && (
                <button
                  type="button"
                  onClick={runUpdate}
                  disabled={pending}
                  className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-700 disabled:opacity-60"
                  data-testid="charge-update-btn"
                >
                  <RefreshCw className="h-4 w-4" /> Atualizar cobrança
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
