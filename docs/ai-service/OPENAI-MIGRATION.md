# Migração para OpenAI — superfície real e escopo

**Decisão (addendum §9):** OpenAI é o provedor do **novo runtime de atendimento ao
cliente**. Anthropic não é usado nele. Nenhuma dependência Anthropic nova.

**Ponto importante de escopo:** "Anthropic não é usado" vale para o **runtime de
atendimento**. O sistema tem outros usos de Anthropic que **não** fazem parte deste GO —
migrá-los sem necessidade seria reescrever funcionalidade estável do Bruno sem ganho.
Cada um está classificado abaixo.

---

## Superfície Anthropic — 5 arquivos, classificados

| Arquivo | Ocorr. | O que é | Classificação |
|---|---|---|---|
| `src/server/ai/attendant.service.ts` | 10 | **Atendente WhatsApp do cliente** | **MIGRATE** — é exatamente o runtime deste GO |
| `src/server/ai/chat.service.ts` | 26 | Chat interno do Bruno no `/chat`, com as 33 tools de admin | **UNRELATED** — outro produto, outro usuário, outra superfície de risco. Fora do escopo. |
| `src/server/ai/description.service.ts` | 6 | Geração one-shot de descrição comercial de produto no admin | **UNRELATED** — ferramenta de cadastro, não atendimento |
| `src/server/ai/wa-webhook.service.ts` | 1 | Só um **comentário** citando Anthropic no fluxo | **LEGACY-UNUSED** — atualizar o comentário |
| `src/app/api/public/whatsapp-webhook/route.ts` | 1 | Só um **comentário** | **LEGACY-UNUSED** — atualizar o comentário |
| `prisma/schema.prisma:1640` | 1 | Comentário em `ChatMessage.content`: "array de Anthropic.ContentBlock" | **UNRELATED** — descreve o formato do chat interno, que continua Anthropic |

**Superfície real de migração deste GO: 1 arquivo** (`attendant.service.ts`) + 2 comentários.

Se o Bruno quiser depois migrar `/chat` e as descrições para OpenAI, é um GO próprio, com
eval próprio — aquelas 33 tools de admin têm semântica de escrita e o custo de errar lá é
alterar preço/cancelar venda.

---

## Baseline da nova implementação

- SDK oficial `openai` (**não instalado hoje** — será adicionado).
- **Responses API** (`responses.create`) como baseline.
- **Function tools tipadas**, schema estrito, geradas a partir dos schemas Zod do gateway.
- **Structured Outputs** para o plano de resposta operacional (intent/risk/needsSupervisor/…),
  nunca "retorne um JSON válido" em texto livre.
- Fluxo: `OpenAI → Agent Tool Gateway → serviço de domínio → resultado autoritativo → OpenAI`.
  Nunca `OpenAI → banco`.

### Configuração de modelo

Sem modelo hardcoded espalhado. Três chaves explícitas:

```
OPENAI_PRIMARY_MODEL
OPENAI_SUPERVISOR_MODEL
OPENAI_SUMMARY_MODEL
```

A escolha final sai do eval set da Fase E (addendum §14), não de opinião.

### Ferramentas nativas da OpenAI

`web_search` e conhecimento do modelo **não são autoridade** para fato comercial da Casa
Roxa. Só nossas function tools. Não criar segunda fonte de verdade.

---

## `AiUsageLog` — o que falta

Modelo atual:

```prisma
model AiUsageLog {
  id, conversationId, model,
  inputTokens, outputTokens,
  cacheCreateTokens, cacheReadTokens,   // nomenclatura Anthropic
  estimatedCostUsd Decimal(10,6),
  createdAt
}
```

Faltam, de forma aditiva e nullable: `provider` (default `"anthropic"` preserva as 10
linhas históricas sem reinterpretar), `requestId`, `agentRunId`, `latencyMs`,
`pricingVersion`.

**Regra de honestidade de custo (addendum §18):** se a API não devolve preço, registrar o
**uso factual** e calcular custo à parte, por tabela de preços versionada. Nunca gravar
estimativa como se fosse fato cobrado — é a mesma regra que a auditoria de pagamentos já
impõe a `feeAmount`/`netAmount` (ver `project_auditoria_2026-08`, doc 191).

---

## Contrato de falha do provedor (addendum §17)

`timeout · rate limit · 5xx · resposta malformada · loop de tools · excesso de tool calls ·
estouro de contexto`

Invariante: **falha de provedor nunca vira resposta de negócio inventada.** Retry limitado
com backoff; esgotado, resposta segura ("não consegui confirmar isso agora, vou verificar")
e/ou handoff. Nunca preencher lacuna com plausibilidade.

---

## Bloqueio externo

```
EXTERNAL_CONFIGURATION_REQUIRED · OPENAI_API_KEY
```

Nenhum `.env` menciona OpenAI e o pacote não está instalado. O gateway de tools, os
guardrails determinísticos, o simulador e os testes de contrato **não dependem da chave** e
serão construídos e validados sem ela. O que fica bloqueado é só a execução de eval que
chame o modelo de verdade.
