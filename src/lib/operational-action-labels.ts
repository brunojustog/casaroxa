import type { OperationalAction } from "@/schemas/operational-order.schema";

/**
 * Apresentação das ações operacionais (B3 / doc 101). Client-safe (sem server/Prisma).
 * Rótulos humanos — o usuário nunca vê a ação técnica nem escolhe primitive.
 */
export const ACTION_LABEL: Record<OperationalAction, string> = {
  CONFIRM: "Confirmar",
  START_PRODUCTION: "Iniciar produção",
  MARK_READY: "Marcar pronto",
  START_DELIVERY: "Saiu para entrega",
  COMPLETE: "Entregar",
};

export const ACTION_TOAST_SUCCESS: Record<OperationalAction, string> = {
  CONFIRM: "Pedido confirmado.",
  START_PRODUCTION: "Pedido em produção.",
  MARK_READY: "Pedido marcado como pronto.",
  START_DELIVERY: "Pedido saiu para entrega.",
  COMPLETE: "Pedido entregue.",
};

/**
 * COMPLETE é terminal (conclui a venda: estoque + fidelidade, via concludeSaleCore) →
 * exige ConfirmDialog (ponto 17). As demais são ações imediatas.
 */
export const ACTION_CONFIRM: Partial<Record<OperationalAction, { title: string; description: string; confirmLabel: string }>> = {
  COMPLETE: { title: "Confirmar entrega?", description: "Este pedido será marcado como entregue.", confirmLabel: "Entregar" },
};
