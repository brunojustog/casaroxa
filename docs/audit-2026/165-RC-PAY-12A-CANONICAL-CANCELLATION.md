# 165 — RC PAY-12a + PAY-12a.1 · Cancelamento canônico e visibilidade de recebimento — artefato congelado

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` (rc `rc/data-034-033`) · **Produção:** runtime `a69814d`, schema 58 · **RC:** commit `adafcc5` (runtime funcional **`2199da8`** — `src/`, `prisma/`, `package*`, `Dockerfile` byte-idênticos; commit posterior é só doc 164) · **Schema:** 58 (inalterado; migration delta 0) · **Sem deploy.**

> RC **runtime-only** sobre o schema58 já em produção: PAY-12a (cancelamento canônico de encomenda) + PAY-12a.1 (autoridade da encomenda no cancelamento direto) + exceção visual PAY-12 (badge/banner "a reconciliar"). Nenhuma migration, nenhum refund, PAY-13a/b intocados.

## 1. Canary precheck (§1) — HARD GATE

`OnlinePayment.createdAt >= CANARY_ENABLE_AT (2026-09-09T17:35:52Z)` = **0** (total 3). PAY-13a = DEPLOYED / CANARY PENDING → prosseguir com o RC (nenhuma cobrança natural a adjudicar).

## 2. Lineage e manifesto (§2–§3)

```
a69814d (prod, schema58/PAY-13a)  →  6c444b5 PAY-12a base  →  22a2ccb doc163
→  2199da8 PAY-12a.1 (autoridade — RUNTIME FUNCIONAL)  →  adafcc5 doc164 (= commit do artefato)
```
`git merge-base --is-ancestor`: a69814d → 6c444b5 → 2199da8 → adafcc5 OK. `git diff 2199da8 adafcc5 -- src prisma package.json package-lock.json Dockerfile ':(exclude)*.test.ts'` = **vazio** (adafcc5 só adiciona doc 164).

**Runtime manifest (delta a69814d → adafcc5, exclui testes): 6 arquivos, +177/−14**:

| Arquivo | Papel |
|---|---|
| `src/domain/payable.ts` | `classifyCancelledReceipt` (exceção derivada pura) |
| `src/server/services/sales.service.ts` | `cancelSaleCore` extraído + `cancelSale` com autoridade da encomenda + `listSales` inclui `onlinePayment.status` |
| `src/server/services/order-request.service.ts` | W3 roteia por `cancelSaleCore` |
| `src/app/(app)/vendas/page.tsx` | badge "Pagamento a reconciliar" |
| `src/app/(app)/vendas/[id]/page.tsx` | banner `pay12-cancelled-receipt` |
| `src/components/sales/SalesTable.tsx` | render do badge |

(O GO estimou 7; o manifesto real medido é **6** — PAY-12a.1 alterou `sales.service.ts`, já no conjunto do PAY-12a.) **Sem delta incidental:** `schema.prisma` 0, `migrations` 0, `Dockerfile` 0, `package*.json` 0, `asaas.service.ts` 0, `payment.service.ts` 0, `payments/initiate` 0. PAY-13a e integração Asaas intocados.

## 3. Autoridade do cancelamento (§4–§9)

Invariante: para OrderRequest vinculada **não-terminal**, a encomenda é a autoridade; todos os writers convergem por `OrderRequest → Sale → cancelSaleCore`.

| Writer | Comportamento |
|---|---|
| **W1** `cancelSale` (`/vendas/[id]`, PDV) | vínculo ativo → delega `setOrderRequestStatus(CANCELADA)`; senão cancelamento direto canônico |
| **W2** AI `cancel_sale` | chama `cancelSale` = mesmo caminho/autoridade |
| **W3** encomenda → cancelar | `cancelSaleCore` na tx do claim da encomenda (doc 163) |

Medido em staging (suíte PAY-12a, 10 testes):

| Caso | Sale | OrderRequest | estoque | fidelidade | ator | divergência |
|---|---|---|---|---|---|---|
| **linked concluded** (PRONTA + CONCLUIDA), direto e via encomenda | CANCELADA | CANCELADA | AJUSTE 1 | REVERSAL 1 | ✓ | 0 |
| **linked open** (APROVADA + ABERTA) | CANCELADA | CANCELADA | 0 | 0 | ✓ | 0 |
| **terminal** (ENTREGUE) | CANCELADA | ENTREGUE (intacta) | AJUSTE 1 | — | ✓ | 0 |

**Terminal boundary (§7):** encomenda terminal (ENTREGUE/CANCELADA/RECUSADA) **não** é forçada a CANCELADA por um cancelamento financeiro posterior da Sale; `Sale CANCELADA + OrderRequest ENTREGUE` permanece como dois fatos terminais (ex.: prod #131/ER-42). Não reparar histórico.

**Concorrência (§8) ×10:** `cancelSale` direto ‖ `setOrderRequestStatus(CANCELADA)` no mesmo par → estados finais convergentes (ambos CANCELADA), estoque 1×, fidelidade 1×, **deadlocks 0, lock timeout 0**. **Lock order (§9):** OrderRequest → Sale → efeitos, em todos os writers; nenhum introduz Sale → OrderRequest.

## 4. Imutabilidade de pagamento (§10)

`cancelSaleCore` não escreve em `SalePayment`/`OnlinePayment`; `paidAt`, status do provedor, `receivedAmount` preservados; zero refund fictício. Teste dedicado: `SalePayment` antes = depois; `totalPaid` inalterado.

## 5. Exceção PAY-12 (§11–§12)

`classifyCancelledReceipt`: `CANCELADA ∧ (Σ SalePayment.amount>0 ∨ OnlinePayment∈{RECEIVED,CONFIRMED})` → "Pagamento a reconciliar". `PENDING`/`OVERDUE` não são recebimento; `REFUNDED` sem pagamento local não gera falso positivo (11 testes unit). **Superfícies (browser staging):** `/vendas` badge `danger` `pay12-reconcile-badge`; `/vendas/[id]` banner `pay12-cancelled-receipt`. Copy: "recebimento registrado / não há devolução registrada no sistema / confira a devolução/reconciliação" — **nunca** afirma "refund devido/realizado" ou "cliente deve receber". Validado por SSR + screenshots (doc 163 §8).

## 6. Fronteira caixa/relatórios (§14) — inalterada

`computeCashSales`, `CashSession`, `CashMovement`, DRE, dashboard: **delta 0**. PAY-12 continua não resolvido contabilmente (ledger de devolução aberto).

## 7. Regressões (§15–§18)

PAY-10 (pagamento tardio em venda cancelada: fato preservado, Sale CANCELADA, 0 efeitos de sucesso) · PAY-13 (stale/provider mismatch sem conclusão indevida) · PAY-13a (durable claim, initiationState, recovery, fail-closed, kill switch — 0 linhas alteradas) · DATA-010A/019 (claim + reversão 1×) — todas verdes na suíte completa.

## 8. Projeção em produção (§13, §26) — read-only

| Métrica | Valor |
|---|---|
| cancelled-with-receipt | **2** (#1 79,90 + #21 29,90 cartão = R$ 109,80) |
| cancelled + OnlinePayment não recebido | #80 (OVERDUE) |
| linked active divergence | **0** |
| canário (op desde enable) | 0 · OnlinePayment total 3 |
| runtime / schema / restarts | a69814d / 58 / 0 |

## 9. Gates (§19–§21)

| Gate | Resultado |
|---|---|
| targeted (pay-12a, pay-10, data-019, pay-13a, pay-13) | 5 arquivos / 74 |
| full integration | 56 / 445 |
| unit / components / security | 14/148 · 8/46 · 22/189 |
| tsc / lint | 0 / 0 |
| npm audit (prod e dev) | 0 / 0 |
| next / sharp / js-yaml | 15.5.24 / 0.35.4 / 4.3.2 |
| expected fails / waiver | 0 / 0 |
| schema delta / migrations | 0 / 0 |

## 10. Artefato (§23–§25)

Build único, clean-room (worktree descartável `/f/tmp/rcx-rc165-build` detached em `adafcc5`, árvore limpa, `docker build --no-cache`, Node 20 `npm ci` + `npm run build` dentro da imagem), 2026-09-10 12:04Z; nenhum rebuild posterior. Log: `rcx-kds-artifacts/build-release-20260910-pay12a-adafcc5.log`.

| Campo | Valor |
|---|---|
| Tag | `casa-roxa-gestao:release-20260910-pay12a-adafcc5` |
| RC SHA | `adafcc5` (runtime funcional `2199da8`, byte-idêntico) |
| Image ID | `sha256:b59b3346f42a114545784f509abc497d3729d18a8688b8c8d4a6a1d765d8efba` (idêntico após `docker save`) |
| OCI revision / created | `adafcc5` / `2026-09-10T12:04:13Z` |
| `/app/COMMIT` | `commit=adafcc5 lock_sha256=38d121c7… build_date=2026-09-10T12:04:13Z` |
| Node / next / sharp / libvips / react / js-yaml | v20.20.2 / 15.5.24 / 0.35.4 / 1.3.3 (vips 8.18.6) / 19.0.0 / 4.3.2 (4.3.1: 0) |
| lock SHA-256 (fonte = label = COMMIT) | `38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa` |
| Tar | `F:/tmp/rcx-kds-artifacts/casa-roxa-gestao-release-20260910-pay12a-adafcc5.tar` — SHA-256 `8d841cb8099a9f89cf8d3d42a81975b75e3ebeb08421de31f3d8b721c195fd6f` — **417 251 840 bytes** — integridade OK, 0 `.env*` |
| Migrations na imagem | 58; última `20260909150000_schema58_pay13a_initiation_claim` (**migration delta 0**; schema 58 = produção) |
| Marcadores PAY-12a no bundle | badge `pay12-reconcile-badge` 1 · banner `pay12-cancelled-receipt` 1 · copy "a reconciliar" 1 · `setOrderRequestStatus` (autoridade) 9 · (nomes `cancelSaleCore`/`classifyCancelledReceipt` minificados no server chunk → grep 0, esperado, como INITIATION_DISABLED no doc 159) |
| PAY-13a intacto | CHARGE_CREATING 2 · INITIATION_DISABLED 2 · RECONCILE_REQUIRED 2 · DEFINITE_NO_CREATE 3 |
| PAY-13/PAY-10 intactos | STALE_CHARGE 2 · PROVIDER_AMOUNT_MISMATCH 1 · PAY-10 2 |
| EtherHiding (12 padrões) | **0 indicadores** non-FAXINEIRO; `fromCharCode` 2 = SheetJS/jsPDF; crypto_libs 0 |

## 11. Veredito

**PAY-12a READY FOR DEPLOY REVIEW** — RC runtime-only sobre schema58 (`adafcc5`, funcional `2199da8`), 6 arquivos de runtime (+177/−14), migration delta 0. Todos os gates verdes (targeted 5/74, full integration 56/445, unit 14/148, components 8/46, security 22/189, tsc/lint 0, audit 0/0), artefato único congelado, EtherHiding 0. Cancelamento canônico e convergente por W1/W2/W3 (autoridade OrderRequest → Sale); invariante `Sale CANCELADA + OrderRequest ativa` impossível; pagamentos preservados; exceção "Pagamento a reconciliar" visível no admin; PAY-13a intocado (canário PENDING, não bloqueia — o slice não altera iniciação). Produção: 0 divergência ativa, cancelled-with-receipt 2 (R$ 109,80). **Sem deploy.** Rollback do slice = imagem atual `release-20260909-schema58-pay13a-a69814d` (mesmo schema 58; sem migration a reverter).

**Próximo GO recomendado:** "PAY-12a PROD DEPLOY" — swap `a69814d → adafcc5` sem migration (schema já 58), recovery + identidade (Image ID/tar SHA/lock), health, verificação da badge/banner e do invariante de cancelamento, zero mutação; rollback trivial (mesmo schema). **PARAR. Não deployar.**
