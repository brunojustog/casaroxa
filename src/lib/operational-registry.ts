import type { StatusRegistry } from "@/components/ui/status-badge";
import type {
  OperationalOrderStatus,
  OperationalPaymentStatus,
  OperationalOrderOrigin,
  OperationalConsistency,
} from "@/domain/operational-order";

/**
 * Registries de APRESENTAÇÃO do vocabulário OPERACIONAL (B2 / doc 97). Fonte única de
 * label+tom para os enums DERIVADOS do OperationalOrder (B1) — distintos dos enums crus
 * do Prisma em `status-registry.ts`. Consumidos por `<StatusBadge registry={...} value={...}/>`.
 * O usuário nunca vê "Sale/OrderRequest/SalesEvent": só rótulos humanos.
 * Presentation-only: sem Prisma, sem service, sem React.
 */

// Status operacional (o "onde está o pedido"). Nomes humanos, nunca técnicos.
export const OPERATIONAL_STATUS: StatusRegistry<OperationalOrderStatus> = {
  RECEBIDO: { label: "Recebido", tone: "neutral" },
  CONFIRMADO: { label: "Confirmado", tone: "info" },
  EM_PRODUCAO: { label: "Em produção", tone: "warning" },
  PRONTO: { label: "Pronto", tone: "success" },
  EM_ENTREGA: { label: "Saiu para entrega", tone: "info" },
  ENTREGUE: { label: "Entregue", tone: "success" },
  CANCELADO: { label: "Cancelado", tone: "danger" },
};

// Status do pagamento (leitura). NA_RETIRADA é esperado (pré-venda/pickup), não é alerta.
export const OPERATIONAL_PAYMENT: StatusRegistry<OperationalPaymentStatus> = {
  PENDENTE: { label: "A pagar", tone: "warning" },
  PARCIAL: { label: "Parcial", tone: "warning" },
  PAGO: { label: "Pago", tone: "success" },
  NA_RETIRADA: { label: "Paga na retirada", tone: "info" },
  CANCELADO: { label: "Cancelado", tone: "neutral" },
  REFUND: { label: "Estornado", tone: "danger" },
};

// Origem — informação SECUNDÁRIA (de onde veio o pedido). Tom neutro; nunca compete com o status.
export const OPERATIONAL_ORIGIN: StatusRegistry<OperationalOrderOrigin> = {
  PDV: { label: "Balcão (PDV)", tone: "neutral" },
  BALCAO: { label: "Balcão", tone: "neutral" },
  SITE: { label: "Site", tone: "neutral" },
  ENCOMENDA: { label: "Encomenda", tone: "neutral" },
  PRE_VENDA: { label: "Pré-venda", tone: "neutral" },
  OUTRO: { label: "Outro", tone: "neutral" },
};

// Consistência — uso interno/diagnóstico ADMIN (ponto 10). OPERADOR não vê o termo técnico.
export const OPERATIONAL_CONSISTENCY: StatusRegistry<OperationalConsistency> = {
  OK: { label: "OK", tone: "success" },
  DIVERGENT: { label: "Divergência", tone: "warning" },
  LEGACY: { label: "Registro legado", tone: "neutral" },
};

/** Rótulo curto e humano da origem (para linha secundária dos cards/linhas). */
export function originLabel(origin: OperationalOrderOrigin): string {
  return OPERATIONAL_ORIGIN[origin]?.label ?? "Pedido";
}
