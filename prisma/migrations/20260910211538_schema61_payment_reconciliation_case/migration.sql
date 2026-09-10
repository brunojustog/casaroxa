-- CreateEnum
CREATE TYPE "PaymentReconciliationType" AS ENUM ('CANCELLED_SALE_WITH_RECEIPT', 'PROVIDER_AMOUNT_MISMATCH', 'MANUAL_RECEIPT_UNVERIFIED', 'OVERPAYMENT');

-- CreateEnum
CREATE TYPE "PaymentReconciliationStatus" AS ENUM ('OPEN', 'UNDER_REVIEW');

-- CreateEnum
CREATE TYPE "PaymentReconciliationAction" AS ENUM ('REVIEW', 'VERIFY_EVIDENCE', 'DECIDE_DISPOSITION');

-- CreateEnum
CREATE TYPE "PaymentReconciliationAnchorKind" AS ENUM ('CANCELLATION_SNAPSHOT', 'ONLINE_PAYMENT', 'SALE_PAYMENT');

-- CreateEnum
CREATE TYPE "PaymentReconciliationTrigger" AS ENUM ('CANCELLATION_WITH_EXISTING_RECEIPT', 'PROVIDER_RECEIPT_AFTER_CANCELLATION', 'PROVIDER_AMOUNT_MISMATCH', 'MANUAL_RECEIPT_REGISTERED', 'OVERPAYMENT_DETECTED', 'BACKFILL');

-- CreateEnum
CREATE TYPE "PaymentReconciliationOrigin" AS ENUM ('LIVE', 'BACKFILL');

-- CreateTable
CREATE TABLE "PaymentReconciliationCase" (
    "id" TEXT NOT NULL,
    "type" "PaymentReconciliationType" NOT NULL,
    "status" "PaymentReconciliationStatus" NOT NULL DEFAULT 'OPEN',
    "requiredAction" "PaymentReconciliationAction" NOT NULL DEFAULT 'REVIEW',
    "subjectSaleId" TEXT NOT NULL,
    "anchorKind" "PaymentReconciliationAnchorKind" NOT NULL,
    "anchorOnlinePaymentId" TEXT,
    "anchorSalePaymentId" TEXT,
    "expectedAmountAtDetection" DECIMAL(14,2),
    "observedAmountAtDetection" DECIMAL(14,2),
    "firstDetectionTrigger" "PaymentReconciliationTrigger" NOT NULL,
    "origin" "PaymentReconciliationOrigin" NOT NULL DEFAULT 'LIVE',
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentReconciliationCase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PaymentReconciliationCase_subjectSaleId_idx" ON "PaymentReconciliationCase"("subjectSaleId");

-- CreateIndex
CREATE INDEX "PaymentReconciliationCase_status_detectedAt_idx" ON "PaymentReconciliationCase"("status", "detectedAt");

-- CreateIndex
CREATE INDEX "PaymentReconciliationCase_type_status_idx" ON "PaymentReconciliationCase"("type", "status");

-- CreateIndex
CREATE INDEX "PaymentReconciliationCase_anchorOnlinePaymentId_idx" ON "PaymentReconciliationCase"("anchorOnlinePaymentId");

-- CreateIndex
CREATE INDEX "PaymentReconciliationCase_anchorSalePaymentId_idx" ON "PaymentReconciliationCase"("anchorSalePaymentId");

-- AddForeignKey
ALTER TABLE "PaymentReconciliationCase" ADD CONSTRAINT "PaymentReconciliationCase_subjectSaleId_fkey" FOREIGN KEY ("subjectSaleId") REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentReconciliationCase" ADD CONSTRAINT "PaymentReconciliationCase_anchorOnlinePaymentId_fkey" FOREIGN KEY ("anchorOnlinePaymentId") REFERENCES "OnlinePayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentReconciliationCase" ADD CONSTRAINT "PaymentReconciliationCase_anchorSalePaymentId_fkey" FOREIGN KEY ("anchorSalePaymentId") REFERENCES "SalePayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentReconciliationCase" ADD CONSTRAINT "PaymentReconciliationCase_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- PAY-12/DATA-030 (schema61, doc 182 §8) — anchorKind ↔ colunas de âncora: exatamente uma âncora concreta por kind.
ALTER TABLE "PaymentReconciliationCase" ADD CONSTRAINT "prc_anchor_kind_shape" CHECK (
  ("anchorKind" = 'CANCELLATION_SNAPSHOT' AND "anchorOnlinePaymentId" IS NULL AND "anchorSalePaymentId" IS NULL)
  OR ("anchorKind" = 'ONLINE_PAYMENT'      AND "anchorOnlinePaymentId" IS NOT NULL AND "anchorSalePaymentId" IS NULL)
  OR ("anchorKind" = 'SALE_PAYMENT'        AND "anchorSalePaymentId" IS NOT NULL AND "anchorOnlinePaymentId" IS NULL)
);

-- PAY-12/DATA-030 (doc 182 §7) — type ↔ anchorKind: pares permitidos (v1).
ALTER TABLE "PaymentReconciliationCase" ADD CONSTRAINT "prc_type_anchor_contract" CHECK (
  ("type" = 'CANCELLED_SALE_WITH_RECEIPT' AND "anchorKind" IN ('CANCELLATION_SNAPSHOT','ONLINE_PAYMENT'))
  OR ("type" = 'PROVIDER_AMOUNT_MISMATCH' AND "anchorKind" = 'ONLINE_PAYMENT')
  OR ("type" = 'MANUAL_RECEIPT_UNVERIFIED' AND "anchorKind" = 'SALE_PAYMENT')
  OR ("type" = 'OVERPAYMENT'               AND "anchorKind" IN ('SALE_PAYMENT','ONLINE_PAYMENT'))
);

-- PAY-12/DATA-030 (doc 182 §9/§24) — idempotência de OCORRÊNCIA: índice único FULL (todos os status) na âncora.
-- Garante "mesmo fato observado ×N → 1 case" mesmo após futura resolução; "novo dinheiro" (nova âncora) → novo case.
-- Prisma não modela índice parcial → SQL cru (drift documentado, mesmo padrão do schema58/59).
CREATE UNIQUE INDEX "prc_occ_cancellation_snapshot" ON "PaymentReconciliationCase"("subjectSaleId", "type")
  WHERE "anchorKind" = 'CANCELLATION_SNAPSHOT';
CREATE UNIQUE INDEX "prc_occ_online_payment" ON "PaymentReconciliationCase"("anchorOnlinePaymentId", "type")
  WHERE "anchorOnlinePaymentId" IS NOT NULL;
CREATE UNIQUE INDEX "prc_occ_sale_payment" ON "PaymentReconciliationCase"("anchorSalePaymentId", "type")
  WHERE "anchorSalePaymentId" IS NOT NULL;
