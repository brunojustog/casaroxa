-- AI-03 — idempotência/dedup do webhook WhatsApp + estado de processamento.

CREATE TYPE "WaEventStatus" AS ENUM ('PROCESSING', 'PROCESSED', 'RATE_LIMITED', 'FAILED', 'NEEDS_REVIEW', 'QUARANTINED');

CREATE TABLE "WaWebhookEvent" (
    "id" TEXT NOT NULL,
    "instance" TEXT NOT NULL,
    "providerMessageId" TEXT,
    "eventType" TEXT,
    "status" "WaEventStatus" NOT NULL DEFAULT 'PROCESSING',
    "phone" TEXT,
    "failureMessage" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    CONSTRAINT "WaWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- Chave de idempotência (claim INSERT-first). NULLs (quarentena) não colidem.
CREATE UNIQUE INDEX "WaWebhookEvent_instance_providerMessageId_key" ON "WaWebhookEvent"("instance", "providerMessageId");
CREATE INDEX "WaWebhookEvent_status_receivedAt_idx" ON "WaWebhookEvent"("status", "receivedAt");
