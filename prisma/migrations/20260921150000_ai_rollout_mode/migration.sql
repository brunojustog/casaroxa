-- Rollout do agente de cliente tool-grounded.
--
-- ESTRITAMENTE ADITIVA: 3 colunas nullable, sem default, sem FK, sem indice, sem
-- rewrite de tabela. Settings tem 1 linha. Os campos legados aiAttendantEnabled e
-- aiAttendantTestPhones NAO sao tocados.
--
-- Semantica fail-closed (docs/ai-service/SECURITY.md):
--   aiRolloutMode NULL      -> OFF (nada enviado)
--   aiActivationAt NULL     -> nada elegivel (backlog historico nao dispara)
--   allowlist vazia         -> ZERO destinatarios (o legado liberava todos)
--
-- Rollback: DROP das 3 colunas. Nenhum dado depende delas enquanto o runtime novo
-- nao estiver ligado.
ALTER TABLE "Settings" ADD COLUMN "aiRolloutMode" TEXT;
ALTER TABLE "Settings" ADD COLUMN "aiRolloutAllowlist" TEXT;
ALTER TABLE "Settings" ADD COLUMN "aiActivationAt" TIMESTAMP(3);
