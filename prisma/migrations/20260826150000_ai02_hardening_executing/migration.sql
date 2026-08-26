-- AI-02 3.1 (hardening): máquina de estados explícita + auditoria.

-- AlterEnum: estados EXECUTING (claim feito) e NEEDS_REVIEW (resultado incerto)
ALTER TYPE "AiActionStatus" ADD VALUE 'EXECUTING';
ALTER TYPE "AiActionStatus" ADD VALUE 'NEEDS_REVIEW';

-- AlterTable: trilha de auditoria da execução
ALTER TABLE "AiActionApproval"
  ADD COLUMN "approvedById" TEXT,
  ADD COLUMN "executingAt" TIMESTAMP(3),
  ADD COLUMN "failedAt" TIMESTAMP(3);

-- Índice para a varredura de EXECUTING travadas
CREATE INDEX "AiActionApproval_status_executingAt_idx" ON "AiActionApproval"("status", "executingAt");

-- FK approvedBy → User (SET NULL ao remover o usuário)
ALTER TABLE "AiActionApproval"
  ADD CONSTRAINT "AiActionApproval_approvedById_fkey"
  FOREIGN KEY ("approvedById") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
