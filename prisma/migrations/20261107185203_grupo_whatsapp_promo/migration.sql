-- AlterTable
ALTER TABLE "Settings" ADD COLUMN     "promoWhatsappGroupUrl" TEXT;

-- CreateTable
CREATE TABLE "GroupLinkClick" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "origem" TEXT,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,

    CONSTRAINT "GroupLinkClick_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GroupLinkClick_createdAt_idx" ON "GroupLinkClick"("createdAt");

-- CreateIndex
CREATE INDEX "GroupLinkClick_createdAt_origem_idx" ON "GroupLinkClick"("createdAt", "origem");
