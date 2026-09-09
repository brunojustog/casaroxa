-- schema58 — PAY-13a (doc 155): claim durável de iniciação de cobrança online.
-- Aditiva-first; backfill determinístico; constraints depois do backfill. Mantém saleId/orderRequestId UNIQUE (1:1).

-- 1) enum local de iniciação (separado do status do provedor)
CREATE TYPE "OnlinePaymentInitiationState" AS ENUM ('CLAIMED', 'ACTIVE', 'FAILED_BEFORE_CREATE', 'RECONCILE_REQUIRED');

-- 2) asaasPaymentId passa a aceitar NULL (claim antes do HTTP). A unicidade entre não nulos é a semântica nativa do
--    índice único do Postgres (NULLs não colidem) — o índice "OnlinePayment_asaasPaymentId_key" existente é mantido.
ALTER TABLE "OnlinePayment" ALTER COLUMN "asaasPaymentId" DROP NOT NULL;

-- 3) colunas de iniciação (aditivas)
ALTER TABLE "OnlinePayment"
  ADD COLUMN "initiationState" "OnlinePaymentInitiationState",
  ADD COLUMN "claimedAt" TIMESTAMP(3),
  ADD COLUMN "providerBoundAt" TIMESTAMP(3),
  ADD COLUMN "externalReference" TEXT,
  ADD COLUMN "initiationError" TEXT;

-- 4) backfill determinístico das linhas existentes (todas possuem cobrança real no provedor):
--    initiationState = ACTIVE; claimedAt = providerBoundAt = createdAt (identidade gravada na criação);
--    externalReference = o valor histórico enviado ao provedor (sale.id | raffle:<id> | orderRequest:<id>).
UPDATE "OnlinePayment"
   SET "initiationState" = 'ACTIVE',
       "claimedAt" = "createdAt",
       "providerBoundAt" = "createdAt",
       "externalReference" = COALESCE("saleId", CASE WHEN "raffleId" IS NOT NULL THEN 'raffle:' || "raffleId" END,
                                      CASE WHEN "orderRequestId" IS NOT NULL THEN 'orderRequest:' || "orderRequestId" END)
 WHERE "asaasPaymentId" IS NOT NULL;

-- 5) NOT NULL + defaults após o backfill
ALTER TABLE "OnlinePayment"
  ALTER COLUMN "initiationState" SET NOT NULL,
  ALTER COLUMN "initiationState" SET DEFAULT 'ACTIVE',
  ALTER COLUMN "claimedAt" SET NOT NULL,
  ALTER COLUMN "claimedAt" SET DEFAULT CURRENT_TIMESTAMP;

-- 6) invariante: uma tentativa ACTIVE sempre tem identidade do provedor (qualquer create sem id exige CLAIMED explícito)
ALTER TABLE "OnlinePayment"
  ADD CONSTRAINT "OnlinePayment_active_has_provider_id"
  CHECK ("initiationState" <> 'ACTIVE' OR "asaasPaymentId" IS NOT NULL);

-- 7) índice para reconciliação (claims/ambíguas por idade)
CREATE INDEX "OnlinePayment_initiationState_claimedAt_idx" ON "OnlinePayment"("initiationState", "claimedAt");
