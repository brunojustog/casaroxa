-- DATA/CUSTOMER-DELETE-01 (doc 94): protege histórico do Customer no nível do BANCO.
-- Troca ON DELETE Cascade/SetNull -> RESTRICT nas relações de histórico, para que o
-- hard delete de um Customer com histórico seja RECUSADO pelo FK (não depende de
-- preflight em JS; race-safe). Efêmeros (CustomerSession/CampaignDelivery Cascade;
-- PushSubscription/WaConversation/AbandonedCart SetNull) permanecem. OnlinePayment já
-- era RESTRICT por default (required). Sem backfill, sem delete de dados, sem alterar conteúdo.

-- DropForeignKey
ALTER TABLE "RaffleReferral" DROP CONSTRAINT "RaffleReferral_referrerCustomerId_fkey";

-- DropForeignKey
ALTER TABLE "RaffleReferral" DROP CONSTRAINT "RaffleReferral_referredCustomerId_fkey";

-- DropForeignKey
ALTER TABLE "RaffleEntry" DROP CONSTRAINT "RaffleEntry_customerId_fkey";

-- DropForeignKey
ALTER TABLE "LoyaltyTransaction" DROP CONSTRAINT "LoyaltyTransaction_customerId_fkey";

-- DropForeignKey
ALTER TABLE "Sale" DROP CONSTRAINT "Sale_customerId_fkey";

-- DropForeignKey
ALTER TABLE "OrderRequest" DROP CONSTRAINT "OrderRequest_customerId_fkey";

-- DropForeignKey
ALTER TABLE "CustomerReview" DROP CONSTRAINT "CustomerReview_customerId_fkey";

-- AddForeignKey
ALTER TABLE "RaffleReferral" ADD CONSTRAINT "RaffleReferral_referrerCustomerId_fkey" FOREIGN KEY ("referrerCustomerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaffleReferral" ADD CONSTRAINT "RaffleReferral_referredCustomerId_fkey" FOREIGN KEY ("referredCustomerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaffleEntry" ADD CONSTRAINT "RaffleEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyTransaction" ADD CONSTRAINT "LoyaltyTransaction_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderRequest" ADD CONSTRAINT "OrderRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerReview" ADD CONSTRAINT "CustomerReview_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

