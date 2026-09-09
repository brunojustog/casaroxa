# 149 — PAY-13 + PAY-13a FIX · Stale online payment safety + atomic payment initiation (staging)

**Data:** 2026-09-09 · **Branch:** `fix/data-034-033` (sobre `f05cdb4`, doc 148) · **Base de produção:** runtime `51b2de3`, schema 57 · **Sem deploy.**
**Resultado:** PAY-13 = FIXED IN STAGING · PAY-13a = BLOCKED BY SCHEMA DESIGN (hard gate §17/§21, não implementado) · PAY-13b = OPEN (formalizado) · RC = NOT RECOMMENDED ainda (ver §33).

Documento autoritativo da caracterização: `148-PAY-13-STALE-PENDING-CHARGE-CHARACTERIZATION.md`.

## §1 Três valores (nunca misturados)

| Nome | Autoridade | Onde |
|---|---|---|
| `currentPayable` | `computeBasePayable(Sale atual)` = Σ itens − cupom, Decimal | `readCurrentPayableLocked` (Σ `SaleItem.totalPrice` sob `FOR UPDATE`) no webhook; `sale.totalRevenue − couponDiscount` no `initiate` e em `/vendas/[id]` |
| `localChargeAmount` | `OnlinePayment.value` (o que foi prometido ao provedor) | linha local |
| `providerEventAmount` | `payment.value` do evento validado (PAY-01 token fail-closed), quando numérico finito; senão ausente | payload do webhook |

Classificador puro: `classifyOnlineChargeAmounts` em `src/domain/payable.ts` (Decimal exato, sem `Number`, sem tolerância). Precedência `PROVIDER_AMOUNT_MISMATCH` > `STALE_HIGH`/`STALE_LOW`.

## §2 Contrato de auto-quitação segura

RECEIVED/CONFIRMED só conclui a Sale automaticamente se `localChargeAmount == currentPayable` **e**, quando o evento traz valor, `providerEventAmount == localChargeAmount`. Implementado em `handlePaymentWebhook`: claim da OnlinePayment (DATA-006) → `readCurrentPayableLocked` (lock da Sale, ordem OnlinePayment → Sale) → comparação **dentro da mesma transação** → `concludeSaleCore` (matched) ou nada (mismatch). Nenhuma leitura fora do lock decide conclusão (§8).

## §3–§5 Divergências (testes GREEN)

| Caso | local / base / evento | Resultado |
|---|---|---|
| STALE_HIGH | 100 / 70 / 100 (e 130 / 100 / 130 por remoção) | OnlinePayment RECEIVED + `paidAt` + `lastEventRaw` preservados; Sale ABERTA (`closedAt` null); estoque 0, fidelidade 0, SalePayment 0; 0 WhatsApp de sucesso; 1 push admin; `{ processed: true, amountMismatch: "STALE_HIGH" }` (ACK) |
| STALE_LOW | 100 / 130 / 100 | idem, `STALE_LOW` |
| PROVIDER_AMOUNT_MISMATCH | 100 / 100 / 90 e 100 / 100 / 110 | idem — nem local nem provedor assumidos corretos |
| Precedência | 100 / 70 / 90 | `PROVIDER_AMOUNT_MISMATCH` |
| Sem tolerância | 100,00 / 99,99 / 100 | `STALE_HIGH` |
| Evento sem `value` | 100 / 70 / — | `STALE_HIGH` (compara só local × base); 100 / 100 / — conclui |

## §6 Matched (canônico inalterado)

100 / 100 / 100 → CONCLUIDA 1×, `StockMovement SAIDA` 1×, `LoyaltyTransaction EARN` 1×, WhatsApp de sucesso 1×, push 0; replay ×3 + CONFIRMED depois → 0 duplicata. DATA-006 verde (fixture corrigida para cobrança = venda, ver §17).

## §7 PAY-10 (precedência preservada)

Sale CANCELADA + pagamento tardio (cobrança igual ou stale) → fato preservado, venda continua cancelada, 0 efeitos, **exceção PAY-10** (não PAY-13), ACK. Mecanismo: venda não ABERTA nunca entra na comparação; `concludeSaleCore` devolve `concluded=false` e o caminho PAY-10 segue idêntico. Suite `pay-10-late-payment` verde.

## §8 Lock / snapshot atômico

```
webhook tx:
  claim OnlinePayment (updateMany notIn [RECEIVED, CONFIRMED])   ← DATA-006
  → lockSaleForUpdate (SELECT … FOR UPDATE)                       ← ordem OnlinePayment → Sale (doc 146)
  → readCurrentPayableLocked (Σ itens − cupom)
  → classifyOnlineChargeAmounts
  → concludeSaleCore (matched)  |  nada (mismatch)
commit → efeitos pós-tx decididos pelo resultado
```
Sem ciclo com os editores (Sale → SaleItem/SalePayment) nem com `initiate` (sem tx). Estado impossível (cupom > itens) não derruba a transação: subtração crua → mismatch → exceção.

## §9 Exceção administrativa

Reutiliza o mecanismo aprovado de PAY-10: (a) **estado derivável durável** = `OnlinePayment ∈ {RECEIVED, CONFIRMED} ∧ Sale.status = ABERTA ∧ value ≠ basePayable` — visível em `/vendas/[id]` (banner vermelho) e no público ("em conferência"); (b) `console.warn [PAY-13]`; (c) push admin `sendPushToAllUsers` fora da tx com referências sem PII: `#número` da venda, `asaasPaymentId` no log, cobrança, valor atual, valor do provedor e tipo (`STALE_HIGH | STALE_LOW | PROVIDER_AMOUNT_MISMATCH`), `url /vendas/<id>`. O outbox (`OutboundNotification`) é canal WHATSAPP para clientes com `recipient` obrigatório — não há primitive durável de aviso a administrador; não foi criada (sem schema, sem mensagem direta nova fora do padrão PAY-10).

## §10 Idempotência da exceção

Regra: **1 notificação por OnlinePayment** — só o vencedor da claim (DATA-006) entra no ramo de comparação; replay do mesmo webhook, webhooks concorrentes ×3 e CONFIRMED após RECEIVED dão `count 0` → 0 push, 0 conclusão, 0 efeitos (testes §10). A exceção derivável permanece até decisão humana.

## §11 Estado do cliente

`/api/public/payments/by-id/{id}/status` devolve `underReview = recebido ∧ Sale ABERTA`. `PaymentClient` (polling e resposta do `initiate` com `code: "UNDER_REVIEW"`) renderiza "**Pagamento recebido. Seu pedido está em conferência.** … Não realize outro pagamento." — nunca "Pagamento confirmado". Cobrança obsoleta (`code: "STALE_CHARGE"`) renderiza "Cobrança desatualizada" sem QR/link e sem "tentar de novo". Sem schema (derivado de OnlinePayment + Sale + valores).

## §12 Admin `/vendas/[id]`

Compara `OnlinePayment.value` × `totalRevenue − couponDiscount` (Decimal). PENDING divergente → banner âmbar "Cobrança online desatualizada (PAY-13)" (não reutilizável); RECEIVED/CONFIRMED com venda ABERTA → banner vermelho "Exceção financeira — pagamento online recebido com valor divergente (PAY-13)"; matched → linha informativa como antes. PAY-10 (`lateAfterCancel`) inalterado.

## §13–§15 `initiate`

- **§13 matched PENDING**: reusa a mesma cobrança, `providerCalls = 0` (com QR salvo), idempotente.
- **§14 stale PENDING** (`value ≠ currentPayable`): `StaleChargeError` ("Esta cobrança foi gerada antes da última alteração do pedido e não pode mais ser utilizada…"), negado **antes** de qualquer chamada (nem PUT de `billingType`, nem refetch de QR), `providerCalls = 0`, QR antigo não devolvido. Rota pública responde 409 `code: STALE_CHARGE`.
- **§15 RECEIVED/CONFIRMED + Sale ABERTA**: `PaymentUnderReviewError` ("Pagamento recebido. Seu pedido está em conferência…"), `providerCalls = 0`; 409 `code: UNDER_REVIEW`. RECEIVED + CONCLUIDA continua devolvendo a cobrança paga (canônico).
- Cartão (`paySaleWithCreditCard`) passa por `initiateOnlinePayment` e pelo webhook → mesmos gates.

## §16 PAY-13b (OPEN, formalizado — não corrigido)

OnlinePayment terminal falha (OVERDUE / FAILED / CANCELLED) não pode ser reemitida: `saleId @unique` e o `initiate` devolve a linha antiga (teste "PAY-13b" documenta o comportamento inalterado). Não reutilizar/resetar a linha; não criar cobrança nova sem política de cancelamento/substituição no provedor (capacidade UNKNOWN pelo código, doc 148 §12). Operação: cobrança nova fora do sistema até PAY-13b.

## §17 PAY-13a — hard gate (schema 57)

Pergunta: *pode existir uma claim local durável e semanticamente válida ANTES da chamada HTTP ao provedor?* **Não.**

| Campo | Schema 57 | Antes do HTTP |
|---|---|---|
| `asaasPaymentId String @unique` | NOT NULL | desconhecido → exigiria ID fabricado/sentinela (§18 proíbe) |
| `asaasCustomerId String` | NOT NULL | conhecido (customer já existe) |
| `billingType`, `value`, `status` | NOT NULL | conhecidos |
| `dueDate DateTime` | NOT NULL | conhecido (TTL) |
| `invoiceUrl`, `pixPayload`, `pixQrCodeBase64` | nullable | ok |

Não há outra tabela com semântica de "intenção de cobrança" (o outbox é WHATSAPP/`recipient` obrigatório; `GuestCapability`/`RateLimitHit` são de outra natureza). Alternativas rejeitadas: mutex em memória, flag de processo, ID fake, `FOR UPDATE`/transação aberta durante o HTTP (§18), advisory lock de sessão (não durável: falha §21 — sucesso no provedor + falha local deixa zero evidência). **PAY-13a schema required = YES → STOP** (§21/§27). Teste `it.fails` RED preservado: ×2 concorrente → `providerCalls = 2` (documentado; `1` esperado).

**Menor alteração possível (desenho, sem migration):**
- `OnlinePayment.asaasPaymentId String?` (nullable) + índice único parcial `WHERE "asaasPaymentId" IS NOT NULL`;
- `OnlinePayment.initiationState` enum `CLAIMED | ACTIVE | ORPHAN_SUSPECT` (default `ACTIVE` para linhas históricas) + `claimedAt DateTime?`;
- fluxo: tx1 (lock Sale, recompute payable, `create` com `saleId`, `value`, `status PENDING`, `initiationState CLAIMED`, `asaasPaymentId null`) → commit → HTTP create → tx2 (`update` com identidade do provedor, `ACTIVE`); falha HTTP antes de criar → linha `CLAIMED` fica como evidência e o próximo `initiate` retoma a claim (mesma linha, `providerCalls` só se o provedor não foi contatado com sucesso); sucesso no provedor + falha local → linha `CLAIMED` sem `asaasPaymentId` **bloqueia** nova chamada e é marcada `ORPHAN_SUSPECT` para atenção administrativa (reconciliação via `externalReference = sale.id` no provedor);
- concorrência: segundo `initiate` encontra a linha `CLAIMED` (P2002 em `saleId` ou lock da Sale) → `providerCalls += 0`, devolve erro humano "cobrança em criação, tente em instantes" ou a linha canônica.
Requer GO próprio com migration; **não criado aqui**.

## §18–§22 PAY-13a — testes

Executados apenas os que não dependem da claim: sequencial ×2 → 1 chamada (GREEN); concorrente ×2 → RED `it.fails` (providerCalls 2). Falha do provedor após claim e sucesso-provedor/falha-local: **não testáveis sem schema** (não há claim). Registrados como pendências do GO de schema.

## §23 Edição × iniciação (após o fix)

×5 `Promise.all`: cobrança nasce com 70 (edição antes) ou 100 (stale desde o nascimento — `initiate` lê fora do lock). Se stale: `initiate` seguinte NEGA (`StaleChargeError`), webhook de 100 → `STALE_HIGH`, Sale ABERTA; se 70: webhook de 70 conclui. Invariante verificada em todas as rodadas: **nunca CONCLUIDA com `value ≠ base`**. Aviso visível (admin banner; público "cobrança desatualizada"). P2 cancel/recreate permanece futuro (PAY-13b).

## §24 Edição × webhook (após o fix)

×5 `Promise.all`: serialização preservada pelo `FOR UPDATE` da Sale — ou a edição é negada ("não pode ser editada") e a venda conclui a 100 (matched), ou a edição passa (70) e o webhook cai em `STALE_HIGH` com exceção (ABERTA). **Conclusão com valor errado = impossível** (asserção explícita em todas as rodadas).

## §25–§26 Fronteiras

- DATA-033/034: cap manual inalterado (pagamento manual 100 sobre 70 negado; webhook stale não cria `SalePayment`; suites `data-033-*`/`data-034-*` verdes).
- PAY-11 (downgrade de RECEIVED por evento posterior), PAY-12 (cancelar venda paga online), DATA-030 (online fora do caixa): **delta 0**, OPEN.
- DATA-033-R não iniciada. Provedor real: 0 chamadas (mock em testes; browser com fixtures diretas no banco).

## §27 Schema gate

PAY-13: runtime-only ✔ (schema 0, migrations 0). PAY-13a: schema required = YES (§17) — desenho acima, sem migration.

## §28 RED → GREEN

`tests/integration/pay-13-stale-pending-charge.test.ts` reescrita: **24 passed · 1 expected fail** (PAY-13a). Cobre: criação (100 = 100), edição permitida com PENDING, STALE_HIGH (×2 formas), STALE_LOW, PROVIDER_AMOUNT_MISMATCH (90/110), precedência, sem tolerância (99,99), evento sem `value`, matched exactly-once + replay/CONFIRMED, PAY-10 cancelada (igual e stale), idempotência (replay ×3 + CONFIRMED; concorrente ×3), initiate matched/stale (PIX e troca para cartão)/em conferência/recebido+concluída, PAY-13b OVERDUE, PAY-13a sequencial + RED concorrente, edição×initiate ×5, edição×webhook ×5, DATA-033 cap. Unit `payable.test.ts` +3 (classificador). O `it.fails` do doc 148 foi promovido (STALE_HIGH gera exceção).

## §29–§30 Regressões e suíte completa

| Gate | Resultado |
|---|---|
| Regressões alvo (32 arquivos: PAY-13, PAY-10, DATA-006/007/013/018/019/033/033a/034, F1.0/1.1/1.2 (DATA-031/032), DATA-001/003/009/010a, R1, submissão/SalesEvent idempotência, UX-KDS-01/02, OPORD, B3.1, /hoje, /pedidos, RBAC) | **269 passed · 1 expected fail (270)** — execução limpa 12:12Z |
| Unit | 14 arquivos · **132 passed** (inclui classificador PAY-13 +3) |
| Components | 8 arquivos · **46 passed** |
| Security (inclui PAY-01 com fixture 50 = 50) | 22 arquivos · **189 passed** |
| tsc | **0** |
| lint | **0** (No ESLint warnings or errors) |
| npm audit | **2 vulnerabilidades em deps de produção (1 critical, 1 high)**: `next` ≤ 15.5.23 — GHSA-p293-qw3h-jr36 (RCE em servidores Windows) e GHSA-2xp9-vwfh-vxw4 (RCE na Image Optimization com AVIF); `sharp` < 0.35.4 — GHSA-rgj7-g3m4-5g8c (libheif). Advisories publicados depois do RC 146 (ontem: 0); `package-lock.json` inalterado desde 2026-09-08 17:38 −03. **Não corrigido neste GO** (upgrade de dependência = GO próprio); registrado como blocker de RC |
| Suíte de integração completa | 1ª execução limpa (12:13:55Z): 53/54 — `rc-submission-idempotency` "mixed cart future" assume 0 Sale global e a ordem de arquivos do vitest (por duração em cache) mudou com a nova suíte → corrigido com `clearOrders()` no `beforeAll` (independência de ordem). 2ª execução: `opsext-02-sending-before-io` falhou por contenção (git commit concorrente); passou isolado. **Execução final 12:19:26Z–12:20:33Z: 54 passed (54) · 414 passed · 1 expected fail (415) — sem waiver** |

## §31 Browser (staging, dev server do worktree na porta 3100, fixtures diretas no banco, 0 Asaas)

| Estado | Público `/checkout/pagamento/<id>` | Admin `/vendas/<id>` |
|---|---|---|
| A matched PENDING (100/100) | QR/copia-e-cola da cobrança existente, "Aguardando confirmação…" | "Pagamento online: PENDING · R$ 100,00 via PIX" |
| B stale PENDING (100/70) | "Cobrança desatualizada — Esta cobrança foi gerada antes da última alteração do pedido e não pode mais ser utilizada…" (sem QR, sem retry) | banner âmbar "Cobrança online desatualizada (PAY-13)" com R$ 100,00 × R$ 70,00 |
| C RECEIVED + ABERTA (100/70) | "Pagamento recebido. Seu pedido está em conferência. … Não realize outro pagamento." | banner vermelho "Exceção financeira — pagamento online recebido com valor divergente (PAY-13)", venda Aberta, Restante R$ 70,00 |
| D RECEIVED + CONCLUIDA (100/100) | "Pagamento confirmado! … Já estamos preparando seu pedido." (canônico) | "Pagamento online: RECEIVED · R$ 100,00 via PIX · recebido em …" |

Fixtures removidas ao final; sessão de cliente e JWT de admin destruídos.

## §32 Manifesto de runtime

| Arquivo | Mudança |
|---|---|
| `src/domain/payable.ts` | `classifyOnlineChargeAmounts`, tipos `OnlineChargeMismatch(Type)` |
| `src/server/services/sales.service.ts` | `lockSaleForUpdate` exportado; `readCurrentPayableLocked` |
| `src/server/services/payment.service.ts` | `StaleChargeError`, `PaymentUnderReviewError`, mensagens; gates §14/§15 no `initiate` (antes de qualquer chamada); webhook: lock + comparação na tx, `amountMismatch`, exceção PAY-13 pós-tx |
| `src/app/api/public/payments/initiate/route.ts` | 409 com `code` STALE_CHARGE / UNDER_REVIEW |
| `src/app/api/public/payments/by-id/[paymentId]/status/route.ts` | `underReview` |
| `src/components/public/checkout/PaymentClient.tsx` | estados `underReview` / `staleCharge` |
| `src/app/(app)/vendas/[id]/page.tsx` | banners PAY-13 (Decimal) |

Schema 0 · migrations 0 · mutações em produção 0 · chamadas ao provedor real 0.

## §33 Veredito

- **PAY-13 = FIXED IN STAGING** (contrato §2 + UI + initiate).
- **PAY-13a = BLOCKED BY SCHEMA DESIGN** (§17; desenho mínimo registrado; RED preservado).
- **PAY-13b = OPEN** (formalizado §16).
- **RC recommended = NÃO ainda**: (1) o GO pediu PAY-13 + PAY-13a juntos e PAY-13a exige decisão de schema; (2) `npm audit` passou a reportar 2 advisories em dependências de produção (`next` critical, `sharp` high — §29) publicados depois do RC 146, com lockfile inalterado — um RC novo herdaria o aviso e precisa de decisão de upgrade (GO de dependências) antes ou junto. Opções para o próximo GO: (a) RC só de PAY-13 (runtime-only, pronto) + decisão sobre o audit, e PAY-13a em GO de schema separado; (b) GO de schema PAY-13a (+ PAY-13b na mesma migration, se desejado) e RC conjunto.
