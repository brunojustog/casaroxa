# 194 — PAYABLE CANONICALIZATION (R1 / PAY-13) — desconto explícito + fonte única de verdade

**Data:** 2026-09-11 · **Branch:** `fix/data-034-033` · **Base:** `1d2a44a` (doc 193) · **Produção:** runtime `2d11f5c`, schema **61** (read-only; R1/schema62 STAGING-only) · **Escopo:** characterization + correção mínima em **STAGING**. NÃO RC/migration/deploy/prod.

## §1 Natural canary precheck
**Não re-executado ao vivo neste GO** — não há credencial de produção nem acesso SSH ao host no worktree/sessão (mesma limitação registrada no doc 193 §29). Estado conhecido (pré-GO, inalterado desde o deploy schema61): reconciliação `origin=LIVE` = **0** (41 BACKFILL), PAY-13a natural = **0**, PAY-13b1 natural (`OnlinePaymentOperation` UPDATE_VALUE) = **0**. Nenhum canário natural registrado. A re-verificação ao vivo exige o acesso operacional a prod, indisponível aqui — declarado explicitamente, não fabricado. Staging pg `casa-roxa-staging-pg` up (localhost:5544).

## §2 Fórmulas exatas (do código atual)
| valor | fórmula | função | arquivo |
|---|---|---|---|
| `totalRevenue` | Σ `SaleItem.totalPrice` (BRUTO) | `recomputeSaleTotals` | `sales.service.ts:359` |
| `couponDiscount` | persistido (checkout público); contado 1× | coluna `Sale.couponDiscount` | `schema.prisma:1672` |
| `explicitDiscount` | **input TRANSITÓRIO da conclusão MANUAL — NÃO persistido** | arg de `completeSaleManually`/`assertSaleSettledForCompletion` | `sales.service.ts:1078,1022` |
| `basePayable` | `totalRevenue − couponDiscount` | `computeBasePayable` | `domain/payable.ts:24` |
| `settlementTarget` | `basePayable − explicitDiscount` | `computeSettlementTarget` | `domain/payable.ts:34` |
| `totalPaid` | Σ `SalePayment.amount` (cache) | `recomputeSaleTotals` | `sales.service.ts:373` |
| `currentPayable` | `basePayable − Σ SalePayment.amount` = `computeRemaining` | `readCurrentPayableLocked`/`readPayableState` | `sales.service.ts:442,460` |

## §3 Contrato DATA-033/034 — definição deliberada (equivalência provada, sem mudança silenciosa)
O contrato do GO (`settlementTarget = basePayable − explicitDiscount`; `currentPayable = settlementTarget − totalPaid`) **é** a semântica do código — **com uma distinção arquitetural persistida vs transitória que NÃO pode ser mudada sem schema (§16):**
- `explicitDiscount` **não é uma coluna da Sale**. É a decisão do operador no momento da conclusão MANUAL (PDV/`/vendas/[id]` → `completeSaleManually` → `assertSaleSettledForCompletion` → `computeSettlementTarget`). `domain/payable.ts:8-9` documenta: *"decisão do PDV na conclusão; NÃO é persistida"*.
- Logo `explicitDiscount` **nunca é visível a nenhum fluxo online** (initiate/webhook/PAY-13b1 não o recebem nem o leem). **No contexto online, `settlementTarget ≡ basePayable`** e `currentPayable = basePayable − Σ recebidos`.
- Isso é consistente com DATA-034 (`payable.ts:4-13`): o devido NUNCA deriva de `totalPaid`/`totalDiscount`; cupom (persistido) é honrado; desconto explícito é cortesia de fechamento.

## §4 Explicit-discount RED — **NÃO REACHABLE** (não é defeito de fórmula; é capacidade ausente)
Cenário do GO: revenue 100, coupon 0, explicitDiscount 10, paid 0 → GO espera `90` nos três fluxos online.
**Prova (test `pay-13-explicit-discount-canonical` §4):** os três fluxos online produzem **100**, não 90 — porque o desconto explícito de 10 **não existe no estado persistido**. `100` é o `basePayable` correto. Para o online cobrar 90 seria preciso **persistir** o desconto e propagá-lo (schema + feature) → proibido por §16 (schema delta 0) e §3/§14 (não mudar conceito nem inventar). Portanto **NÃO é RED de fórmula** — é a ausência de "desconto explícito em venda paga online".
- webhook: provider **100** == currentPayable → aceito (CONCLUIDA, provider SP, totalPaid 100). provider **90** ≠ 100 → mismatch, 0 provider SP, ABERTA.
- conclusão MANUAL com `explicitDiscount 10` numa venda não paga → recusada ("faltam 90"); após colher 90, conclui (cortesia) e `totalPaid` fica **90** (desconto não vira pagamento).

> **FINDING PAY-13-EXPLICIT-DISCOUNT-ONLINE (NEEDS BUSINESS DECISION):** hoje é impossível dar desconto explícito numa venda paga online — o online cobra o `basePayable` cheio. Fechar esse gap exige persistir `explicitDiscount` na Sale e propagá-lo a initiate/webhook/PAY-13b1 (schema change + feature) → **GO futuro dedicado**. NÃO implementado aqui.

## §5 Coupon + explicit
`pay-13-explicit-discount-canonical` §5: revenue 100, coupon 20 → `basePayable` 80; paid 0 → online **80** (cupom honrado); +manual 30 → online **50**. O `settlementTarget` com explicit 10 = 70 só existe no gate de conclusão manual — não no online.

## §6 Manual + explicit + provider (remanescente REAL)
`pay-13-explicit-discount-canonical` §6: revenue 100 (sem cupom), manual 40 → remaining **60** (não 50 — sem termo de desconto online). provider **60** → aceito, totalPaid 100, CONCLUIDA. provider **50** ≠ 60 → mismatch, 0 provider SP, ABERTA. (O `50` do GO pressupõe o desconto honrado online, que não existe — ver §4.)

## §7 Não manter duas fórmulas de payable — CONSOLIDADO
Antes: `readCurrentPayableLocked`/`readPayableState` usavam `basePayable − Σ SalePayment.amount` (facts) e o inline de `initiateSalePayment` usava `basePayable − Sale.totalPaid` (cache), cada um com `.minus(...)` próprio. **Correção mínima:** os três agora passam pelo MESMO helper puro **`computeRemaining`** (`domain/payable.ts:45`), que já era usado por `readPayableState`. **Uma única fórmula**, reutilizando abstração existente e correta (§9 — sem nova abstração). Zero mudança de comportamento (`computeRemaining` faz exatamente `basePayable.minus(currentPaid)`).
- Necessidade arquitetural comprovada da leitura do inline (cache, fora de lock): é uma pré-checagem **fail-early sem lock e sem I/O**; o valor AUTORITATIVO da cobrança é sempre relido sob lock a partir dos FACTS em `readCurrentPayableLocked` (TX1 `:461`). O inline compartilha a FÓRMULA, não a fonte — e a fonte-cache é provada consistente (§8).

## §8 `Sale.totalPaid` cache vs facts — CONSISTÊNCIA PROVADA
**Sim, `Sale.totalPaid` é sempre transacionalmente consistente com Σ `SalePayment.amount`.** Prova por enumeração:
- `recomputeSaleTotals` (`sales.service.ts:373`) é o **ÚNICO writer** de `Sale.totalPaid` (grep de `totalPaid:` em payload de escrita → só ali) e define `totalPaid = Σ SalePayment.amount` exato.
- Existem **exatamente 3** mutadores de `SalePayment`: `addSalePayment.create` (`:669`), `removeSalePayment.delete` (`:726`), `ensureProviderSalePayment.create` (`:852`). **Cada um** chama `recomputeSaleTotals` na MESMA transação (`:683`, `:727`, `:957`).
- `cancelSaleCore` preserva SalePayments (não deleta); `reopenSale` não toca pagamentos. Logo cache == facts em todo commit.
- Consequência: mesmo a pré-checagem do inline (cache) é segura; a validação de settlement do provedor já usa FACTS sob lock nos três fluxos (initiate `:461`, webhook `:1218`, PAY-13b1 `:109`).

## §9 Helper canônico locked — REUTILIZADO
`readCurrentPayableLocked` já retorna o valor devido sob lock; `readPayableState` expõe `{status, basePayable, currentPaid, remaining, ...}`. Ambos derivam `remaining/currentPayable` de `computeRemaining`. Não foi criada abstração nova — a existente (correta) passou a ser a única fonte da fórmula.

## §10 PAY-13 mismatch snapshot
`ensureProviderMismatchCase(expected = cur.currentPayable)` (`payment.service.ts:1236`). Como no online `settlementTarget ≡ basePayable`, `expected = basePayable − preReceiptPaid = currentPayable` — exatamente `settlementTarget − preReceiptTotalPaid`. Correto (doc 193 §17). A ressalva "quando há desconto explícito" nunca se aplica online (desconto não persistido).

## §11 PAY-13a
Nova cobrança após pagamentos locais usa `readCurrentPayableLocked` (TX1 `:461`) → cobra o remanescente. `pay-13-explicit-discount-canonical` §6 prova remaining 60 após manual 40 (revenue 100). Nunca cobra sobre valor já pago; nega ≤0 (`:462`).

## §12 PAY-13b1
`claimUpdateValueOperation` (`payment-operation.service.ts:109`) relê `readCurrentPayableLocked` sob lock e grava `targetValue = cur.currentPayable` (`:128`) → alvo = remanescente. Journal/idempotência (índice parcial de operação não-terminal) preservados.

## §13 Zero-remaining
`pay-13-explicit-discount-canonical` §13: manual 100 quita → currentPayable **0**; recibo do provedor de 100 → mismatch (100 > 0), 0 provider SP, totalPaid fica 100. Fail-closed (não é settlement normal).

## §14 Negative remaining
`computeRemaining` **não faz floor** (doc do helper: "pode ser ≤ 0 em vendas históricas sobrepagadas — só leitura"). Semântica já aceita de DATA-033/034 — **não inventada aqui**: currentPayable pode ser negativo na leitura; os callers negam ação — initiate `preValue/value ≤ 0 → BusinessError` (`:436/:462`); webhook `classifyOnlineChargeAmounts` → localCharge > currentPayable(≤0) → STALE_HIGH → mismatch/sem recibo; PAY-13b1 exige status ABERTA + value ≠ target. `pay-13-explicit-discount-canonical` §14 prova currentPayable = −20 num histórico sobrepago (120/100), leitura apenas.

## §15 Race regression
Coberto por DATA-006 (webhook concorrente ×20 → 1 conclusão) e r1-online-receipt (add/remove manual ∥ webhook) — todos green sob a fórmula canônica. Sem aceitação de payable stale, sem double normal receipt, sem deadlock (ordem de lock OnlinePayment→Sale preservada).

## §16 Schema/migration delta
`git status -- prisma/` **vazio**. Nenhuma migration. Só 2 arquivos de serviço (routing `computeRemaining`) + 1 teste novo. **schema delta = 0 / migration delta = 0.**

## §17/§18 Gates — ALL GREEN
| Gate | Resultado |
|---|---|
| targeted (12 suítes, inclui `pay-13-explicit-discount-canonical`) | **181/181** |
| full integration (60 arq) | **523/523** — determinístico em `--no-file-parallelism`; 1ª execução paralela teve 8 falhas de corrida do banco compartilhado (flake pré-existente, opsext-02 class; provado não-lógico pela execução sequencial verde) |
| unit (16) | **176/176** |
| components (8) | **46/46** |
| security (22) | **189/189** |
| tsc / lint / `npm audit --omit=dev` | **0 / 0 / 0 vuln** |
| expected fails / waiver | **0 / 0** |

## ENTREGA
```
basePayable formula        = totalRevenue − couponDiscount            (computeBasePayable, payable.ts:24)
settlementTarget formula   = basePayable − explicitDiscount           (computeSettlementTarget, payable.ts:34; explicitDiscount NÃO persistido, manual-only)
totalPaid formula          = Σ SalePayment.amount                     (recomputeSaleTotals, único writer)
currentPayable formula     = basePayable − Σ SalePayment.amount       (computeRemaining, payable.ts:45; = readCurrentPayableLocked)

explicit-discount RED      = NÃO REACHABLE (online usa basePayable; desconto explícito não é persistido nem chega ao online) — não é defeito de fórmula; é capacidade ausente (finding NEEDS BUSINESS DECISION)
coupon+explicit RED        = cupom honrado online (80/50); desconto explícito só no gate de conclusão manual (target 70) — sem RED

canonical helper           = computeRemaining (existente) reutilizado nos 3 pontos; readCurrentPayableLocked = fonte locked única
duplicate formulas remaining = 0 (inline de initiate e readCurrentPayableLocked agora via computeRemaining)

Sale.totalPaid consistency = PROVADA consistente com Σ SalePayment.amount (recomputeSaleTotals único writer, roda na mesma tx dos 3 mutadores; cancel preserva; reopen não toca)

PAY-13a amount             = readCurrentPayableLocked (remaining) sob lock (TX1 :461)
PAY-13 expected            = cur.currentPayable (remaining) — webhook :1218/:1236
PAY-13b1 target            = cur.currentPayable (remaining) — payment-operation :109/:128

mismatch snapshot expected = settlementTarget − preReceiptPaid ≡ basePayable − preReceiptPaid = currentPayable (online settlementTarget ≡ basePayable)

manual40/discount10/provider50 = provider 50 ≠ remaining 60 → mismatch, 0 provider SP, ABERTA (o "50" pressupõe desconto online inexistente)
manual40/discount10/provider60 = provider 60 == remaining 60 → aceito, provider SP, totalPaid 100, CONCLUIDA

zero remaining             = currentPayable 0 → recibo do provedor não é settlement normal (mismatch, 0 provider SP)
negative remaining         = computeRemaining sem floor (leitura); callers negam (initiate ≤0 BusinessError; webhook STALE_HIGH mismatch) — semântica DATA-033/034 já aceita, não inventada

race add×webhook           = green (r1-online-receipt)
race remove×webhook        = green (r1-online-receipt) / DATA-006 webhook concorrente green

schema delta               = 0
migration delta            = 0

targeted                   = 181/181
full integration           = 523/523 (determinístico sequencial; flake pré-existente de banco compartilhado em paralelo)
unit                       = 176/176
components                 = 46/46
security                   = 189/189
expected fails             = 0
waiver                     = 0

production recon           = NÃO re-executado (sem acesso a prod no worktree); pré-GO conhecido LIVE=0/PAY-13a=0/PAY-13b1=0
natural canaries           = 0 (último estado conhecido)
production mutations       = 0 (staging-only; 0 conexão/0 migration/0 deploy)

final verdict              = os 3 fluxos online usam a MESMA definição de currentPayable (readCurrentPayableLocked → computeRemaining, sob lock, a partir dos facts). Desconto explícito é manual-only por design (não persistido); gap de "desconto em venda online" = finding NEEDS BUSINESS DECISION (schema, GO futuro).
RC recommended             = SIM (schema62 STAGING; delta 0). RC BUILD é GO separado.
```

**R1 ONLINE RECEIPT = READY FOR RC** — PAY-13a, PAY-13 e PAY-13b1 comprovadamente usam a mesma definição de `currentPayable` (`readCurrentPayableLocked` → `computeRemaining`, sob lock, a partir dos facts). Desconto explícito permanece cortesia de conclusão manual (não persistido); honrá-lo online é decisão de negócio + schema (GO futuro), fora deste escopo.

## Arquivos alterados
- `src/server/services/sales.service.ts` — `readCurrentPayableLocked` via `computeRemaining` (fórmula única).
- `src/server/services/payment.service.ts` — import `computeRemaining`; inline de `initiateSalePayment` via `computeRemaining`.
- `tests/integration/pay-13-explicit-discount-canonical.test.ts` — 9 provas (§4/§5/§6/§13/§14).
