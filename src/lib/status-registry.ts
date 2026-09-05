import type { StatusRegistry } from "@/components/ui/status-badge";

/**
 * Registries de apresentação de status (A0 / doc 89). Fonte ÚNICA de label+tom por
 * domínio, consumida pelo `<StatusBadge registry={...} value={...} />`. Substitui os
 * ~30 mapas `STATUS_TONE` locais espalhados (migração em massa fica p/ Fase G).
 * Presentation-only: chaves são os valores dos enums do Prisma como string; este
 * módulo NÃO importa @prisma/client nem services (mantém os primitives de UI puros).
 */

// Sale.status — ABERTA · CONCLUIDA · CANCELADA
export const SALE_STATUS: StatusRegistry = {
  ABERTA: { label: "Aberta", tone: "info" },
  CONCLUIDA: { label: "Concluída", tone: "success" },
  CANCELADA: { label: "Cancelada", tone: "danger" },
};

// Sale.progress — NOVO → CONFIRMADO → PREPARANDO → PRONTO → SAIU_ENTREGA → ENTREGUE
export const SALE_PROGRESS: StatusRegistry = {
  NOVO: { label: "Novo", tone: "neutral" },
  CONFIRMADO: { label: "Confirmado", tone: "info" },
  PREPARANDO: { label: "Preparando", tone: "warning" },
  PRONTO: { label: "Pronto", tone: "success" },
  SAIU_ENTREGA: { label: "Saiu p/ entrega", tone: "info" },
  ENTREGUE: { label: "Entregue", tone: "success" },
};

// OrderRequest.status — PENDENTE · APROVADA · RECUSADA · EM_PRODUCAO · PRONTA · ENTREGUE · CANCELADA
export const ORDER_REQUEST_STATUS: StatusRegistry = {
  PENDENTE: { label: "Pendente", tone: "warning" },
  APROVADA: { label: "Aprovada", tone: "info" },
  RECUSADA: { label: "Recusada", tone: "danger" },
  EM_PRODUCAO: { label: "Em produção", tone: "warning" },
  PRONTA: { label: "Pronta", tone: "success" },
  ENTREGUE: { label: "Entregue", tone: "success" },
  CANCELADA: { label: "Cancelada", tone: "danger" },
};

// Estoque — situação derivada do saldo vs mínimo/validade (visão de /estoque)
export const STOCK_STATUS: StatusRegistry = {
  OK: { label: "OK", tone: "success" },
  BELOW_MIN: { label: "Abaixo do mínimo", tone: "warning" },
  EMPTY: { label: "Zerado", tone: "danger" },
  EXPIRING: { label: "Vencendo", tone: "warning" },
};
