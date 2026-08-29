-- OPS/EXT-02 — Outbox durável de notificações outbound (READY/REJECTED/LOYALTY_REDEEM).
-- Aditiva: cria enums + tabela + unique de negócio + índices do worker. Não altera dados.

-- CreateEnum
CREATE TYPE "OutboundChannel" AS ENUM ('WHATSAPP');

-- CreateEnum
CREATE TYPE "OutboundStatus" AS ENUM ('PENDING', 'CLAIMED', 'SENDING', 'SENT', 'FAILED', 'NEEDS_REVIEW', 'SKIPPED');

-- CreateTable
CREATE TABLE "OutboundNotification" (
    "id" TEXT NOT NULL,
    "channel" "OutboundChannel" NOT NULL DEFAULT 'WHATSAPP',
    "purpose" TEXT NOT NULL,
    "aggregateType" TEXT NOT NULL,
    "aggregateId" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" "OutboundStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedAt" TIMESTAMP(3),
    "sendStartedAt" TIMESTAMP(3),
    "providerMessageId" TEXT,
    "lastErrorClass" TEXT,
    "lastErrorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutboundNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex (identidade de negócio — dedup/idempotência)
CREATE UNIQUE INDEX "OutboundNotification_channel_purpose_aggregateType_aggregateId_key" ON "OutboundNotification"("channel", "purpose", "aggregateType", "aggregateId");

-- CreateIndex (worker)
CREATE INDEX "OutboundNotification_status_nextAttemptAt_idx" ON "OutboundNotification"("status", "nextAttemptAt");
CREATE INDEX "OutboundNotification_status_sendStartedAt_idx" ON "OutboundNotification"("status", "sendStartedAt");
CREATE INDEX "OutboundNotification_status_claimedAt_idx" ON "OutboundNotification"("status", "claimedAt");
