# 26 — LOTE 3B / AI-03 — Correção (staging) — NÃO deployado

> Dedup/idempotência + HMAC-ready + rate-limit + estados de processamento no webhook WhatsApp. Banco = staging (5544). **Sem deploy. AI-05 não iniciado.**
>
> Gates: security **15 arquivos/77** · integração 10/10 · unit 32/32 · tsc 0 · lint 0.

## Investigação prévia (WuzAPI real)
1. **Versão:** o gateway é um **fork "FZAP"** (instância própria `wuzapi.brunojusto.com.br`, dashboard, base **whatsmeow**). Semver não exposto publicamente.
2. **HMAC nativo `/session/hmac/config` → 404** — **indisponível** nessa versão (não pude enumerar mais sem o token do FZAP).
3. **Formato do webhook:** `{type:"Message", event:{Info:{…}, Message:{conversation|extendedTextMessage.text|…}}}` (o parser existente já cobre).
4. **messageId estável = `event.Info.ID`** (MessageID do whatsmeow, PascalCase). Extração com fallbacks `ID/Id/id/MessageID`; **sem id válido → QUARENTENA** (robusto se o fork variar o nome).

## A. Arquitetura

Ordem obrigatória em `processWaWebhook` (`wa-webhook.service.ts`, sem next/server → testável):
```
auth → parse/validate → claim/dedup → rate-limit → Anthropic → WhatsApp
```
- **route.ts** virou wrapper fino: lê o **RAW BODY** (para o HMAC), repassa headers/token, delega ao serviço.
- **parse** puro em `wa-webhook-parse.ts` (movido do route) + `extractMessageId`/`extractInstance`.
- **auth (fail-closed):**
  - `WA_WEBHOOK_HMAC_SECRET` setado → **HMAC-SHA256 do raw body** obrigatório (`x-hmac-signature`, timing-safe) — autentica o **conteúdo** (mata spoof mesmo com token vazado).
  - senão → **token bearer** via header `x-webhook-token`, **timing-safe** (`crypto.timingSafeEqual` sobre digests SHA-256, padrão PAY-01). `?token=` só aceito enquanto `WA_WEBHOOK_ALLOW_QUERY_TOKEN ≠ "false"` (compat; **estado final não depende da query**).
  - sem token **nem** hmac → **503**.
- **claim/dedup:** `WaWebhookEvent (instance, providerMessageId)` **UNIQUE**; `create` INSERT-first; `P2002` → `duplicate_ignored` (idempotente, HTTP 200). Cobre replay **sequencial e concorrente**.
- **quarentena:** Message sem `providerMessageId` → `WaWebhookEvent` `QUARANTINED`, **nunca** chama IA.
- **rate-limit (após o claim):** reusa o `checkRateLimit` atômico do LOTE 2 — por **remetente** (`wa-inbound`/phone) e **global** (`wa-inbound-global`/instance). Throttle → `PROCESSED` sem resposta, sem IA.
- **estados:** `PROCESSING → PROCESSED` (respondido/ignorado/throttled) · `NEEDS_REVIEW` (erro após possível envio — incerto, sem reprocesso) · `QUARANTINED` · `FAILED` (reservado). `sweepStuckWaEvents` (cron) move `PROCESSING` travado → `NEEDS_REVIEW`.

## B. Migration

`prisma/migrations/20260826160000_ai03_wa_webhook_event/migration.sql`: enum `WaEventStatus` + tabela `WaWebhookEvent` + **UNIQUE(instance, providerMessageId)** + índice `(status, receivedAt)`. Aditiva. Aplicada no **staging via db push**; prod aplicaria via `migrate deploy` na janela (junto de OPS/DATA-MIGRATION-01 pendente — não afeta incremental).

## C. Testes

`tests/security/ai-03-webhook-replay.test.ts` — **18 (todos verdes)**, incluindo os obrigatórios:
- **20 replays concorrentes → 1 claim, 1 Anthropic, ≤1 envio**;
- payload adulterado com assinatura antiga → **401**;
- assinatura ausente/errada → **401**; legítimo assinado → **200**;
- **missing messageId → QUARENTENA, 0 Anthropic**;
- **duplicado não consome nova chamada IA e não envia WhatsApp**;
- **oversized → 413 antes da IA**;
- **secret/HMAC ausente → 503 (fail-closed)**;
- **estado stuck (PROCESSING) não é reprocessado; sweep → NEEDS_REVIEW**;
- replay sequencial → 1 Anthropic + 1 envio + 1 WaMessage; 3 replays → 1 chamada;
- auth: token header/query (compat) + `ALLOW_QUERY_TOKEN=false` rejeita query; timing-safe (código).

Sem fallback heurístico `hash(phone|text|janela)` — dedup é sempre por `providerMessageId`; ausência → quarentena.

## D. Estratégia de cutover do WuzAPI/FZAP

Como o FZAP **não** tem HMAC nativo confirmado, o cutover é gradual e reversível:
1. **Agora (compat):** manter `WA_WEBHOOK_TOKEN`, `WA_WEBHOOK_ALLOW_QUERY_TOKEN=true`. O código já valida token por **header** timing-safe + dedup + rate-limit. Zero mudança no FZAP.
2. **Passo 1 — header:** configurar o webhook do FZAP para enviar o header `x-webhook-token` (verificar suporte a headers custom na instância). A rota **já aceita header** → não quebra.
3. **Passo 2 — desligar query:** com o header confirmado nos logs, setar `WA_WEBHOOK_ALLOW_QUERY_TOKEN=false` e **remover `?token=`** da URL do webhook. Rotacionar `WA_WEBHOOK_TOKEN`.
4. **Passo 3 — HMAC (se/quando disponível):** se o FZAP passar a assinar (feature/fork), setar `WA_WEBHOOK_HMAC_SECRET` (+ `WA_WEBHOOK_HMAC_HEADER`) no FZAP e no app → HMAC passa a ser obrigatório e autentica o conteúdo. **Verificar a capacidade de assinatura da versão do FZAP antes.**
5. **Config do dedup:** `WA_INSTANCE_ID` (default "default"); limites `WA_INBOUND_LIMIT`/`WA_INBOUND_WINDOW_SECONDS`, `WA_INBOUND_GLOBAL_LIMIT`/window; `WA_WEBHOOK_MAX_BYTES` (64KB); `WA_EVENT_STUCK_MINUTES` (5). Cron `expire-ai-actions` (já `*/5`) agora também roda `sweepStuckWaEvents`.

## E. Riscos residuais

- **Campo do messageId no FZAP:** assumimos `event.Info.ID` (whatsmeow) com fallbacks. **Se o fork usar outro nome**, tudo cai em QUARENTENA (fail-safe: 0 IA, nada quebra silenciosamente) até confirmar/ajustar com um payload real. **Recomendado:** capturar 1 webhook real do FZAP e confirmar o campo antes de habilitar em prod.
- **HMAC não ativo hoje** (FZAP sem suporte confirmado): a autenticação final fica em **token por header** (não query) — mais fraco que HMAC, mas sem query-leak e timing-safe. Spoof só é possível com o token; HMAC fecha isso quando disponível.
- **Throttled = claimed:** uma mensagem throttled é reivindicada e não respondida; um retry do mesmo id é deduplicado (não re-tenta). Comportamento intencional (drop no flood).
- **Retenção de `WaWebhookEvent`:** cresce com o volume; adicionar cleanup por cron (como `RateLimitHit`) num próximo passo (não bloqueia).
- **OPS/DATA-MIGRATION-01** e **AI-05** seguem OPEN. **Deploy pendente de aprovação.**
