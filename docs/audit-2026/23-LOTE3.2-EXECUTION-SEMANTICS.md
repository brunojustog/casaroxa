# 23 — LOTE 3.2 — Execution semantics das tools destrutivas (staging) — NÃO deployado

> Refina a política de estado do LOTE 3.1: em vez de "todo `{ok:false}` → FAILED", a decisão passa a depender da **classe de execução** de cada tool. Escopo fechado. **AI-03/AI-05 não entram.** Banco = staging (5544). **Sem deploy.**
>
> Gates: security **14 arquivos/59** · integração 10/10 · unit 32/32 · tsc 0 · lint 0.

## A. Matriz das 10 tools destrutivas

| tool | classe | mecanismo (auditado) |
|---|---|---|
| `cancel_sale` | **TRANSACTIONAL_DB** | `cancelSale` em `$transaction` (reverte estoque com AJUSTE) |
| `register_stock_movement` | **TRANSACTIONAL_DB** | `stockMovement.create` (escrita atômica) |
| `update_product_price` | **TRANSACTIONAL_DB** | `setProductSalePrice` em `$transaction` + cascata p/ combos |
| `update_combo_price` | **TRANSACTIONAL_DB** | `$transaction` + cascata |
| `update_ingredient_cost` | **TRANSACTIONAL_DB** | `updateIngredient` em `$transaction` + cascata de custo (fichas/produtos/combos) |
| `set_product_active` | **IDEMPOTENT** | flag `active` — reaplicar = no-op |
| `set_combo_active` | **IDEMPOTENT** | flag `active` |
| `set_ingredient_active` | **IDEMPOTENT** | flag `active` |
| `send_whatsapp_message` | **EXTERNAL_SIDE_EFFECT** | HTTP WuzAPI; **sem try/catch** no tool → um throw/timeout propaga |
| `draw_raffle` | **UNKNOWN / NON_IDEMPOTENT** | pick **aleatório** irreversível (`$transaction`) **+ WhatsApp** ao ganhador (fire-and-forget, fora da tx) |

Mapa em `src/server/ai/tool-execution-semantics.ts`. Tool desconhecida → `UNKNOWN` (default seguro).

## B. Execution semantics de cada uma

- **TRANSACTIONAL_DB / IDEMPOTENT** — o único efeito é no banco, dentro de `$transaction` (ou escrita atômica). Uma falha faz **rollback → nenhum efeito persiste**. Reaplicar as IDEMPOTENT é no-op.
- **EXTERNAL_SIDE_EFFECT** (`send_whatsapp_message`) — chama a WuzAPI. Não tem try/catch: um erro/timeout **propaga** (throw). Um `{ok:false}` (status FAILED/SKIPPED) **não prova** que nada saiu (o gateway pode ter enviado antes de responder erro). Resultado ambíguo por natureza.
- **UNKNOWN** (`draw_raffle`) — dois efeitos: escolhe um ganhador **aleatório e irreversível** (transacional) e depois **notifica por WhatsApp** (fora da tx). É **não-idempotente** (reexecutar sorteia outro ganhador). Tratada de forma conservadora.

## C. Política de erro (decisão de estado)

`failureStatusFor(toolName, kind)` — `kind` = `soft` (`{ok:false}`, capturado pela tool) ou `thrown` (escapou):

| classe \ falha | `soft` (`{ok:false}`) | `thrown` (throw/timeout) |
|---|---|---|
| TRANSACTIONAL_DB | **FAILED** (rollback comprovado) | **NEEDS_REVIEW** |
| IDEMPOTENT | **FAILED** | **NEEDS_REVIEW** |
| EXTERNAL_SIDE_EFFECT | **NEEDS_REVIEW** | **NEEDS_REVIEW** |
| UNKNOWN | **NEEDS_REVIEW** | **NEEDS_REVIEW** |

Regra central: **`{ok:false}` só vira `FAILED` quando há rollback comprovado** (classes de banco). Para efeito externo ou ambíguo, **qualquer** falha (soft ou throw) → **`NEEDS_REVIEW`**. `throw`/timeout → **sempre `NEEDS_REVIEW`** (o efeito pode ter ocorrido antes do erro).

Implementação: `executeChatTool` sinaliza `{ok:false}` como `ToolSoftFailure` (kind=`soft`); um throw escapado chega como erro comum (kind=`thrown`). O `catch` do `approveAction` mapeia via `failureStatusFor`.

## D. Política de retry

**Nunca há retry automático de tool destrutiva.** `FAILED` e `NEEDS_REVIEW` são estados terminais do ponto de vista automático: nenhum cron/rotina reexecuta. Só uma **nova proposta** (com nova aprovação humana) roda de novo. `NEEDS_REVIEW` sinaliza "um humano precisa olhar" — nunca é reprocessada nem regride para `PENDING`.

## E. Testes

`tests/security/ai-02-execution-semantics.test.ts` (9, Postgres real):
- **matriz**: as 10 tools classificadas conforme a auditoria; desconhecida → UNKNOWN;
- **failureStatusFor**: throw sempre NEEDS_REVIEW; soft depende da classe;
- **1) externo + timeout (throw)** → NEEDS_REVIEW;
- **1b) externo `{ok:false}`** (envio FAILED) → NEEDS_REVIEW (não FAILED);
- **2) DB transacional com rollback** (`{ok:false}`) → FAILED;
- **2b) UNKNOWN (draw_raffle) `{ok:false}`** → NEEDS_REVIEW (conservador);
- **3) NEEDS_REVIEW nunca volta a PENDING** (expire/sweep não regridem);
- **4) nenhuma NEEDS_REVIEW é reexecutada** (approve nega; efeito não ocorre);
- **5) EXECUTING abandonada → sweep → NEEDS_REVIEW** (sem reexecutar).

Os 21 testes AI-02 anteriores seguem verdes. Suítes: **security 14/59 · integração 10/10 · unit 32/32 · tsc 0 · lint 0.**

## F. Cron / sweep — frequência

- `sweepStuckExecuting` usa `EXECUTING_STUCK_MINUTES` (default **5 min**). Roda no cron `/api/cron/expire-ai-actions` **junto** da expiração de PENDING.
- **Frequência real é config de crontab (servidor), não de código.** O cron legado estava em `0 * * * *` (1×/hora) — **incompatível** com TTL 10 min + threshold 5 min. **Requisito de deploy:** reagendar para **`*/5 * * * *`** (a cada 5 min), casando com o threshold. Assim uma `EXECUTING` abandonada é marcada `NEEDS_REVIEW` em ≤ ~10 min, e PENDING vencidas expiram em ≤ 5 min do TTL.
- O cron está fora do caminho crítico de login/pagamento; guardado por `CRON_TOKEN`; idempotente.

## G. Riscos residuais

- **`draw_raffle` conservador:** até um `{ok:false}` benigno ("prêmios já sorteados") vira `NEEDS_REVIEW` — leve ruído, escolhido a favor da segurança (efeito irreversível + leg externo). Se incomodar, dá pra refinar por sub-status no futuro.
- **`send_whatsapp` SKIPPED:** hoje um SKIP de config (nada enviado) também vira `NEEDS_REVIEW`. Poderíamos distinguir SKIPPED (seguro) de FAILED (ambíguo) — não feito para manter a política simples e conservadora.
- **Classificação é estática:** se uma tool passar a fazer I/O externo, é preciso reclassificá-la aqui. O default `UNKNOWN` protege tools novas/omissas.
- **Sweep depende do crontab** ser reagendado a `*/5` no deploy — item de runbook, não de código.
- **AI-03 / AI-05** seguem OPEN. **Deploy pendente** de aprovação (duas migrações aditivas do LOTE 3 + reagendar o cron).
