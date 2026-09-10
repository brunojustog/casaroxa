import Decimal from "decimal.js";
import { toDecimal, type DecimalLike } from "@/lib/decimal";

/**
 * DATA-034 — valor devido CANÔNICO de uma venda (doc 145). Fonte única, pura, Decimal.
 *
 *   basePayable             = totalRevenue − couponDiscount          (o que o cliente deve pela venda)
 *   effectiveSettlementTarget = basePayable − explicitDiscount        (o que o operador aceita receber para quitar,
 *                                                                      decisão do PDV na conclusão; NÃO é persistida)
 *
 * `totalRevenue` continua BRUTO (Σ itens); `couponDiscount` é contado exatamente uma vez (aqui); o desconto explícito
 * é input da operação de conclusão. NUNCA derivar o devido de `totalPaid`, do `totalDiscount` derivado ou do DRE.
 * Inputs impossíveis (negativos, cupom/desconto maiores que a base) falham fechado (`PayableError`).
 */
export class PayableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayableError";
  }
}

const brl = (d: Decimal) => `R$ ${d.toFixed(2).replace(".", ",")}`;

export function computeBasePayable(i: { totalRevenue: DecimalLike; couponDiscount: DecimalLike }): Decimal {
  const revenue = toDecimal(i.totalRevenue);
  const coupon = toDecimal(i.couponDiscount ?? 0);
  if (revenue.lt(0)) throw new PayableError("Valor da venda inválido.");
  if (coupon.lt(0)) throw new PayableError("Desconto de cupom inválido.");
  const base = revenue.minus(coupon);
  if (base.lt(0)) throw new PayableError(`O cupom (${brl(coupon)}) é maior que o valor da venda (${brl(revenue)}).`);
  return base;
}

export function computeSettlementTarget(i: { basePayable: DecimalLike; explicitDiscount?: DecimalLike }): Decimal {
  const base = toDecimal(i.basePayable);
  const explicit = toDecimal(i.explicitDiscount ?? 0);
  if (base.lt(0)) throw new PayableError("Valor devido inválido.");
  if (explicit.lt(0)) throw new PayableError("Desconto inválido.");
  const target = base.minus(explicit);
  if (target.lt(0)) throw new PayableError(`O desconto (${brl(explicit)}) é maior que o valor devido (${brl(base)}).`);
  return target;
}

/** Restante a receber = basePayable − Σ pagos (pode ser ≤ 0 em vendas históricas sobrepagadas — só leitura). */
export function computeRemaining(i: { basePayable: DecimalLike; currentPaid: DecimalLike }): Decimal {
  return toDecimal(i.basePayable).minus(toDecimal(i.currentPaid ?? 0));
}

/** Troco (S2): dinheiro entregue − valor aplicado à venda; só faz sentido em DINHEIRO. */
export function computeChange(i: { amount: DecimalLike; receivedAmount: DecimalLike }): Decimal {
  const amount = toDecimal(i.amount);
  const received = toDecimal(i.receivedAmount);
  if (received.lt(amount)) throw new PayableError(`Valor recebido (${brl(received)}) menor que o valor do pagamento (${brl(amount)}).`);
  return received.minus(amount);
}

export const formatPayableBRL = brl;

// ---------------------------------------------------------------------------
// PAY-13 (doc 148/149) — contrato de AUTO-QUITAÇÃO SEGURA de cobrança online.
// Três valores, nunca misturados:
//   currentPayable      = computeBasePayable(Sale ATUAL)            (o que a venda vale agora)
//   localChargeAmount   = OnlinePayment.value                        (o que foi prometido ao provedor)
//   providerEventAmount = payment.value do evento validado (opcional) (o que o provedor diz ter recebido)
// O webhook só pode concluir a Sale automaticamente se localChargeAmount == currentPayable e, quando o evento
// traz valor, providerEventAmount == localChargeAmount. Comparação Decimal exata — sem Number, sem tolerância.
// Precedência: PROVIDER_AMOUNT_MISMATCH > STALE_HIGH/LOW (se o provedor discorda do local, nada é confiável).
// ---------------------------------------------------------------------------
export type OnlineChargeMismatchType = "STALE_HIGH" | "STALE_LOW" | "PROVIDER_AMOUNT_MISMATCH";

export interface OnlineChargeMismatch {
  type: OnlineChargeMismatchType;
  localChargeAmount: Decimal;
  currentPayable: Decimal;
  providerEventAmount: Decimal | null;
}

export function classifyOnlineChargeAmounts(i: {
  localChargeAmount: DecimalLike;
  currentPayable: DecimalLike;
  providerEventAmount?: DecimalLike | null;
}): OnlineChargeMismatch | null {
  const localChargeAmount = toDecimal(i.localChargeAmount);
  const currentPayable = toDecimal(i.currentPayable);
  const providerEventAmount = i.providerEventAmount == null ? null : toDecimal(i.providerEventAmount);
  const out = { localChargeAmount, currentPayable, providerEventAmount };
  if (providerEventAmount && !providerEventAmount.eq(localChargeAmount)) return { type: "PROVIDER_AMOUNT_MISMATCH", ...out };
  if (localChargeAmount.gt(currentPayable)) return { type: "STALE_HIGH", ...out };
  if (localChargeAmount.lt(currentPayable)) return { type: "STALE_LOW", ...out };
  return null;
}

// ---------------------------------------------------------------------------
// PAY-12 (doc 163) — exceção financeira DERIVADA: venda CANCELADA que ainda tem
// recebimento registrado e nenhuma devolução representada no sistema. É read-only
// (zero schema): o cancelamento é operacional + de relatório, mas o fato do
// dinheiro recebido é preservado (SalePayment.amount e/ou OnlinePayment RECEIVED/
// CONFIRMED) — logo precisa de reconciliação/devolução externa que o sistema NÃO
// registra. PENDING/OVERDUE NÃO são recebimento (pertencem a PAY-10/PAY-13b);
// REFUNDED/CANCELLED/FAILED no provedor NÃO contam como recebimento online.
// Base local = Σ SalePayment.amount (denormalizado em Sale.totalPaid).
// ---------------------------------------------------------------------------
export type CancelledReceiptReason = "LOCAL_PAYMENT" | "ONLINE_RECEIVED";

export interface CancelledReceiptException {
  flagged: boolean;
  reasons: CancelledReceiptReason[];
  localPaid: Decimal;
  onlineReceived: boolean;
}

const ONLINE_RECEIPT_STATUSES = new Set(["RECEIVED", "CONFIRMED"]);

export function classifyCancelledReceipt(i: {
  saleStatus: string;
  totalPaid: DecimalLike;
  onlinePaymentStatus?: string | null;
}): CancelledReceiptException {
  const localPaid = toDecimal(i.totalPaid ?? 0);
  const onlineReceived =
    i.onlinePaymentStatus != null && ONLINE_RECEIPT_STATUSES.has(i.onlinePaymentStatus);
  // Só é exceção numa venda CANCELADA. Numa venda viva o recebimento é esperado.
  if (i.saleStatus !== "CANCELADA") {
    return { flagged: false, reasons: [], localPaid, onlineReceived };
  }
  const reasons: CancelledReceiptReason[] = [];
  if (localPaid.gt(0)) reasons.push("LOCAL_PAYMENT");
  if (onlineReceived) reasons.push("ONLINE_RECEIVED");
  return { flagged: reasons.length > 0, reasons, localPaid, onlineReceived };
}

// ---------------------------------------------------------------------------
// PAY-13b1a (doc 168) — cobrança obsoleta AINDA PAGÁVEL: uma cobrança do provedor
// que continua exposível/pagável (PENDING ou OVERDUE) mas cujo valor não bate mais
// com o valor devido ATUAL da venda (o pedido foi editado depois de gerada). Não é
// reutilizável nem sincronizável neste slice: o QR/link antigo NÃO pode ser exposto
// (PAY-13b1a bloqueia; a sincronização in-place fica para PAY-13b1/schema59).
// RECEIVED/CONFIRMED NÃO entram aqui (recebimento → PAY-13/PAY-12/DATA-030);
// REFUNDED/CANCELLED/FAILED não são pagáveis. Decimal exato, sem tolerância.
// ---------------------------------------------------------------------------
const PAYABLE_PROVIDER_STATUSES = new Set(["PENDING", "OVERDUE"]);

export function isStalePayableCharge(i: {
  initiationState: string;
  providerStatus: string;
  value: DecimalLike;
  currentPayable: DecimalLike;
}): boolean {
  if (i.initiationState !== "ACTIVE") return false;
  if (!PAYABLE_PROVIDER_STATUSES.has(i.providerStatus)) return false;
  return !toDecimal(i.value).eq(toDecimal(i.currentPayable));
}

// PAY-13b1 (schema59, docs 171/172 §11/§19) — HARD INVARIANT de exposição: a cobrança só é exponível se
// (não stale-by-value) E (nenhuma operação externa não-terminal aberta). Não basta o value bater — uma operação
// em progresso pode ter divergido o provedor do local. Fonte única usada por initiate/status/PaymentClient/admin.
export function isChargeExposable(i: { stale: boolean; hasOpenOperation: boolean }): boolean {
  return !i.stale && !i.hasOpenOperation;
}
