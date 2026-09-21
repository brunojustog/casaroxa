# Arquitetura — atendimento por IA da Casa Roxa

**Princípio fundamental, congelado:**

```
LINGUAGEM DO MODELO  ≠  VERDADE DO NEGÓCIO
```

O agente decide **como conversar**. O sistema decide **o que é verdade**.

---

## Atual vs. alvo

### Hoje — *context-stuffed*

```
webhook wuzapi
  → WaWebhookEvent (dedup)
  → grava WaConversation + WaMessage
  → gate de telefone            [AI-SAFE-001 fail-open]
  → buildLiveContext()          [AI-SAFE-002 vaza 148 ocultos]
       query própria de Product  →  catálogo inteiro como TEXTO no prompt
  → Anthropic
  → sendText direto
```

Problema estrutural: **o preço é texto no prompt**. Não há `toolCallId` associado a
"R$ 54,90". A pergunta de auditoria do §50 — *"por que a IA falou R$ 54,90?"* — não tem
resposta. E o modelo pode misturar, arredondar ou combinar itens do bloco de texto sem que
nada detecte.

### Alvo — *tool-grounded*

```
WhatsApp (wuzapi)
   │
   ▼
InboundChannelAdapter ──► WaWebhookEvent (dedup, já existe)
   │
   ▼
Conversation Engine ──► WaConversation / WaMessage (já existem)
   │                      + lease por conversa (uma resposta por vez)
   ▼
Rollout Mode Gate  ◄── FAIL CLOSED + marca d'água de ativação
   │
   ▼
Primary Agent (OpenAI Responses API)
   │
   ├──► Agent Tool Gateway ──► serviços de domínio ──► banco
   │         (tools de CLIENTE, disjuntas das de admin)
   │
   └──► Knowledge Service (estático, curado)
   │
   ▼
Deterministic Guardian   ◄── sem LLM. Todo fato dinâmico precisa de evidência.
   │
   ├── ok ──────────────────────────────┐
   │                                     ▼
   └── risco/ambiguidade ──► Supervisor ──► OutboundNotification (outbox existente)
                                  │                    │
                                  └── handoff ──►  WaConversation.handedOff
```

---

## Decisões estruturais

### 1. Reusar a fundação, não recriar

`WaConversation`, `WaMessage`, `WaWebhookEvent`, `OutboundNotification` e `AiActionApproval`
ficam. Ver dispositions em `DISCOVERY.md`. Criar um segundo outbox ou um segundo modelo de
conversa seria duplicar infraestrutura que já sobreviveu a 1 499 eventos reais.

### 2. O merchandising é estrutural, não é regra de prompt

Toda busca de catálogo do agente passa por `getPublicMenu()`, que já filtra
`showInMenu: true, active: true`.

Consequência: **o produto oculto não existe para o agente.** A Coxa despublicada não
precisa de uma instrução "não ofereça Coxa" — ela não volta no resultado da tool. Regra de
prompt o modelo pode ignorar; conjunto vazio, não.

### 3. Dois registros de tools, disjuntos

| Registro | Consumidor | Autoridade |
|---|---|---|
| `tools.ts` + `tools.write.ts` (33) | `/chat` interno do Bruno | admin: custo, CMV, preço, cancelamento |
| **novo gateway de cliente** | agente do WhatsApp | só dado público + rascunho de pedido |

Interseção exigida: **vazia**, provada por teste (AI-SAFE-004).

### 4. Guardião determinístico antes do supervisor

O guardião **não é LLM**. Ele verifica, antes do envio: afirmou preço? existe
`toolCallId` que o sustente? afirmou disponibilidade? tem evidência? mandou link? veio de
tool canônica? prometeu entrega? tem cotação de território?

Sem evidência → **bloqueia o envio**. Reparar, escalar ao supervisor ou entregar ao humano.

O supervisor (LLM) é **seletivo** — só risco alto, ambiguidade ou reparo. Rodar supervisor
em "que horas vocês abrem?" é custo e latência sem retorno.

### 5. Fail-closed em toda decisão de alcance

```
modo ausente / desconhecido / malformado / null   → OFF
TEST_ALLOWLIST com allowlist vazia                → ZERO destinatários
mensagem anterior à marca d'água                  → nunca elegível
falha de tool                                     → não responder fato, escalar
```

### 6. Confirmação de pedido em duas fases

```
rascunho → cotação do SERVIDOR → resumo ao cliente → confirmação explícita → confirmOrder()
```

O total nunca vem do modelo. "acho que sim", "talvez", "vou ver" **não confirmam**.

### 7. Idempotência

Entrada já resolvida por `WaWebhookEvent @@unique([instance, providerMessageId])`.
Saída por `OutboundNotification @@unique([channel, purpose, aggregateType, aggregateId])`.
Criação de pedido reusa `submissionId` de `createPublicOrderRequest`, derivado de
`conversa + operação + identidade da confirmação`.

---

## Modos de rollout (substituem os dois booleanos)

```
OFF                  nada é enviado
TEST_ALLOWLIST       só números explicitamente listados (vazia = ninguém)
SHADOW               gera resposta, persiste, NÃO envia
LOW_RISK_AUTO        responde pergunta simples com fato de tool
ORDER_ASSIST         monta rascunho e cota
ORDER_AUTONOMY       confirma pedido após confirmação explícita do cliente
FOLLOWUP_AUTONOMY    follow-up dirigido por política
```

Default de produção neste GO: **OFF**, para toda capacidade nova.

A configuração legada de produção (`aiAttendantEnabled=true` + 1 telefone) fica
**intocada** e registrada como `LEGACY PRODUCTION CONFIGURATION · PRE-EXISTING THIS GO`.

---

## Fora do core

- **Chatwoot**: não existe no código. O core não depende dele porque nunca foi ligado.
  Se entrar, entra atrás de `HumanInboxAdapter`.
- **MCP**: não é necessário. A Responses API chama nossas function tools direto. Ver
  `MCP-DECISION.md`.
- **n8n**: pode agendar e disparar. Nunca decide preço, pedido, desconto ou fidelidade.
