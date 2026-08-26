-- AI-02/AI-04 — protocolo de aprovação em duas etapas para tools destrutivas do chat.

-- AlterEnum: novo kind para tools do chat (não usado nesta mesma transação → seguro no PG12+)
ALTER TYPE "AiActionKind" ADD VALUE 'CHAT_TOOL';

-- AlterTable: binding da aprovação (toolName + argsHash + nonce + requestedBy)
ALTER TABLE "AiActionApproval"
  ADD COLUMN "toolName" TEXT,
  ADD COLUMN "argsHash" TEXT,
  ADD COLUMN "nonce" TEXT,
  ADD COLUMN "requestedById" TEXT;

-- Índices de busca/gestão
CREATE INDEX "AiActionApproval_toolName_idx" ON "AiActionApproval"("toolName");
CREATE INDEX "AiActionApproval_status_expiresAt_idx" ON "AiActionApproval"("status", "expiresAt");

-- FK requestedBy → User (SET NULL ao remover o usuário)
ALTER TABLE "AiActionApproval"
  ADD CONSTRAINT "AiActionApproval_requestedById_fkey"
  FOREIGN KEY ("requestedById") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
