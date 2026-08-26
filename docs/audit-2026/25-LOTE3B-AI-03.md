# 25 — LOTE 3B / AI-03 — Webhook WhatsApp: replay/spoof + custo (REPRODUÇÃO, staging) — NÃO corrigido

> Reproduzir primeiro; não corrigir. Banco = staging (5544). Anthropic/WhatsApp mockados (custo zero). **Sem deploy.**

## A. Fluxo atual

```
WuzAPI  ──POST /api/public/whatsapp-webhook?token=WA_WEBHOOK_TOKEN──▶  route.ts
   route: valida token → parseWuzapiPayload(body) → handleIncomingWaMessage(msg)
      handler: filtra (fromMe/group/vazio/>2000/telefone) → upsert WaConversation(phone)
               → grava WaMessage(USER) → [gates: enabled/testPhones/handedOff/handoff]
               → client.messages.create(...)  ◀── CHAMA ANTHROPIC (custo)
               → grava AiUsageLog → grava WaMessage(ASSISTANT)
               → sendText(...)  ◀── ENVIA WhatsApp de resposta
```
- `route.ts` **não extrai messageId** (`parseWuzapiPayload` lê phone/text/nome/ad, nunca `Info.Id`). Não há chave de idempotência em lugar nenhum.
- O handler é síncrono (`maxDuration=60`): cada webhook segura até 60s numa chamada Anthropic.

## B. Autenticação atual

`route.ts:146-155`:
- `WA_WEBHOOK_TOKEN` obrigatório → **fail-closed 503** se ausente ✅.
- Token aceito por **`?token=` (query)** OU header **`x-webhook-token`**.
- Comparação **`token !== secret`** — **NÃO timing-safe** (≠ PAY-01, que usa `crypto.timingSafeEqual`).
- **Riscos:** (1) token na URL vaza em access logs do Traefik/`Referer`/histórico; (2) sem timing-safe; (3) autenticação só por bearer estático — sem assinatura do corpo (HMAC), então qualquer um com o token **forja eventos**.

## C. Reprodução do replay

`handleIncomingWaMessage` chamado 2× com a MESMA mensagem (mesmo phone+text): **cada** chamada grava um novo `WaMessage(USER)`, chama a Anthropic e envia resposta. Não há `Info.Id`/nonce que barre o reprocessamento. Sob **concorrência** (2 simultâneos), o `upsert` por `phone` serializa a conversa, mas **ambos** chamam a Anthropic e enviam — efeito duplicado. **N replays = N chamadas Anthropic + N envios.**

## D. Testes vermelhos

`tests/security/ai-03-webhook-replay.test.ts` — **11 testes: 6 controle (verde) + 5 reprodução (vermelho)**.

**Controle (documentam o que já funciona):** sem secret→503 · token ausente→401 · token incorreto→401 · query/header→200 · texto>2000→ignorado sem Anthropic · fromMe/grupo→ignorados.

**Reprodução (vermelhos = furo atual):**
| teste | observado | desejado |
|---|---|---|
| replay SEQUENCIAL | 2 Anthropic + 2 envios + 2 WaMessage USER | 1 (idempotente) |
| replay CONCORRENTE | 2 Anthropic | 1 |
| custo (3 replays) | 3 Anthropic | 1 |
| spoof (payload forjado) | envia WhatsApp à vítima | 0 |
| timing-safe | usa `!==` | `crypto.timingSafeEqual` |

## E. Impacto

- **Custo Anthropic ilimitado por replay/flood:** quem tiver o token (ou um retry do WuzAPI, ou o token vazado da URL) reenvia o mesmo POST N vezes → N chamadas pagas. Sem teto, sem rate-limit.
- **Spam/assédio:** cada replay → um envio de WhatsApp em nome da loja para o número alvo. Spoof (token + `{phone: vítima}`) faz a loja **iniciar conversa** com a vítima.
- **Duplicação de histórico:** WaMessages duplicadas poluem a conversa e o contexto enviado ao modelo (custo cresce com o histórico).
- **Severidade: MÉDIA-ALTA** (financeiro + reputacional; mitigado só enquanto o token não vaza — e ele trafega na URL).

## F. Proposta de deduplicação / idempotência (NÃO implementada)

1. **Extrair `providerMessageId`** do payload (`event.Info.Id` do WuzAPI) no `parseWuzapiPayload`.
2. **Coluna única** `WaMessage.providerMessageId String? @unique` (ou tabela `WaWebhookEvent(providerMessageId @id, receivedAt)`).
3. **Claim de idempotência na entrada:** tentar `INSERT` do id **antes** de processar; se violar o unique (`P2002`) → é replay → **retorna early** (`ignored_duplicate`), sem Anthropic, sem envio. O INSERT-first cobre a **concorrência** (só o 1º vence; o 2º colide).
4. **Sem messageId no payload** (fallback): dedup por hash `(phone|text|janela_curta)` com TTL — menos preciso, mas barra o replay literal.
5. **Retenção:** limpar eventos antigos por cron (como a `RateLimitHit`).

## G. Proposta de autenticação (NÃO implementada)

1. **Header-only + timing-safe:** preferir `x-webhook-token` e comparar com `crypto.timingSafeEqual` sobre digests SHA-256 (padrão PAY-01). Parar de aceitar `?token=` (para de vazar na URL).
2. **Migração sem quebrar o WuzAPI:** a rota **já aceita header e query** (provado nos testes) → migrar é **config do WuzAPI** (apontar o webhook para enviar o header), depois **remover** a aceitação por query no código. Se a instância do WuzAPI não suportar header custom, alternativa: **HMAC do corpo** (o WuzAPI assina; a rota valida a assinatura) — autentica o conteúdo, não só um bearer, e mata o spoof mesmo com o token vazado. **Verificar** a capacidade de header/assinatura da versão do WuzAPI do Bruno antes de escolher.
3. **Rotacionar** `WA_WEBHOOK_TOKEN` ao migrar (já contemplado na TRILHA A).

## H. Rate-limit sugerido (NÃO implementado)

Reusar `rate-limit.service.ts` (LOTE 2, persistente/atômico):
- **Por remetente (phone):** scope `wa-inbound`, ex. **N msgs / janela** — acima disso, ignora (não chama Anthropic). Barra flood de um número.
- **Por instância/origem:** um teto global de webhooks/min como disjuntor.
- **Teto de custo (casa com AI-05):** `getMonthlyAiSpendUsd` como gate — acima do teto, o atendente responde fallback fixo sem chamar o modelo.
- Ordem: **dedup → rate-limit → gates → Anthropic**, para o caminho barato rejeitar antes do caro.

---

## Investigação dos 12 pontos (resumo)
1. **Auth webhook:** bearer estático (token), fail-closed ✅, mas fraco (query + não timing-safe + sem assinatura).
2. **Token em query:** sim (`?token=`) → vaza em logs; migrar p/ header/HMAC.
3. **Migrar p/ header sem quebrar WuzAPI:** rota já aceita header → migração é config do WuzAPI; validar suporte a header/HMAC da versão.
4. **Comparação segura:** hoje `!==`; propor `timingSafeEqual`.
5. **Secret ausente/vazio:** **503** (fail-closed) ✅.
6. **ID único de evento:** **inexistente** (não lê `Info.Id`) → causa-raiz do replay.
7. **Replay do mesmo webhook:** reprocessa 100% (reproduzido).
8. **Concorrência de 2 iguais:** upsert serializa a conversa, mas Anthropic+envio duplicam (reproduzido).
9. **Custo Anthropic por replay:** N replays = N chamadas (reproduzido).
10. **Envio/resposta duplicada:** sim, N envios (reproduzido).
11. **Rate-limit por origem/instância/remetente:** **inexistente** → proposto (H).
12. **Payload excessivo/malformado:** não-JSON → `ignored_not_json` (200, route); texto>2000 → `ignored_too_long` (sem Anthropic) ✅; sem guard explícito de tamanho do corpo bruto (limite default do Next).

**Nada corrigido. Nada deployado. AI-05 não iniciado.** Correção proposta para o próximo lote, com aprovação.
