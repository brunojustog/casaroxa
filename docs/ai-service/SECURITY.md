# Achados de segurança — atendimento por IA

**Data:** 2026-09-21 · Todos descobertos por inspeção de código + leitura somente-leitura
de produção. **Nenhuma correção aplicada em produção** (GO em modo READ ONLY).

---

## AI-SAFE-001 · Gate de rollout é *fail-open* — **CRITICAL**

**Onde:** `src/server/ai/attendant.service.ts`, gate do modo teste.

```ts
const testPhones = (settings.aiAttendantTestPhones ?? "")
  .split(/[,;\s]+/).map(p => p.replace(/\D/g, "")).filter(p => p.length >= 10);
if (
  testPhones.length > 0 &&                       // <-- aqui
  !testPhones.some(p => phone.endsWith(p) || p.endsWith(phone))
) {
  return { action: "stored_not_in_test" };
}
```

**Defeito:** a restrição só existe enquanto a lista estiver preenchida. Lista vazia →
`testPhones.length > 0` é falso → a condição inteira é falsa → **não há return** → a IA
responde **todos os contatos**.

**Estado em produção (21/09, observado, não alterado):**

```
aiAttendantEnabled   = true
aiAttendantTestPhones = "5514996632710"   (1 número — o do Bruno)
```

A única coisa separando a IA de responder as 198 conversas é esse campo não estar em
branco. O gesto intuitivo de "limpar o campo pra desligar o teste" **liga para todos**.

**Operacional, enquanto não houver correção deployada:** não esvaziar
`aiAttendantTestPhones`. Para desligar, usar `aiAttendantEnabled = false`.

**Correção (local/staging):** modo de rollout explícito, fail-closed.

```
modo ausente / desconhecido / malformado / null  → OFF
TEST_ALLOWLIST + allowlist vazia                 → ZERO destinatários
```

Nunca `allowlist vazia → todos`.

---

## AI-SAFE-002 · Produtos ocultos vazam para a oferta — **HIGH**

**Onde:** `attendant.service.ts`, `buildLiveContext()`.

```ts
prisma.product.findMany({
  where: { active: true, salePrice: { gt: 0 } },   // <-- sem showInMenu
  select: { name, category, salePrice, ..., showInMenu, ... },
})
```

O campo `showInMenu` é **selecionado mas nunca usado**. Todo produto ativo com preço entra
no prompt como ofertável.

**Medido em produção (21/09):**

| | |
|---|---|
| produtos no prompt da IA | **233** |
| públicos de verdade (`showInMenu=true`) | **85** |
| **vazam** | **148** |

64% do que a IA enxerga não está à venda. Entre os vazamentos:

- os 8 SKUs de **Coxa** ocultos — inclusive a **Coxa Recheada**, que o MASTER GO §57 proíbe
  nominalmente de ser oferecida;
- **cachaça** (Pura Prata 500ml, Boazinha 600ml, Cabaré Amburana 700ml) — bebida alcoólica;
- itens de uso interno ("Arroz" a R$ 4,90, "Banha de Porco (pote)").

**Por que aconteceu:** o catálogo é montado por query própria do atendente em vez de passar
por `getPublicMenu()`, que já aplica `showInMenu: true, active: true`.

**Correção (local/staging):** o agente não consulta `Product` diretamente. Toda busca de
catálogo passa por tool construída sobre `getPublicMenu()`. O contrato de merchandising
vira **estrutural** — o produto oculto não existe para o agente — em vez de uma instrução
de prompt que o modelo pode ignorar.

**Severidade real hoje:** latente. O AI-SAFE-001 mantém o alcance em 1 número. Os dois
juntos é que são perigosos: basta o campo esvaziar para 148 produtos indevidos ficarem
ofertáveis a 198 contatos.

---

## AI-SAFE-003 · Backlog dispara em massa ao ligar — **CRITICAL (blocker de rollout)**

**Fato:** 1 640 mensagens `USER` acumuladas em 198 conversas, das quais só 10 receberam
resposta. O atendente responde no fluxo do webhook; mas qualquer reprocessamento de
backlog, replay de `WaWebhookEvent` pendente ou worker que varra mensagens não respondidas
geraria resposta retroativa em massa.

**Invariante a provar antes de qualquer ligamento:**

```
ligar o agente agora
→ NÃO gera resposta para mensagem histórica
```

**Mecanismo:** marca d'água de ativação — as mensagens elegíveis são só as com
`receivedAt > activationWatermark`, gravado no momento em que o modo de rollout muda.
Mensagem anterior à marca nunca é elegível, mesmo que reprocessada.

**Teste exigido:** com as 198 conversas e 1 640 mensagens carregadas em staging, ligar o
agente e provar **0 envios**.

---

## AI-SAFE-004 · Tools de admin não podem alcançar o agente de cliente — **HIGH (preventivo)**

`tools.ts` + `tools.write.ts` expõem 33 tools com autoridade de administrador:
`list_customers`, `get_customer`, `update_product_price`, `cancel_sale`,
`register_stock_movement`, `draw_raffle`, `send_whatsapp_message`, custo e CMV.

Hoje o atendente **não** as usa (decisão correta e documentada no cabeçalho do arquivo).
O risco é de regressão: ao migrar o atendente para tool-calling, é tentador reaproveitar o
gateway existente.

**Invariante:** o agente de cliente tem **registro de tools próprio e disjunto**. Nenhuma
tool de `tools.ts`/`tools.write.ts` é alcançável a partir dele. Teste de segurança deve
provar a interseção vazia entre os dois registros.

---

## Resumo

| Id | Severidade | Estado | Corrigível neste GO |
|---|---|---|---|
| AI-SAFE-001 | CRITICAL | ativo em produção, latente | código local/staging; deploy exige GO próprio |
| AI-SAFE-002 | HIGH | ativo em produção, latente | idem |
| AI-SAFE-003 | CRITICAL | risco no ligamento | sim — invariante + teste |
| AI-SAFE-004 | HIGH | preventivo | sim — desenho + teste |

**Produção não foi alterada por nenhum destes achados.** Escritas em produção neste GO: 0.

---

## AI-SAFE-002 · FECHADO (2026-09-21, Fase C)

**Correção estrutural**, não instrução de prompt.

Uma constante compartilhada (`PUBLICAMENTE_A_VENDA`) passou a ser a única definição de
"à venda". O site e o agente importam a mesma. O `buildLiveContext()` legado, que usava
`{ active: true, salePrice: { gt: 0 } }`, agora usa a constante — defesa em profundidade
antes mesmo da Fase D trocar o runtime.

As 7 tools de cliente carregam a autoridade **no `where`**, antes de formar a resposta.
Nenhuma busca tudo e filtra depois: filtrar depois deixa o dado oculto passar pela memória
do processo, e um `select` esquecido vira vazamento.

Provado por 23 testes que atacam a fronteira por id, slug, nome exato, nome parcial, caixa
e acento — mais a prova de que merchandising é **vivo**: publicar → aparece, despublicar →
some, na mesma execução. Não há snapshot nem cache.

| | antes | depois |
|---|---|---|
| produtos no contexto da IA | 233 | 85 |
| ocultos vazando | **148** | **0** |

Aberto: a arquitetura alvo continua sendo tirar o catálogo do prompt (Fase D). Fase C
fecha o vazamento; Fase D muda o grounding.
