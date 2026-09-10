// PAY-12/DATA-030 (schema61, docs 179–182) — serviço da conciliação financeira. Slice v1 (case-only):
// detecta/persiste/expõe exceções onde "dinheiro recebido" ≠ "liquidação normal". SEM PaymentAdjustment/refund/cash.
// Idempotência de OCORRÊNCIA garantida pelo DB (índices únicos FULL parciais + createMany skipDuplicates = ON CONFLICT
// DO NOTHING, atômico dentro da TX, sem P2002 vazado — doc 182 §29). Modelo A: um case = uma ocorrência imutável.
import { Prisma } from "@prisma/client";
import type {
  PaymentReconciliationType,
  PaymentReconciliationAnchorKind,
  PaymentReconciliationTrigger,
  PaymentReconciliationOrigin,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isValidTypeAnchor, defaultRequiredAction } from "@/domain/payment-reconciliation";

type Tx = Prisma.TransactionClient;
type Client = Tx | typeof prisma;

export interface EnsureCaseInput {
  type: PaymentReconciliationType;
  subjectSaleId: string;
  anchorKind: PaymentReconciliationAnchorKind;
  anchorOnlinePaymentId?: string | null;
  anchorSalePaymentId?: string | null;
  firstDetectionTrigger: PaymentReconciliationTrigger;
  origin?: PaymentReconciliationOrigin;
  occurredAt: Date;
  expectedAmountAtDetection?: Prisma.Decimal | number | string | null;
  observedAmountAtDetection?: Prisma.Decimal | number | string | null;
}

const dec = (v: Prisma.Decimal | number | string | null | undefined) =>
  v === null || v === undefined ? null : new Prisma.Decimal(v).toFixed(2);

/**
 * Ensure idempotente de um case. DB é a fonte de idempotência (índice único FULL na âncora). Valida:
 * (a) contrato type↔anchor (doc 182 §7); (b) posse — a âncora concreta pertence à subjectSale (doc 182 §10).
 * Retorna true se criou, false se já existia (no-op).
 */
export async function ensureReconciliationCase(client: Client, input: EnsureCaseInput): Promise<boolean> {
  if (!isValidTypeAnchor(input.type, input.anchorKind)) {
    throw new Error(`[recon] par type/anchor inválido: ${input.type} / ${input.anchorKind}`);
  }
  // §10 posse: a âncora concreta tem de ser da mesma Sale.
  if (input.anchorKind === "ONLINE_PAYMENT") {
    if (!input.anchorOnlinePaymentId) throw new Error("[recon] ONLINE_PAYMENT sem anchorOnlinePaymentId");
    const op = await client.onlinePayment.findUnique({ where: { id: input.anchorOnlinePaymentId }, select: { saleId: true } });
    if (!op || op.saleId !== input.subjectSaleId) throw new Error("[recon] OnlinePayment âncora não pertence à Sale");
  } else if (input.anchorKind === "SALE_PAYMENT") {
    if (!input.anchorSalePaymentId) throw new Error("[recon] SALE_PAYMENT sem anchorSalePaymentId");
    const sp = await client.salePayment.findUnique({ where: { id: input.anchorSalePaymentId }, select: { saleId: true } });
    if (!sp || sp.saleId !== input.subjectSaleId) throw new Error("[recon] SalePayment âncora não pertence à Sale");
  }
  const res = await client.paymentReconciliationCase.createMany({
    data: [
      {
        type: input.type,
        subjectSaleId: input.subjectSaleId,
        anchorKind: input.anchorKind,
        anchorOnlinePaymentId: input.anchorKind === "ONLINE_PAYMENT" ? input.anchorOnlinePaymentId! : null,
        anchorSalePaymentId: input.anchorKind === "SALE_PAYMENT" ? input.anchorSalePaymentId! : null,
        firstDetectionTrigger: input.firstDetectionTrigger,
        requiredAction: defaultRequiredAction(input.type),
        origin: input.origin ?? "LIVE",
        occurredAt: input.occurredAt,
        expectedAmountAtDetection: dec(input.expectedAmountAtDetection),
        observedAmountAtDetection: dec(input.observedAmountAtDetection),
      },
    ],
    skipDuplicates: true, // ON CONFLICT DO NOTHING → idempotente por ocorrência (todos os índices parciais)
  });
  return res.count === 1;
}

// ---------- Ensures de alto nível por integração ----------

/** PAY-12 (§25): cancelamento com recibos locais → CANCELLED_SALE_WITH_RECEIPT / CANCELLATION_SNAPSHOT (1/Sale). */
export function ensureCancelledLocalReceiptCase(
  client: Client,
  i: { saleId: string; observedLocalReceipts: Prisma.Decimal | number | string; settlementTarget: Prisma.Decimal | number | string; occurredAt: Date; origin?: PaymentReconciliationOrigin; trigger?: PaymentReconciliationTrigger },
): Promise<boolean> {
  return ensureReconciliationCase(client, {
    type: "CANCELLED_SALE_WITH_RECEIPT",
    subjectSaleId: i.saleId,
    anchorKind: "CANCELLATION_SNAPSHOT",
    firstDetectionTrigger: i.trigger ?? "CANCELLATION_WITH_EXISTING_RECEIPT",
    origin: i.origin,
    occurredAt: i.occurredAt,
    expectedAmountAtDetection: i.settlementTarget,
    observedAmountAtDetection: i.observedLocalReceipts,
  });
}

/** PAY-10 (§26): recibo do provedor tardio numa Sale cancelada → CANCELLED_SALE_WITH_RECEIPT / ONLINE_PAYMENT. */
export function ensureCancelledProviderReceiptCase(
  client: Client,
  i: { saleId: string; onlinePaymentId: string; observed: Prisma.Decimal | number | string; expected?: Prisma.Decimal | number | string | null; occurredAt: Date; origin?: PaymentReconciliationOrigin },
): Promise<boolean> {
  return ensureReconciliationCase(client, {
    type: "CANCELLED_SALE_WITH_RECEIPT",
    subjectSaleId: i.saleId,
    anchorKind: "ONLINE_PAYMENT",
    anchorOnlinePaymentId: i.onlinePaymentId,
    firstDetectionTrigger: "PROVIDER_RECEIPT_AFTER_CANCELLATION",
    origin: i.origin,
    occurredAt: i.occurredAt,
    expectedAmountAtDetection: i.expected ?? null,
    observedAmountAtDetection: i.observed,
  });
}

/** PAY-13 (§27): recibo do provedor com valor divergente (venda ABERTA) → PROVIDER_AMOUNT_MISMATCH / ONLINE_PAYMENT. */
export function ensureProviderMismatchCase(
  client: Client,
  i: { saleId: string; onlinePaymentId: string; observed: Prisma.Decimal | number | string; expected: Prisma.Decimal | number | string; occurredAt: Date; origin?: PaymentReconciliationOrigin },
): Promise<boolean> {
  return ensureReconciliationCase(client, {
    type: "PROVIDER_AMOUNT_MISMATCH",
    subjectSaleId: i.saleId,
    anchorKind: "ONLINE_PAYMENT",
    anchorOnlinePaymentId: i.onlinePaymentId,
    firstDetectionTrigger: "PROVIDER_AMOUNT_MISMATCH",
    origin: i.origin,
    occurredAt: i.occurredAt,
    expectedAmountAtDetection: i.expected,
    observedAmountAtDetection: i.observed,
  });
}

/** DATA-030 (§28): recibo manual sem prova externa → MANUAL_RECEIPT_UNVERIFIED / SALE_PAYMENT. */
export function ensureManualUnverifiedCase(
  client: Client,
  i: { saleId: string; salePaymentId: string; observed: Prisma.Decimal | number | string; occurredAt: Date; origin?: PaymentReconciliationOrigin },
): Promise<boolean> {
  return ensureReconciliationCase(client, {
    type: "MANUAL_RECEIPT_UNVERIFIED",
    subjectSaleId: i.saleId,
    anchorKind: "SALE_PAYMENT",
    anchorSalePaymentId: i.salePaymentId,
    firstDetectionTrigger: "MANUAL_RECEIPT_REGISTERED",
    origin: i.origin,
    occurredAt: i.occurredAt,
    observedAmountAtDetection: i.observed,
  });
}

/** OVERPAYMENT (§29): recibo local que cruzou o alvo → OVERPAYMENT / SALE_PAYMENT (âncora = recibo-trigger). */
export function ensureOverpaymentCase(
  client: Client,
  i: { saleId: string; triggerSalePaymentId: string; observedAggregate: Prisma.Decimal | number | string; settlementTarget: Prisma.Decimal | number | string; occurredAt: Date; origin?: PaymentReconciliationOrigin },
): Promise<boolean> {
  return ensureReconciliationCase(client, {
    type: "OVERPAYMENT",
    subjectSaleId: i.saleId,
    anchorKind: "SALE_PAYMENT",
    anchorSalePaymentId: i.triggerSalePaymentId,
    firstDetectionTrigger: "OVERPAYMENT_DETECTED",
    origin: i.origin,
    occurredAt: i.occurredAt,
    expectedAmountAtDetection: i.settlementTarget,
    observedAmountAtDetection: i.observedAggregate,
  });
}

// ---------- Leitura para o admin (Financeiro) ----------

export async function listReconciliationCases() {
  return prisma.paymentReconciliationCase.findMany({
    orderBy: [{ status: "asc" }, { detectedAt: "desc" }],
    include: { sale: { select: { id: true, number: true, status: true } } },
    take: 500,
  });
}

/** Marca um case como UNDER_REVIEW (ADMIN). NÃO é resolução financeira (v1 não tem terminal de dinheiro). */
export async function markCaseUnderReview(caseId: string, userId: string, note?: string | null): Promise<void> {
  await prisma.paymentReconciliationCase.updateMany({
    where: { id: caseId, status: "OPEN" },
    data: { status: "UNDER_REVIEW", reviewedById: userId, reviewedAt: new Date(), reviewNote: note ?? null },
  });
}
