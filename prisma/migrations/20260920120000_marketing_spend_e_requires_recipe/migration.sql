-- CreateEnum
CREATE TYPE "MarketingPlatform" AS ENUM ('META', 'GOOGLE', 'OUTRO');

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "requiresRecipe" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "MarketingSpend" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "platform" "MarketingPlatform" NOT NULL DEFAULT 'META',
    "campaign" TEXT NOT NULL,
    "spend" DECIMAL(12,2) NOT NULL,
    "results" INTEGER,
    "resultType" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingSpend_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketingSpend_date_idx" ON "MarketingSpend"("date");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingSpend_date_platform_campaign_key" ON "MarketingSpend"("date", "platform", "campaign");

-- AddForeignKey
ALTER TABLE "MarketingSpend" ADD CONSTRAINT "MarketingSpend_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

