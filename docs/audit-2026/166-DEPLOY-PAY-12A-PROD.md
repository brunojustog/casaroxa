# 166 — Deploy em produção: PAY-12a + PAY-12a.1 (cancelamento canônico + exceção de recebimento)

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Antes:** runtime `a69814d`, schema 58 · **Depois:** runtime **`adafcc5`**, schema **58** (inalterado) · **Artefato:** `casa-roxa-gestao:release-20260910-pay12a-adafcc5` (doc 165) · **Runtime-only, sem migration.**

## 1. Identidade do artefato (hard gate) — MATCH local = host

| Campo | Valor |
|---|---|
| tar | `/opt/casaroxa/releases/casa-roxa-gestao_release-pay12a-adafcc5.tar` — SHA-256 `8d841cb8099a9f89cf8d3d42a81975b75e3ebeb08421de31f3d8b721c195fd6f` — 417 251 840 bytes (`TAR_MATCH=YES`) |
| Image ID | `sha256:b59b3346f42a114545784f509abc497d3729d18a8688b8c8d4a6a1d765d8efba` (`IMAGE_ID_MATCH=YES`, idêntico rodando) |
| OCI revision / created | `adafcc5` / `2026-09-10T12:04:13Z` (`REVISION_MATCH=YES`) |
| `/app/COMMIT` | `commit=adafcc5 lock_sha256=38d121c7… build_date=2026-09-10T12:04:13Z` |
| Node / next / sharp / js-yaml | v20.20.2 / 15.5.24 / 0.35.4 / 4.3.2 (4.3.1: 0) |
| lock SHA (label = COMMIT) | `38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa` (`LOCK_LABEL_MATCH=YES`) |
| marcadores in-image | badge `pay12-reconcile-badge` 1 · banner `pay12-cancelled-receipt` 1 · autoridade `setOrderRequestStatus` 9 · PAY-13a `INITIATION_DISABLED` 2 / `RECONCILE_REQUIRED` 2 · EtherHiding non-FAXINEIRO 0 |

Nenhum rebuild; nenhuma alteração de código.

## 2. Canário precheck (§1)

`OnlinePayment.createdAt >= CANARY_ENABLE_AT (2026-09-09T17:35:52Z)` = **0** (total 3). PAY-13a = DEPLOYED / CANARY PENDING → prosseguir.

## 3. Preflight (13:16Z) e prova de schema (§3, §5)

runtime `a69814d` (Image `8a14e8e6…`, restarts 0), schema **58**, pending 0, health 200/307 em todas as rotas, EtherHiding público 0, watchdog cron 1, FAXINEIRO 1. **`linked_active_divergence = 0`**. `prisma migrate status` com a imagem nova contra o DB de prod = **"Database schema is up to date!"** → zero migration a aplicar. outbox baseline SENT 13 / SKIPPED 6 / stuck 0 / needs_review 0 / failed 0.

## 4. Recovery (§4)

`recovery/docker-compose.predeploy-pay12a-20260910-131653Z.yml` (image `a69814d`, sha `742f4414…`), `app.env.predeploy-pay12a-…` (0600, sha `ed58e4d3…`), imagem de rollback `release-20260909-schema58-pay13a-a69814d` presente. **Sem migration neste slice → DB rollback não esperado (schema permanece 58).**

## 5. Swap (§8) — runtime-only, sem blackout

Slice não toca iniciação de pagamento → swap simples por compose, sem blackout.

| | |
|---|---|
| SWAP_UTC | **2026-09-10T13:18:38Z** (10:18:38 BRT) |
| swap → ready | **6 s** (boot "No pending migrations to apply", Ready in 308 ms) |
| restarts | 0 |

## 6. Identidade rodando (§9) e health (§10)

`RUNNING_IMAGE_ID_MATCH=YES` (`b59b3346…`), commit `adafcc5`, Node v20.20.2, **schema 58, applied_after_swap 0, pending 0**. Health interno: `/` `/cardapio` `/login` `/emporio` 200, admin 307→login, `/api/admin/kds` 307. Público: `/` 200 (0,12 s), `/cardapio` 200, `gestao/login` 200, `gestao/vendas` 307, webhook sem token 401. EtherHiding público 0; FAXINEIRO 1; watchdog cron 1. Segurança no container: next 15.5.24 · sharp 0.35.4 · js-yaml 4.3.2.

## 7. Autoridade do cancelamento (§6–§7) — por identidade do artefato

Confirmado pela identidade byte-idêntica ao RC (doc 165) e pelos marcadores in-image: para OrderRequest vinculada não-terminal, a encomenda é a autoridade; W1 (`cancelSale`), W2 (AI `cancel_sale`) e W3 (`setOrderRequestStatus`) convergem por `OrderRequest → Sale → cancelSaleCore` com reversão de estoque 1×, fidelidade 1×, `cancelledById`, pagamentos preservados. **Nenhum cancelamento real executado em produção.** **Terminal boundary:** `Sale CANCELADA + OrderRequest ENTREGUE` (histórico #131/ER-42) preservado como dois fatos terminais; não reparado. Invariante que permanece 0: `Sale CANCELADA + OrderRequest ativa`.

## 8. Superfícies admin (§11–§12) — read-only em produção

Verificação por GET autenticado (JWT mintado **dentro do container**, AUTH_SECRET nunca impresso/persistido; sessão de 10 min descartada; zero mutação):

| Superfície | Resultado |
|---|---|
| `/vendas?status=CANCELADA` | badge `pay12-reconcile-badge` = **2** ("Pagamento a reconciliar"), exatamente #1 e #21 |
| `/vendas/[#1]` (cartão 79,90) | banner `pay12-cancelled-receipt` presente · PAY-10 0 · **copy enganosa 0** |
| `/vendas/[#21]` (cartão 29,90) | banner presente · copy enganosa 0 |
| `/vendas/[#4]` (cancelada sem recebimento — controle) | banner **0** (correto) |

Copy não afirma "refund realizado/devido" nem "cliente deve receber" (0 ocorrências).

## 9. Classe de pagamento do provedor (§13) e imutabilidade (§14)

- **#80 OVERDUE** continua **fora** de `CANCELLED_WITH_UNRECONCILED_RECEIPT` (`overdue_not_receipt=true`); OVERDUE não é recebimento (PAY-13b responsável pela cobrança pagável).
- **Fingerprints financeiros pré = pós:** `OnlinePayment` `de29118245a8f1739e151e5019047c55` (OP_FP_MATCH=YES); `SalePayment` de vendas CANCELADAS `bcfc181fb808576b294e006dbbe132da` (SP_CANCELLED_FP_MATCH=YES); FP_SALE #1/#21/#80/#131 idênticos. `SalePayment`/`OnlinePayment`/`paidAt`/`receivedAmount`/status do provedor **inalterados**.

## 10. Projeção PAY-12 (§19) e caixa/relatórios (§20)

cancelled-with-receipt = **2** (#1 79,90 + #21 29,90 cartão = **R$ 109,80**); `linked_active_divergence = 0`. `computeCashSales`/`CashSession`/`CashMovement`/DRE/dashboard: delta funcional 0 (nenhuma dessas superfícies alterada pelo slice). **PAY-12 permanece MITIGATED**, não FIXED.

## 11. PAY-10 / PAY-13 / PAY-13a (§15–§17)

Contratos presentes por identidade do artefato (marcadores in-image; regressões verdes no RC doc 165). **PAY-13a intocado:** `payment.service`/`asaas.service`/rotas de initiate/Prisma delta 0; DB pós-swap: `OnlinePayment` total 3, ACTIVE 3, CLAIMED 0, RECONCILE_REQUIRED 0, `asaasPaymentId` NULL 0, `asaasEnabled=true`. **Nenhum webhook fabricado.** **Canário natural (§17):** 0 desde enable → PAY-13a = DEPLOYED / CANARY PENDING.

## 12. Outbox (§21) e mutação (§22)

outbox pós-swap SENT 13 / SKIPPED 6, **created_since_swap 0**, stuck 0, needs_review 0, failed 0. Mutação desde o preflight (13:16Z): sales/payments/items/ors/op/stock/loyalty/settings **0**; **`users_upd = 1`** = upsert do admin pelo seed boot-critical (mutação técnica conhecida de todo boot, idêntica ao deploy anterior; **não** é efeito PAY-12a). Totais inalterados (sales 167, payments 160, op 3). `deadlock_lock_errors_since_swap = 0`.

## 13. Observações (§25–§26)

**#1 (13:21Z, ~3 min):** runtime `adafcc5`, restarts 0 · 5xx 0 · Prisma 0 · deadlock/lock 0 · Server Actions 0 · cancellation errors 0 · OperationalOrder/KDS 0 · PAY errors 0 · hydration 0 · webhook 0 · generic 0 · `db_deadlocks_total` 0 · waiting_locks 0 · outbox created_since_swap 0 · health público 200/307 · divergence 0 · cancelled_with_receipt 2 (R$ 109,80) · op 3 · canário 0 · mutations_since_swap 0 · mem ~3 GB / disco 81 G. **#2 (13:25Z, ~7 min):** idêntico — todos os sinais 0, restarts 0, divergence 0, mutations 0, canário 0. Sondas externas inválidas ("Server Reference ID") não observadas na janela. Nenhuma regressão.

## 14. Rollback (§27)

Não acionado. Condição de rollback: 5xx generalizado, regressão Prisma/runtime, UI de vendas quebrada, regressão do ciclo vinculado, novos deadlocks/lock timeouts, regressão PAY-13a, mismatch de artefato. Procedimento: APP → `release-20260909-schema58-pay13a-a69814d` (compose backup), DB permanece 58 (sem migration a reverter). Sem hotfix direto.

## 15. Veredito

**PAY-12a = FIXED / PROD VALIDATED.** Produção: runtime `adafcc5`, schema 58. Swap runtime-only de 6 s sem migration; identidade MATCH (Image ID/tar SHA/lock/revision); schema 58 com 0 migration aplicada; fingerprints financeiros pré = pós (OnlinePayment e SalePayment de canceladas idênticos); superfícies admin em produção mostram badge "Pagamento a reconciliar" só em #1/#21 e banner de detalhe sem copy enganosa de refund; #80 OVERDUE fora da exceção; PAY-13a intocado (canário 0, asaasEnabled=true, op 3 ACTIVE); invariante `Sale CANCELADA + OrderRequest ativa` = 0; caixa/relatórios sem delta; outbox 0; zero mutação de negócio (só `users_upd=1` do seed de boot); observações #1/#2 limpas; rollback não acionado.

**PAY-12 = MITIGATED / REFUND-RECONCILIATION PRIMITIVE STILL OPEN** (a exceção é visível, mas não há ledger de devolução; ambiguidade de caixa/relatório preservada). **PAY-13a = DEPLOYED / CANARY PENDING** — se uma cobrança natural surgir, o canário PAY-13a tem prioridade de adjudicação. **PAY-13b = OPEN / NOT IMPLEMENTED.**

**Próximo GO recomendado:** aguardar o primeiro pagamento online natural para adjudicar o canário PAY-13a; em paralelo, o ledger de devolução (P2 `REFUND_REQUIRED`) para fechar PAY-12 junto de PAY-13b/DATA-030. **PARAR.**
