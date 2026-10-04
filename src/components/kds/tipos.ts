import type { OperationalAction } from "@/schemas/operational-order.schema";
import type { FonteDaEntrega } from "@/domain/entrega-prevista";

/**
 * O contrato entre `/api/admin/kds` e as telas do painel.
 *
 * Mora fora do `KdsBoard` porque o quadro e a tela de detalhe precisam do MESMO tipo, e um
 * importando do outro criaria ciclo. Nada mais entra aqui: é descrição de dado, não lógica.
 */

export type SaleProgress =
  | "NOVO"
  | "CONFIRMADO"
  | "PREPARANDO"
  | "PRONTO"
  | "SAIU_ENTREGA"
  | "ENTREGUE";

export type KdsColumn = Exclude<SaleProgress, "ENTREGUE">;

/**
 * Card do KDS (UX-KDS-02b). O servidor decide coluna e ação:
 *  - venda pura: `column` = progress, `nextProgress` = próxima etapa (setSaleProgressAction);
 *  - vinculada a encomenda: `column`/`action` derivadas do OperationalOrder (OrderRequest.status é a fonte),
 *    executadas pelo orchestrator (`advanceOperationalOrderAction`), com autoridade server-side.
 * Sem ação (`action`/`nextProgress` null) → sem botão. `review` → registro em revisão (nota, sem ação).
 */
export type Order = {
  id: string;
  number: number;
  progress: SaleProgress;
  column: KdsColumn;
  linked: boolean;
  canonicalId: string;
  action: OperationalAction | null;
  actionLabel: string | null;
  nextProgress: SaleProgress | null;
  review: string | null;
  progressUpdatedAt: string | null;
  progressEstimateMinutes: number | null;
  occurredAt: string;
  /** Hora de entrega calculada no SERVIDOR (ver `src/domain/entrega-prevista.ts`). */
  entregaEm: string;
  /** De onde veio a hora: combinada, estimada ou chutada. A tela precisa distinguir. */
  entregaFonte: FonteDaEntrega;
  customerName: string;
  notes: string | null;
  paid: boolean;
  items: Array<{ id: string; name: string; quantity: number; notes: string | null }>;
};
