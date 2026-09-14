-- CreateEnum
CREATE TYPE "CampaignArm" AS ENUM ('TREATMENT', 'HOLDOUT');

-- AlterEnum
ALTER TYPE "CampaignAudienceKey" ADD VALUE 'LOYALTY_COUPON_UNUSED';

-- AlterEnum
ALTER TYPE "CampaignDeliveryStatus" ADD VALUE 'HELD_OUT';

-- AlterTable
ALTER TABLE "Campaign" ADD COLUMN     "holdoutPercent" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "seed" TEXT;

-- AlterTable
ALTER TABLE "CampaignDelivery" ADD COLUMN     "arm" "CampaignArm" NOT NULL DEFAULT 'TREATMENT';

-- RenameIndex
ALTER INDEX "OutboundNotification_channel_purpose_aggregateType_aggregateId_" RENAME TO "OutboundNotification_channel_purpose_aggregateType_aggregat_key";
