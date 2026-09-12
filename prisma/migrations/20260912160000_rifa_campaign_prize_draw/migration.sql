-- RIFA PAGA (feat/rifa-paga) — Fase 1: campanhas de data, prêmio↔catálogo, sorteio auditável
-- pela Loteria Federal e cartão na rifa. Totalmente ADITIVO (colunas nullable/com default,
-- tabela nova, FKs SET NULL) — não reinterpreta nenhuma rifa existente.

-- CreateEnum
CREATE TYPE "RaffleDrawMethod" AS ENUM ('MANUAL', 'LOTERIA_FEDERAL');
CREATE TYPE "RaffleCampaignStatus" AS ENUM ('DRAFT', 'OPEN', 'CLOSED', 'ARCHIVED');

-- CreateTable
CREATE TABLE "RaffleCampaign" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "imageUrl" TEXT,
    "opensAt" TIMESTAMP(3) NOT NULL,
    "closesAt" TIMESTAMP(3) NOT NULL,
    "status" "RaffleCampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RaffleCampaign_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RaffleCampaign_slug_key" ON "RaffleCampaign"("slug");
CREATE INDEX "RaffleCampaign_status_closesAt_idx" ON "RaffleCampaign"("status", "closesAt");

-- AlterTable Raffle
ALTER TABLE "Raffle"
    ADD COLUMN "campaignId" TEXT,
    ADD COLUMN "drawMethod" "RaffleDrawMethod" NOT NULL DEFAULT 'MANUAL',
    ADD COLUMN "drawDigits" INTEGER NOT NULL DEFAULT 2,
    ADD COLUMN "federalContest" TEXT,
    ADD COLUMN "federalFirstPrize" TEXT,
    ADD COLUMN "acceptsCard" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "Raffle_campaignId_idx" ON "Raffle"("campaignId");
ALTER TABLE "Raffle" ADD CONSTRAINT "Raffle_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "RaffleCampaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable RafflePrize
ALTER TABLE "RafflePrize"
    ADD COLUMN "productId" TEXT,
    ADD COLUMN "imageUrl" TEXT,
    ADD COLUMN "winningNumber" INTEGER;
CREATE INDEX "RafflePrize_productId_idx" ON "RafflePrize"("productId");
ALTER TABLE "RafflePrize" ADD CONSTRAINT "RafflePrize_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;
