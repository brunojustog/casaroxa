# 27 — LOTE 3B.1 — Production cutover hardening (staging/recon) — NÃO deployado

> Endurecimento antes do RC do AI-03. Só staging/recon. **Sem deploy. AI-05 não iniciado.**
> Gate do lote: **não preparar RC/deploy enquanto A e B não estiverem comprovados.**
>
> Gates: security **15/80** · integração 10/10 · unit 32/32 · tsc 0 · lint 0.

## STATUS DO GATE A+B (2026-08-27, captura real controlada) — ✅ **A+B = PASS**
- **A = CONFIRMADO** — webhook real do FZAP confirmou **`event.Info.ID`** (casing `ID`; `type:"Message"`; bloco `Info` presente; corpo `event:{Info,Message}` do whatsmeow; SHA256(Info.ID) trunc `d77c3bfec681643a`). Host `casaroxa.com.br`, User-Agent `go-resty` (cliente Go do FZAP).
- **B = CONFIRMADO** — após configurar o campo `headers` do FZAP, uma 2ª captura restrita (só 3 fatos, sem dump) mostrou **`x-webhook-token present = true`**. O FZAP entrega o header custom (capacidade da versão comprovada na prática).
- **Instância no body:** o payload traz uma chave `token` (valor não registrado). Reforça a decisão do 3B.1 de **ignorar o body e derivar `instance` server-side** (`resolveInstance()`), já que campos do corpo são influenciáveis.
- **Método (pós-incidente SEC-OPS):** captura filtrada + extração **restrita** via python (emite só `x-webhook-token present`, `Info.ID present`, `sha256(id)`), sem dump de headers/body → sem risco de vazar segredo; pcap apagado na hora; nenhum código de prod alterado. Telefone/texto REDACTED.
- **Decisão:** A+B **PASS** → liberado preparar o RC do AI-03 (ainda **sem deploy**).

### SEC-OPS — CRON_TOKEN exposto acidentalmente durante captura diagnóstica (2026-08-27)
Durante a captura diagnóstica (tcpdump amplo no hop Traefik→app), um dump de headers para inspeção **expôs o valor do `X-Cron-Token`** (de uma chamada de cron legítima capturada na mesma janela) — o mascaramento cobria `?token=`/`x-webhook-token` mas **não** `X-Cron-Token`. **Causa:** captura ampla + regex de máscara incompleto. **Ação imediata:** rotacionar `CRON_TOKEN` antes de qualquer novo teste; validar cron autenticado (200) e sem token (401); confirmar todos os crons no novo valor. **Correção de processo:** para fechar B, **não usar mais captura ampla** — instrumentar **só o webhook** e emitir apenas `x-webhook-token present=true/false`, `Info.ID present`, SHA256 do ID (sem logar o ID), PII REDACTED; remover a instrumentação logo após.

---

## A. Payload real confirmado — ✅ CONFIRMADO (event.Info.ID) — captura real 2026-08-27
Ver "STATUS DO GATE A+B" acima. Histórico do procedimento (quando ainda pendente) abaixo. ⤵
- **Não foi possível capturar um webhook REAL agora:** o app em produção registrou **0 linhas `[wa-webhook]`** desde o deploy (sem tráfego de WhatsApp na janela). Não há amostra real nos logs.
- **Evidência forte (indireta), sem valores pessoais:**
  - o parser existente lê `Info.Sender/Chat/PushName/IsGroup/IsFromMe` (PascalCase do **whatsmeow**), então o id de mensagem é `Info.ID` no mesmo padrão;
  - a doc do FZAP contém o token `"ID"` (múltiplas ocorrências) no contexto de eventos;
  - `extractMessageId` já cobre `ID/Id/id/MessageID` com **quarentena** se ausente (fail-safe).
- **NÃO habilitar produção enquanto A não for confirmado.** Procedimento seguro para o Bruno confirmar (sem expor conteúdo):
  1. Enviar **1** mensagem de teste ao número da loja (de um número próprio).
  2. No **dashboard do FZAP** (histórico de eventos) OU num endpoint de captura temporário, ver o JSON do evento e confirmar: **localização/casing do id** (`event.Info.ID`), `type`="Message", bloco `Info`, e **estabilidade do id em replay** (o mesmo evento reentregue mantém o mesmo `Info.ID`).
  3. Mascarar telefone/texto ao registrar. Confirmado isso → destravar o RC.
- Como o código quarentena qualquer evento sem id válido, um campo com nome diferente **não gera efeito silencioso** — só "0 IA" até ajustar.

## B. Suporte real do header no FZAP — ✅ CONFIRMADO (doc da instância)
- A doc da **própria instância** (`wuzapi.brunojusto.com.br/docs`) documenta, na criação/atualização de webhook, o campo:
  `name: headers, type: object, desc: "Opcional. Headers HTTP enviados em cada entrega."`
- Ou seja, **esta versão/config do FZAP consegue enviar `x-webhook-token` como header custom.** Não é suposição da nossa app — é capacidade documentada do gateway.
- **Não** há campo de assinatura/HMAC na config do webhook → confirma **HMAC nativo indisponível** (ver G/item 7).
- Validação final (operacional) faz parte do cutover (passo 1): setar o header no webhook do FZAP e confirmar a chegada.

## C. Binding da instância — server-side (bypass fechado)
- **Antes:** `extractInstance(body)` derivava `instance` do **payload** (`instance/instanceId/user/token`) → um atacante mudaria o campo e cada valor forjado viraria uma chave `(instance, messageId)` "nova" → **bypass do dedup**.
- **Depois:** `resolveInstance()` usa **somente** `WA_INSTANCE_ID` (config server-side). O payload não influencia a chave de dedup.
- **Teste adversarial:** 2 POSTs, MESMO `messageId`, `instance` forjado diferente em cada (`forjado-A`/`forjado-B`) → **deduplicados** (1 evento, 1 Anthropic).

## D. Estado de rate-limit — terminal próprio
- **Antes:** throttle marcava `PROCESSED` (ambíguo).
- **Depois:** estado terminal **`RATE_LIMITED`** (novo no enum) — reivindicado mas barrado, **0 IA, 0 WhatsApp**. Não fica preso em PROCESSING; a varredura de travados (`sweepStuckWaEvents`, só PROCESSING) **não o toca**; **não** vira NEEDS_REVIEW.
- **Teste:** evento válido → claim → rate-limit nega → 0 Anthropic, 0 WhatsApp, status `RATE_LIMITED`; **replay do mesmo id continua no-op** (dedup); sweep não altera.

## E. Retenção / cleanup
- `cleanupWaWebhookEvents(retentionDays = WA_WEBHOOK_EVENT_RETENTION_DAYS)` — **default 90 dias**, configurável.
- Remove **só terminais seguros** além da janela: `PROCESSED`, `RATE_LIMITED`, `QUARANTINED`. **Preserva** `PROCESSING` (em voo), `NEEDS_REVIEW` (precisa de humano) e `FAILED` (auditável) — nunca apaga esses.
- **Idempotente**; integrado ao cron `expire-ai-actions` (junto do sweep). Resposta do cron inclui `waEventsDeleted`.
- **Testes:** terminal antigo removido; recente preservado; `NEEDS_REVIEW` preservado; 2ª passada deleta 0 (idempotente).

## F. Plano de rotação / cutover do segredo (a executar com aprovação, na ordem)
Estado do código já pronto: `WA_WEBHOOK_ALLOW_QUERY_TOKEN` **default seguro = `false`** (compat por query só quando explicitamente `="true"`).
1. **Pré-deploy:** no `app.env` de prod, setar `WA_WEBHOOK_ALLOW_QUERY_TOKEN=true` (transição — prod ainda recebe `?token=`). Setar `WA_INSTANCE_ID`.
2. **Deploy** da imagem com AI-03 (após A confirmado).
3. **Header no FZAP:** configurar o webhook do FZAP para enviar `x-webhook-token: <valor atual>` (campo `headers`). Verificar nos logs que chega por header.
4. **Desligar query:** setar `WA_WEBHOOK_ALLOW_QUERY_TOKEN=false` e **remover `?token=`** da URL do webhook no FZAP. Validar (200 por header; query agora 401).
5. **Rotacionar** `WA_WEBHOOK_TOKEN`: gerar novo valor, configurá-lo **só no header** do FZAP e no `app.env`, `up -d app`, validar, e então **revogar** o token anterior (que esteve em URL). *(Sem exibir valores — Bruno gera/edita.)*
6. **HMAC (futuro):** só se/quando o FZAP passar a assinar; setar `WA_WEBHOOK_HMAC_SECRET` nos dois lados → HMAC vira obrigatório.

## G. Matriz de riscos residuais
| risco | status | mitigação |
|---|---|---|
| Campo do messageId no FZAP (A) | **PENDENTE** | quarentena fail-safe; captura operacional antes de habilitar |
| HMAC inativo (FZAP não assina) | Aceito | proteção ativa = **token em header + TLS + dedup + rate-limit**; HMAC pronto no código p/ quando houver |
| Token em query durante cutover | Temporário | default `false`; só `true` na janela; rotação + revogação ao final (F) |
| Instance bypass | **FECHADO** | `resolveInstance()` server-side + teste adversarial |
| Rate-limit deixando evento preso | **FECHADO** | estado terminal `RATE_LIMITED` |
| Crescimento de `WaWebhookEvent` | **FECHADO** | cleanup 90d (só terminais seguros) no cron |
| Throttled não reprocessa (drop) | Aceito | intencional; replay deduplicado |
| Migrations do zero (CashSession) | OPEN | `OPS/DATA-MIGRATION-01` (não afeta incremental) |
| AI-05 (custo/cap mensal) | OPEN | fora do escopo — não iniciado |

**Decisão de gate:** **B comprovado; A pendente de captura operacional.** Conforme instruído, **RC/deploy NÃO preparado** até A ser confirmado com um payload real.
