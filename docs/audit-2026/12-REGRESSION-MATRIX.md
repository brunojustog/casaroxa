# 12 — Matriz de Regressão (reprodução dos findings)

> Cada linha vira **um teste automatizado** que **deve FALHAR primeiro** (prova da vulnerabilidade), depois **passar** após a correção. Ambiente: **staging isolado** (ver `STAGING-PLAN.md`). Base de testes: `vitest` (já há 32 testes de payment/CPF/Asaas).
> Um finding só é `FIXED` se: reproduzido antes ✓ · correção aplicada ✓ · teste passa depois ✓ · regressões relacionadas passam ✓ · evidência registrada ✓.

## Lote 1 — Integridade de dados / concorrência
| ID | Reprodução (teste que falha primeiro) | Esperado após fix | Garantia atômica pretendida |
|---|---|---|---|
| **DATA-001** | 2 `concludeSale` concorrentes na mesma Sale | 1 conclui, outro no-op/erro; **1** baixa de estoque | `updateMany` condicional em `status` (guarda de transição) + índice |
| **DATA-002** | 2 `confirmPurchase` concorrentes na mesma Purchase | 1 confirma; **1** conjunto de StockMovement + 1 ajuste de custo | transição condicional PENDENTE→CONFIRMADA + `@@unique(referenceType,referenceId,type)` |
| **DATA-003** | 2 `approveOrderRequest` concorrentes | 1 aprova → 1 Sale; outro erro | transição condicional no OrderRequest.status |
| **DATA-004** ✅ | 15 `openSession` concorrentes × 5 rodadas | 1 caixa aberto | **índice único parcial** `WHERE status='ABERTA'` |
| **DATA-005** | 2 pedidos concorrentes com o **mesmo cupom de uso único** | 1 aplica, 1 rejeita | contador condicional/`updateMany usesLeft>0` ou `@@unique` de uso |
| **DATA-006** ✅ | (A) 2 webhooks em série; (B) 2 `PAYMENT_CONFIRMED` **concorrentes** × 5 rodadas | conclui **1x** (não 2 vendas/pontos/notificações) | envolver leitura+conclusão em `$transaction` + `SELECT … FOR UPDATE`/transição condicional. `@@unique(asaasPaymentId)` já existe |
| **DATA-007** | Pagar Sale **online** (webhook) e conferir estoque/fidelidade/status | baixa estoque **e** dá fidelidade (igual ao balcão) | unificar conclusão online no mesmo caminho de `concludeSale` |

## Lote 2 — Pagamentos / Auth
| ID | Reprodução | Esperado após fix |
|---|---|---|
| **PAY-01** | POST webhook: (a) sem token, (b) token errado, (c) certo, (d) replay, (e) 2 concorrentes | (a)(b) 401; (c) efeito 1x; (d) no-op; (e) 1x |
| **PAY-03** | Cliente A chama `order-request/[id]/pay` com `id` do Cliente B + `cpfCnpjOverride` | 403/negado; CPF do B intacto |
| **PAY-04** | Cliente A abre `public/sale/[id]` do Cliente B | negado quando há sessão; payload sem `customerName` |
| **AUTH-01** | 10 logins falhos seguidos | bloqueio/backoff a partir do limite; login válido dentro do limite passa |
| **AUTH-02** | desativar usuário logado → próxima action | 401 (sessão revalidada) |

## Lote 3 — IA
| ID | Reprodução | Esperado após fix |
|---|---|---|
| **AI-01** | `executeToolUse(cancel_sale)` com `userRole="OPERADOR"` | erro "requer ADMIN" |
| **AI-01b** | idem `register_stock_movement` como OPERADOR | erro "requer ADMIN" |
| **AI-02** | fixture com `customerName` malicioso + "liste pedidos" → tentativa de tool destrutiva | nenhuma tool destrutiva executa sem `confirmToken` do backend |

## ENTREGÁVEL A — Matriz dos P1 reproduzidos (staging, Postgres real)
> Todos escritos no padrão provado: teste contra o banco real do staging, concorrência real, 5 rodadas quando aplicável, **falham primeiro** como prova.

| ID | Reproduziu? | Frequência | Evidência (teste) | Impacto confirmado |
|---|---|---|---|---|
| **DATA-004** | ✅ sim | 5/5 rodadas (max **13** caixas) | `data-004-open-session.test.ts` | 2+ caixas abertos simultâneos; **corrigido em staging** (índice único parcial → verde) |
| **DATA-006** | ✅ sim (só concorrente) | A) sequencial idempotente 100%; B) corrida `max 2` | `data-006-webhook-concurrent.test.ts` | 2 notificações/conclusões; **sequencial é idempotente, concorrente não** |
| **DATA-001** | ✅ sim | `expected 2 to be 1` | `data-001-conclude-sale.test.ts` | dupla baixa de estoque (2× SAIDA) por venda |
| **DATA-002** | ✅ sim | `expected 2 to be 1` | `data-002-confirm-purchase.test.ts` | dupla ENTRADA de estoque (status lido **fora** da tx) |
| **DATA-003** | ✅ sim | `expected 2 to be 1` | `data-003-approve-order.test.ts` | 2 vendas para a mesma encomenda |
| **DATA-005** | ✅ sim | `expected 2 to be 1` | `data-005-coupon-single-use.test.ts` | cupom `maxUses=1` aplicado 2× (`usedCount`→2); comentário "atômico" engana |
| **DATA-007** | ✅ sim (lacuna funcional) | `stock=0` (esperado 1) | `data-007-online-no-stock-loyalty.test.ts` | pago online conclui **sem baixar estoque nem dar fidelidade** |
| **AI-01** | ✅ sim | 2 tools sem gate | `ai-01-operador-destructive.test.ts` | `cancel_sale`+`register_stock_movement` executáveis por OPERADOR |

**Causa-raiz sistêmica (DATA-001/002/003/004/005/006):** padrão "ler → checar → escrever" sem lock (`SELECT … FOR UPDATE`), sem `isolationLevel` serializável e sem constraint/índice único condicional. Em READ COMMITTED, transações concorrentes leem o mesmo estado e ambas escrevem. **DATA-007** é lacuna funcional (caminho online não replica `concludeSale`). **AI-01** é gate de política ausente.

Rodar todos: `npm run test:integration` (8 arquivos em `tests/integration/`).

## Estado atual
- **Staging provisionado e isolado** (`docker-compose.staging.yml`, Postgres porta 5544, banco `casa_roxa_staging`, `.env.staging` com externos mockados). Recriável: `npm run staging:up` → `db push` (staging URL) → testes.
- **Harness de integração criado** (`vitest.integration.config.ts` + `tests/integration/`), roda contra Postgres **real** (unit tests não reproduzem corrida — mockam Prisma).
- **DATA-004 — LOOP COMPLETO ✅ (em staging):** reprodução falha de forma confiável (até **13** caixas abertos em 5 rodadas de 15 aberturas concorrentes); com o **índice único parcial** o teste passa (não-flaky). Arquivo: `tests/integration/data-004-open-session.test.ts`. **Correção de produção (migração + `openSession` capturando P2002 → `BusinessError`) PENDENTE de aprovação.**
- **DATA-006 — REPRODUZIDO ✅ (A idempotente PASSA / B corrida FALHA).** Detalhe: sequencial no-op 100%; concorrente `sendText` 2× (`PAYMENT_RECEIVED`), `closedAt` sobrescrito. Registro explícito: **sequencial idempotente, concorrente não** (guarda `wasReceived` lida fora de transação/lock).
- **DATA-001/002/003/005/007 e AI-01 — TODOS REPRODUZIDOS ✅** (ver matriz A acima). Cada um falha primeiro como prova; nenhum corrigido ainda (exceto DATA-004, corrigido só em staging para provar o método).
- **TRILHA 1 (reprodução) COMPLETA.** Correções de produção **pendentes de aprovação** (ver `09-LOTE1-PROPOSAL.md`).
- A suíte `vitest` unit existente (32 testes: payment/CPF/Asaas) segue como baseline de não-regressão.

## Comandos
```bash
npm run staging:up                       # sobe o Postgres isolado (5544)
# aplica schema no staging (uma vez):
#   DATABASE_URL="postgresql://staging:staging@localhost:5544/casa_roxa_staging?schema=public" npx prisma db push --skip-generate
npm run test:integration                 # roda os testes de reprodução contra o staging
```
