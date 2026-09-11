-- R1 ONLINE RECEIPT (schema62, docs 190/191) — SalePayment como recibo canônico manual + provedor.
-- Aditiva: novo enum + 2 colunas (source default MANUAL backfilla existentes; onlinePaymentId nullable),
-- relaxa NOT NULL/DEFAULT de feePercent/feeAmount/netAmount (NULL = desconhecido, recibo do provedor),
-- UNIQUE(onlinePaymentId) (múltiplos NULL ok no PG), FK RESTRICT, CHECK de forma source↔onlinePaymentId.

-- CreateEnum
CREATE TYPE "SalePaymentSource" AS ENUM ('MANUAL', 'PROVIDER');

-- AlterTable
ALTER TABLE "SalePayment"
  ADD COLUMN "source" "SalePaymentSource" NOT NULL DEFAULT 'MANUAL',
  ADD COLUMN "onlinePaymentId" TEXT,
  ALTER COLUMN "feePercent" DROP NOT NULL,
  ALTER COLUMN "feePercent" DROP DEFAULT,
  ALTER COLUMN "feeAmount" DROP NOT NULL,
  ALTER COLUMN "feeAmount" DROP DEFAULT,
  ALTER COLUMN "netAmount" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "SalePayment_onlinePaymentId_key" ON "SalePayment"("onlinePaymentId");

-- AddForeignKey
ALTER TABLE "SalePayment" ADD CONSTRAINT "SalePayment_onlinePaymentId_fkey" FOREIGN KEY ("onlinePaymentId") REFERENCES "OnlinePayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CHECK (SQL cru — Prisma não modela): source ↔ onlinePaymentId shape.
ALTER TABLE "SalePayment" ADD CONSTRAINT "sp_source_shape" CHECK (
  ("source" = 'MANUAL' AND "onlinePaymentId" IS NULL)
  OR ("source" = 'PROVIDER' AND "onlinePaymentId" IS NOT NULL)
);
