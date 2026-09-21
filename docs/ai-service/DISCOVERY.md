# Discovery — o que já existe antes de construir qualquer coisa

**Data:** 2026-09-21 · **Produção lida em modo somente-leitura · 0 escritas**

A premissa do MASTER GO era "construir a fundação". O discovery provou que **a fundação
existe** — o que falta é *grounding*, não infraestrutura. O trabalho muda de `build from
zero` para `harden and evolve`.

---

## 1. Baseline real de produção

| | MASTER GO dizia | Produção em 21/09 |
|---|---|---|
| runtime | `3add1d7` | **`5f80c60`** |
| migrations | 67 | **68** |
| catalog fingerprint | `d8b839d9642163a286a6168dd74ab2a9` | **`c93889b3b06c731e6c3ac7875e881067`** |
| produtos visíveis | 88 | **85** |

Evolução legítima: deploy de 20/09 (marketing + cozinha) e a despublicação da Coxa.
Documentado, **não revertido** (MASTER GO §1).

### Volume da fundação existente (baseline pré-GO congelado)

```
WaConversation     198
WaMessage        1 650   (1 640 USER · 10 ASSISTANT)
WaConversation handedOff  0
WaWebhookEvent   1 499
AiUsageLog          10   (US$ 0,1482 acumulado)
AiActionApproval     1
OrderRequest        43
Sale               250
última resposta da IA: 2026-08-27 15:33 UTC
```

**Leitura:** a IA respondeu **10 vezes na vida**, num teste de 27/08. Desde então entraram
1 640 mensagens de clientes sem resposta automática — a trava de telefone segurou. Esse
represamento é o que torna o AI-SAFE-003 um blocker de rollout.

### Merchandising atual da Coxa (autoritativo, decidido pelo Bruno)

Todos os 8 SKUs de Coxa estão `active=true` e **`showInMenu=false`**, incluindo os
2/4/6 un despublicados em 2026-09-20 10:31 SP. Contrato do agente:

```
cliente pergunta por Coxa
→ agente NÃO pode oferecer nenhum SKU de Coxa como disponível
```

Existir no banco ≠ estar à venda.

### Âncoras positivas reais (públicas, com foto, com histórico de venda)

| Produto | Preço | Vendas |
|---|---|---|
| Frango Assado Inteiro | R$ 54,90 | 57 |
| Marmita de Costela G | R$ 28,00 | 24 |
| Maionese 500g | R$ 22,90 | 19 |
| Costela 1kg | R$ 79,90 | 15 |
| Costela 500g | R$ 39,90 | 9 |

Os evals usam estes, não produto fictício.

---

## 2. Matriz de capacidades

`AUTORIDADE` = quem decide o fato hoje. `DISPOSIÇÃO` = KEEP / EXTEND / REFACTOR /
DEPRECATE / REPLACE.

### Canal e persistência

| Capacidade | Serviço existente | Autoridade | Disposição | Justificativa |
|---|---|---|---|---|
| Conversa WhatsApp | `WaConversation` | banco | **KEEP** | `phone @unique`, vínculo com Customer, atribuição de anúncio (ctwaClid/originAdId). Modelo bom. |
| Mensagens | `WaMessage` | banco | **EXTEND** | Falta `providerMessageId` e referência a `AgentRun`/`toolCall`. Sem isso não há auditoria do §50. |
| Dedup de webhook | `WaWebhookEvent` | banco | **KEEP** | `@@unique([instance, providerMessageId])` já resolve idempotência de entrada. Não recriar. |
| Outbox de saída | `OutboundNotification` | banco | **EXTEND** | Outbox correto (claim, retry, dedup por identidade de negócio). Falta `purpose` de atendimento conversacional. Não criar segundo mecanismo. |
| Envio WhatsApp | `whatsapp.service.sendText` | wuzapi | **KEEP** | Transporte. Fica atrás do OutboundChannelAdapter. |
| Takeover humano | `WaConversation.handedOff` | banco | **EXTEND** | Booleano funciona, mas não distingue PAUSED de ESCALATED nem registra quem assumiu. |

### Inteligência

| Capacidade | Serviço existente | Autoridade | Disposição | Justificativa |
|---|---|---|---|---|
| Orquestração do atendente | `attendant.service.ts` | — | **REFACTOR** | Ver §3. Transporte/handoff/persistência bons; *grounding* inadequado. |
| Contexto de catálogo | `buildLiveContext()` | prompt | **REPLACE** | Fonte do AI-SAFE-002. Substituir por tools sobre `getPublicMenu`. |
| Tools de admin | `tools.ts` + `tools.write.ts` (33) | serviços | **KEEP, não reusar** | São tools do **chat interno do Bruno**: expõem custo, CMV, clientes, `update_product_price`, `cancel_sale`. **Nenhuma serve ao agente de cliente.** Manter para o `/chat`; o agente de cliente precisa de gateway próprio. |
| Gate de rollout | `aiAttendantEnabled` + `aiAttendantTestPhones` | Settings | **REPLACE** | Fail-open (AI-SAFE-001). Substituir por modo explícito. |
| Uso/custo | `AiUsageLog` | banco | **EXTEND** | Campos são Anthropic-específicos (`cacheCreateTokens`/`cacheReadTokens`), sem `provider` nem `requestId`. |
| Aprovação humana de ação | `AiActionApproval` | banco | **KEEP** | Motor de aprovação já existe (`proposeAction` → `/aprovacoes-ia`). Reusar para writes de risco alto. |

### Domínio (a autoridade de verdade — reusar, nunca duplicar)

| Capacidade | Serviço | Disposição | Observação |
|---|---|---|---|
| Cardápio público | `getPublicMenu()` | **KEEP** | **Filtra `showInMenu: true, active: true` na query.** É a autoridade de merchandising: uma tool construída sobre ele satisfaz o §56 *estruturalmente*, não por regra de prompt. A Coxa oculta simplesmente não volta no resultado. |
| Contexto comercial | `getPublicCommerceContext()` | **KEEP** | Cardápio fechado, cozinha habilitada, janelas. |
| Agenda da cozinha | `kitchen-schedule.ts` | **KEEP** | `generateKitchenSlots`, `isValidKitchenSlot`. Fuso SP tratado. |
| Criar encomenda | `createPublicOrderRequest()` | **KEEP** | Já valida slot, anexa taxa de entrega, aceita `submissionId` idempotente. |
| Acompanhar pedido | `getPublicOrderRequestTracking()` | **KEEP** | Já é a visão pública, sem vazar dado interno. |
| Preço de combo | motor dos funis | **KEEP** | Server price authority já consolidada. |
| Fidelidade / cupom | `loyalty.service` / `coupon.service` | **KEEP** | |

---

## 3. `attendant.service.ts` — o que se aproveita

Não descartar. Separar transporte bom de grounding ruim.

| Parte | Veredito |
|---|---|
| `normalizePhone()` | **KEEP** — normalização de DDI/DDD testada em 1 499 eventos reais. |
| Persistência conversa/mensagem | **KEEP** — grava antes de decidir responder. Ordem correta. |
| Captura de origem (anúncio) | **KEEP** — `ctwaClid`, `originAdId`. Atribuição de mídia, não toca IA. |
| `HANDOFF_PATTERNS` (atalho sem token) | **KEEP** — escalar sem gastar modelo é acerto. |
| `doHandoff()` / `setConversationHandoff()` | **EXTEND** — vira pacote estruturado do §21. |
| Registro em `AiUsageLog` | **EXTEND** — precisa de `provider`/`requestId`. |
| Gate de telefone | **REPLACE** — fail-open. |
| `buildLiveContext()` | **REPLACE** — vazamento + fatos sem proveniência. |
| Prompt de tom/voz | **EXTEND** — o tom Casa Roxa é bom e reaproveitável; sai o catálogo inline. |

**O gap central:** o atendente atual é *context-stuffed*. O preço entra no prompt como
texto. Não existe `toolCallId` associado a "R$ 54,90", então a pergunta do §50 — *"por que
a IA falou R$ 54,90?"* — não tem resposta auditável. O alvo é *tool-grounded*: todo fato
dinâmico volta de uma tool e carrega evidência.

---

## 4. Integrações externas

| Item | Estado factual |
|---|---|
| WhatsApp | wuzapi (whatsmeow) em VPS própria, webhook em `/api/public/whatsapp-webhook`. **Não** é WhatsApp Cloud API → regras de template do §43 não se aplicam hoje. |
| Chatwoot | **Nenhuma referência no código.** `grep` não encontra. Não está integrado. O core não depende dele porque ele não existe aqui. |
| n8n | Sem referência no código do app. |
| MCP | Sem servidor MCP interno. |
| OpenAI | **Não instalado**, sem `OPENAI_API_KEY` em nenhum `.env` → `EXTERNAL_CONFIGURATION_REQUIRED`. |
| Anthropic | `@anthropic-ai/sdk ^0.95.1`, 5 arquivos. Ver `OPENAI-MIGRATION.md`. |
| Transcrição de áudio | Sem provider → `TRANSCRIPTION_PROVIDER_PENDING`. |

---

## 5. Conclusões que mudam o plano

1. **Não construir engine de conversa novo.** `WaConversation`/`WaMessage`/`WaWebhookEvent`
   + `OutboundNotification` cobrem conversa, dedup e outbox. Estender.
2. **Construir um gateway de tools de cliente do zero** — as 33 tools existentes são de
   admin e não podem ser expostas a cliente.
3. **`getPublicMenu` é a autoridade de merchandising.** Isso transforma o contrato da Coxa
   de regra-de-prompt (frágil) em consequência estrutural (robusta).
4. **Três achados de segurança** precedem qualquer rollout: `AI-SAFE-001` (fail-open),
   `AI-SAFE-002` (148 produtos ocultos vazam), `AI-SAFE-003` (backlog de 1 640 mensagens).
   Ver `SECURITY.md`.
5. **Chatwoot não é dependência** — não porque desacoplamos, mas porque nunca foi ligado.
