-- Observabilidade de mensagem sem texto (foto, áudio, vídeo, figurinha).
--
-- Antes desta migration, `wa-webhook.service.ts` descartava mensagem sem texto ANTES de
-- gravar `WaMessage` e ANTES de gravar `WaWebhookEvent`. Foto e áudio não deixavam rastro
-- em lugar nenhum, e "quantos clientes dependem de mídia" era inauditável.
--
-- ADITIVA. Três colunas nuláveis, sem DEFAULT, sem índice, sem FK, sem constraint.
-- Postgres registra só metadado do catálogo: não há reescrita de tabela e o tempo não
-- depende do número de linhas.
--
-- `WaEventStatus` NÃO é estendido de propósito. Aquele enum responde "como o evento foi
-- processado"; a disposição de ingestão responde "por que ele entrou no banco". Um enum
-- para duas perguntas quebraria todo consumidor existente de `status`.
--
-- Vocabulário de `ingestDisposition` fica no domínio (`src/server/ai/wa-ingest.ts`):
-- PROCESSED | IGNORED_NO_TEXT. String enquanto ainda está se formando.
--
-- Nada de conteúdo de mídia é persistido: sem url, sem mediaKey, sem miniatura, sem
-- binário, sem texto de legenda, sem transcrição.

ALTER TABLE "WaWebhookEvent" ADD COLUMN "messageType" TEXT;
ALTER TABLE "WaWebhookEvent" ADD COLUMN "hasCaption" BOOLEAN;
ALTER TABLE "WaWebhookEvent" ADD COLUMN "ingestDisposition" TEXT;
