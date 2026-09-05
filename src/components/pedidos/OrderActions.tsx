"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LoadingButton } from "@/components/ui/loading-button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import { advanceOperationalOrderAction } from "@/server/actions/operational-orders";
import type { OperationalAction } from "@/schemas/operational-order.schema";
import type { OperationalCapabilities } from "@/domain/operational-capabilities";
import { ACTION_LABEL, ACTION_TOAST_SUCCESS, ACTION_CONFIRM } from "@/lib/operational-action-labels";

/**
 * Barra de ações operacionais do Pedido (B3 / doc 101). ÚNICO ponto de mutação da UI —
 * consome as `capabilities` derivadas server-side (nada de máquina de estado em React) e chama
 * SEMPRE o orchestrator (`advanceOperationalOrderAction`), nunca setSaleProgress/setOrderRequestStatus.
 * `variant="card"` mostra só a ação primária; `variant="detail"` mostra todas as disponíveis.
 *
 * - Double-click protegido por LoadingButton (disabled durante submit) — mas a proteção REAL de
 *   idempotência é o orchestrator/claim atômico (ponto 16).
 * - Stale/concorrência: se o estado real mudou, a action retorna erro → mensagem humana + refresh
 *   (revalida o card), nunca 500 (ponto 15).
 * - COMPLETE (terminal: conclui venda/estoque/fidelidade) pede ConfirmDialog (ponto 17).
 */
export function OrderActions({
  canonicalId,
  capabilities,
  variant,
}: {
  canonicalId: string;
  capabilities: OperationalCapabilities;
  variant: "card" | "detail";
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = React.useTransition();
  const [confirm, setConfirm] = React.useState<OperationalAction | null>(null);

  const actions: OperationalAction[] =
    variant === "card"
      ? capabilities.primary
        ? [capabilities.primary]
        : []
      : capabilities.actions;

  if (capabilities.terminal) return null;
  if (actions.length === 0) {
    if (capabilities.blockedByDivergence && variant === "detail") {
      return (
        <p className="text-sm text-amber-700">
          Há uma inconsistência entre os registros — resolva no atendimento antes de avançar.
        </p>
      );
    }
    return null;
  }

  function run(action: OperationalAction, after?: () => void) {
    startTransition(async () => {
      const res = await advanceOperationalOrderAction({ canonicalId, action });
      after?.();
      if (!res.ok) {
        // stale/conflito/transição inválida → mensagem humana + revalida (recarrega estado real)
        toast.error(res.error);
        router.refresh();
        return;
      }
      toast.success(ACTION_TOAST_SUCCESS[action]);
      router.refresh();
    });
  }

  function onClick(action: OperationalAction) {
    if (ACTION_CONFIRM[action]) setConfirm(action);
    else run(action);
  }

  return (
    <div className="flex flex-wrap gap-2">
      {actions.map((a, i) => (
        <LoadingButton
          key={a}
          loading={pending}
          variant={i === 0 ? "primary" : "outline"}
          size={variant === "card" ? "lg" : "md"}
          onClick={() => onClick(a)}
          className={variant === "card" && i === 0 ? "flex-1 sm:flex-none" : undefined}
        >
          {ACTION_LABEL[a]}
        </LoadingButton>
      ))}

      {confirm && ACTION_CONFIRM[confirm] && (
        <ConfirmDialog
          open
          loading={pending}
          title={ACTION_CONFIRM[confirm]!.title}
          description={ACTION_CONFIRM[confirm]!.description}
          confirmLabel={ACTION_CONFIRM[confirm]!.confirmLabel}
          onConfirm={() => run(confirm, () => setConfirm(null))}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
