// PAY-12/DATA-030 (schema61, docs 179–182) — domínio PURO da conciliação financeira. ZERO Prisma.
// Slice v1 (case-only): sem PaymentAdjustment/refund. Regras de detecção e contratos type↔anchor.
import { Prisma } from "@prisma/client";
import type {
  PaymentReconciliationType,
  PaymentReconciliationAnchorKind,
  PaymentReconciliationAction,
} from "@prisma/client";

type DecimalLike = Prisma.Decimal | number | string;
const toDecimal = (v: DecimalLike): Prisma.Decimal => new Prisma.Decimal(v);

/** Overpayment (doc 182 §13): Σ recibos reconhecidos − settlementTarget ≥ R$0,01 (Decimal exato; comparar `amount`). */
export const OVERPAYMENT_MIN_DELTA = "0.01";
export function isOverpayment(aggregateReceipts: DecimalLike, settlementTarget: DecimalLike): boolean {
  return toDecimal(aggregateReceipts).minus(toDecimal(settlementTarget)).gte(OVERPAYMENT_MIN_DELTA);
}

/** Contrato type ↔ anchorKind (doc 182 §7) — espelha o CHECK do banco; defesa em profundidade no app. */
const TYPE_ANCHOR_CONTRACT: Record<PaymentReconciliationType, ReadonlyArray<PaymentReconciliationAnchorKind>> = {
  CANCELLED_SALE_WITH_RECEIPT: ["CANCELLATION_SNAPSHOT", "ONLINE_PAYMENT"],
  PROVIDER_AMOUNT_MISMATCH: ["ONLINE_PAYMENT"],
  MANUAL_RECEIPT_UNVERIFIED: ["SALE_PAYMENT"],
  OVERPAYMENT: ["SALE_PAYMENT", "ONLINE_PAYMENT"],
};

export function isValidTypeAnchor(
  type: PaymentReconciliationType,
  anchorKind: PaymentReconciliationAnchorKind,
): boolean {
  return TYPE_ANCHOR_CONTRACT[type]?.includes(anchorKind) ?? false;
}

/** requiredAction default por tipo (doc 182 §13) — nunca REFUND no v1 (refund exige PaymentAdjustment). */
export function defaultRequiredAction(type: PaymentReconciliationType): PaymentReconciliationAction {
  switch (type) {
    case "MANUAL_RECEIPT_UNVERIFIED":
      return "VERIFY_EVIDENCE";
    case "CANCELLED_SALE_WITH_RECEIPT":
    case "OVERPAYMENT":
      return "DECIDE_DISPOSITION";
    case "PROVIDER_AMOUNT_MISMATCH":
      return "REVIEW";
    default:
      return "REVIEW";
  }
}

/** Métodos considerados "PIX manual" (recibo local sem identidade externa estrutural) para MANUAL_RECEIPT_UNVERIFIED. */
export function isManualUnverifiableMethod(method: string): boolean {
  // PIX manual não passa pelo Asaas → sem e2eId/txid representado no SalePayment (doc 179 §8).
  return method === "PIX";
}
