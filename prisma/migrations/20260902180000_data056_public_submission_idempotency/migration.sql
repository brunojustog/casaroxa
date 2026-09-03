-- DATA/ORDERREQUEST-IDEMPOTENCY-01 + DATA/SALE-SUBMISSION-IDEMPOTENCY-01 (schema 55 -> 56)
-- Idempotência da submissão pública: chave client-gen (UUID) por tentativa de checkout.
-- Aditiva: colunas nullable + índice único. Postgres trata NULL como distinto -> múltiplos
-- NULL coexistem (histórico/admin ficam NULL, SEM backfill). O claim é o próprio índice único
-- (INSERT + P2002 -> lê o vencedor), no padrão dos findings DATA-008/009.

-- AlterTable
ALTER TABLE "OrderRequest" ADD COLUMN "submissionId" TEXT;
ALTER TABLE "Sale" ADD COLUMN "submissionId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "OrderRequest_submissionId_key" ON "OrderRequest"("submissionId");
CREATE UNIQUE INDEX "Sale_submissionId_key" ON "Sale"("submissionId");
