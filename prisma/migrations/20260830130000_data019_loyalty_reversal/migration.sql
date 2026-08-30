-- DATA-019 — estorno prospectivo de fidelidade por cancelamento de venda (Regra D).
-- ADITIVA: novo tipo REVERSAL + coluna reversesTransactionId (@unique = no máx. 1 reversão
-- por transação original, NULLS DISTINCT) + FK self + novo WhatsAppEvent. Não altera dados,
-- não faz backfill. Materialização histórica é zero (recon DATA-019).

-- AlterEnum: novo tipo de lançamento
ALTER TYPE "LoyaltyTransactionType" ADD VALUE 'REVERSAL';

-- AlterEnum: novo evento de notificação (aviso de estorno)
ALTER TYPE "WhatsAppEvent" ADD VALUE 'LOYALTY_REVERSAL';

-- AlterTable: vínculo do estorno com a transação original
ALTER TABLE "LoyaltyTransaction" ADD COLUMN "reversesTransactionId" TEXT;

-- CreateIndex: unicidade (idempotência) — 1 REVERSAL por original; NULLs permitidos p/ EARN/REDEEM/ADJUST
CREATE UNIQUE INDEX "LoyaltyTransaction_reversesTransactionId_key" ON "LoyaltyTransaction"("reversesTransactionId");

-- AddForeignKey: self-relation (SetNull p/ não conflitar com cascade de Customer; originais nunca são apagadas)
ALTER TABLE "LoyaltyTransaction" ADD CONSTRAINT "LoyaltyTransaction_reversesTransactionId_fkey"
  FOREIGN KEY ("reversesTransactionId") REFERENCES "LoyaltyTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;
