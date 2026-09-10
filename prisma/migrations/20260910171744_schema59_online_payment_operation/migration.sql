-- CreateEnum
CREATE TYPE "OnlinePaymentOperationType" AS ENUM ('UPDATE_VALUE');

-- CreateEnum
CREATE TYPE "OnlinePaymentOperationState" AS ENUM ('CLAIMED', 'PROVIDER_CALL_AUTHORIZED', 'FINALIZATION_PENDING', 'RECONCILE_REQUIRED', 'COMPLETED', 'FAILED_DEFINITE');

-- CreateTable
CREATE TABLE "OnlinePaymentOperation" (
    "id" TEXT NOT NULL,
    "onlinePaymentId" TEXT NOT NULL,
    "type" "OnlinePaymentOperationType" NOT NULL DEFAULT 'UPDATE_VALUE',
    "state" "OnlinePaymentOperationState" NOT NULL DEFAULT 'CLAIMED',
    "targetValue" DECIMAL(14,2) NOT NULL,
    "providerValueBefore" DECIMAL(14,2),
    "providerStatusBefore" TEXT,
    "providerValueVerified" DECIMAL(14,2),
    "providerStatusVerified" TEXT,
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "providerCallAuthorizedAt" TIMESTAMP(3),
    "providerResponseAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "errorCode" TEXT,
    "errorDetail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OnlinePaymentOperation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OnlinePaymentOperation_onlinePaymentId_state_idx" ON "OnlinePaymentOperation"("onlinePaymentId", "state");

-- CreateIndex
CREATE INDEX "OnlinePaymentOperation_state_idx" ON "OnlinePaymentOperation"("state");

-- CreateIndex
CREATE INDEX "OnlinePaymentOperation_createdAt_idx" ON "OnlinePaymentOperation"("createdAt");

-- AddForeignKey
ALTER TABLE "OnlinePaymentOperation" ADD CONSTRAINT "OnlinePaymentOperation_onlinePaymentId_fkey" FOREIGN KEY ("onlinePaymentId") REFERENCES "OnlinePayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlinePaymentOperation" ADD CONSTRAINT "OnlinePaymentOperation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- PAY-13b1 (schema59, docs 171/172 §12) — HARD GATE no banco: no máximo UMA operação NÃO-TERMINAL por OnlinePayment.
-- Índice único parcial NÃO é expressável no schema.prisma (Prisma não modela `WHERE`), logo é SQL cru aqui.
-- DRIFT CONHECIDO E ACEITO: `prisma migrate diff`/`db pull` NÃO reconstroem este índice a partir do schema.prisma
-- (mesmo padrão dos parciais do schema58 e do kitchen_schedule). Estados terminais (COMPLETED/FAILED_DEFINITE) ficam
-- fora do predicado → permitem novas operações depois de uma terminar. Defesa em profundidade: o lock da OnlinePayment
-- no claim TX1 serializa; o índice é a garantia final contra corrida.
CREATE UNIQUE INDEX "OnlinePaymentOperation_one_active_per_payment"
  ON "OnlinePaymentOperation"("onlinePaymentId")
  WHERE "state" IN ('CLAIMED', 'PROVIDER_CALL_AUTHORIZED', 'FINALIZATION_PENDING', 'RECONCILE_REQUIRED');
