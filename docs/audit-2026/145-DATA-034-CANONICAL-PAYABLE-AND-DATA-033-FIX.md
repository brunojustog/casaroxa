# 145 — DATA-034 valor devido canônico + DATA-033/033a fix (cap cumulativo, troco S2, lock da Sale, guarda retroativa)

**Data:** 2026-09-08 · **Branch:** `fix/data-034-033` (worktree `F:\tmp\rcx-kds2`) · **Runtime candidato:** `51b2de3` (filho direto de prod `ee312f1`) · **Prod:** `ee312f1`, schema 57 (intocada) · **Modo:** implementação runtime-only + testes RED→GREEN + browser staging; **schema 0, migration 0, mutação de dados 0, deploy 0** · **Decisão de domínio aprovada (GO):** `basePayable = totalRevenue − couponDiscount`; `effectiveSettlementTarget = basePayable − explicitDiscount` · **Veredito:** §17. O doc 144 (STOP no hard gate) fica preservado como evidência.

Nenhum nome/telefone de cliente neste documento; vendas por número interno.

## 1. Valor devido canônico (`src/domain/payable.ts`, puro, Decimal)

| Helper | Regra | Fail-closed |
|---|---|---|
| `computeBasePayable({totalRevenue, couponDiscount})` | `Σ itens (bruto) − cupom` | revenue < 0 · cupom < 0 · cupom > revenue → `PayableError` |
| `computeSettlementTarget({basePayable, explicitDiscount})` | `base − descontoExplícito` | explicit < 0 · explicit > base (target nunca negativo) |
| `computeRemaining({basePayable, currentPaid})` | `base − Σ pagos` (negativo só em histórico sobrepagado, leitura) | — |
| `computeChange({amount, receivedAmount})` | `recebido − aplicado` (S2) | recebido < aplicado |

`totalRevenue` continua bruto; o cupom é contado **exatamente uma vez** (no helper); o desconto explícito continua input da conclusão (não persistido); nada deriva de `totalPaid`, `totalDiscount` derivado ou DRE. Unit: `revenue 50 · cupom 10 · explicit 0 → base 40, target 40`; `explicit 10 → 30`; `47.95 − 0 = 47.95`; `50 − 49.99 = 0.01`.

## 2. Relação com a quitação F1.2 (DATA-034)

`assertSaleSettledForCompletion` (chamada por `completeSaleManually` e pelo F1.1 `setSaleProgress(ENTREGUE)`) agora: **lock da Sale → `recomputeSaleTotals` → `readPayableState` → `target = computeSettlementTarget(base, explicit)`**:

- `totalPaid > target` → **deny humano** ("O desconto informado (R$ D) reduziria o valor devido para R$ T, menos do que o total já pago (R$ P)…" ou, sem desconto, "O total pago (R$ P) é maior que o valor devido (R$ T)…") — nunca conclui silenciosamente uma venda sobrepaga (GO §4/§23);
- `totalPaid < target` → "Venda ainda não paga (faltam R$ X)…" (inalterado);
- `= target` → conclui.

Matriz §29: `revenue 50 · cupom 10 · pago 40 · explicit 0 → ALLOW` (era RED "faltam R$ 10,00"); `pago 50 → cap DENY` (restante 40); `pago 40 · explicit 10 → DENY` (target 30 < 40); `pago 30 · explicit 10 → ALLOW`; cobrança online → 40. Sem cupom: `50 · explicit 10 · pago 40 → ALLOW`; `pago 45 · explicit 10 → DENY`; `explicit 5 → ALLOW`.

`initiateSalePayment` (`payment.service.ts`) passou a cobrar `computeBasePayable(...)` (mesma definição; `Number` só na fronteira do Asaas). Fidelidade **inalterada**: `loyalty.service` continua `revenue − cupom` (política preservada — o desconto explícito do PDV não reduz pontos; provado em §14).

## 3. Lock compartilhado da Sale (DATA-033a)

`lockSaleForUpdate(tx, saleId)` = `SELECT "id" FROM "Sale" WHERE "id" = $1 FOR UPDATE` dentro da `$transaction` (padrão de serialização por linha; o `updateMany` condicional de DATA-008/009 continua para transições de estado). Depois do lock, `readPayableState` relê itens, cupom e pagamentos (nunca valida antes do lock). Usuários do lock: `addSalePayment`, `removeSaleItem`, `updateSaleItem`, `assertSaleSettledForCompletion` (→ `completeSaleManually` com/sem desconto explícito, F1.1 `setSaleProgress(ENTREGUE)`).

## 4–5. `addSalePayment` — cap cumulativo

```
lock → ensureEditable(ABERTA) → amount > 0 → readPayableState
remaining = basePayable − Σ pagos
remaining ≤ 0            → "Esta venda já está quitada (valor devido R$ B, pago R$ P). Nenhum pagamento adicional é aceito."
amount > remaining       → "O valor informado (R$ A) é maior que o saldo restante de R$ R."
```

Decimal exato (`10.004` sobre `10.00` é negado; a tolerância `0.005` do cliente não é regra). Provado: `50.00` ok; `50.01/50.05/53.00` deny com 0 linhas; `30 + 20` ok, `+0.01` deny; concorrentes `50 ∥ 50` → exatamente 1 (×5 rodadas); `70 ∥ 70` sobre 100 → 1; `40 ∥ 60` → ambas (×3).

## 6. Troco (S2) no servidor

`amount` = valor aplicado; `receivedAmount` = dinheiro entregue. DINHEIRO: `receivedAmount`, se enviado, deve ser ≥ `amount` (senão deny "Valor recebido … menor que o valor do pagamento"); troco = `recebido − aplicado` (derivado; `totalPaid` soma só `amount`). Métodos não-dinheiro com `receivedAmount` → **deny explícito** ("Valor recebido (troco) só se aplica a pagamento em dinheiro"). Provado: `33/50 → totalPaid 33, troco 17`; `33/30 → deny`; cartão/PIX/app com recebido → deny.

## 7. `/vendas/[id]` (`SalePaymentsEditor`)

Novo prop `basePayable` (página passa `totalRevenue − couponDiscount`): hint "Restante: R$ X" / "Venda quitada" no campo Valor (placeholder = restante); método DINHEIRO expõe "Valor recebido (R$)" com "Troco: R$ Y" derivado (`data-testid="cash-received"`); demais métodos não têm o campo e não enviam `receivedAmount`; checagem client-side de recebido < valor só para UX. O servidor continua a autoridade (payload fabricado testado em §14).

## 8. PDV

`PdvClient` inalterado (envia `amount = restante` e `receivedAmount` só em dinheiro); a autoridade agora é a revalidação Decimal do servidor (cap, troco). `/api/pdv/atual` e o cupom continuam derivando o troco de `receivedAmount − amount`.

## 9. Writers retroativos (guarda)

Inventário (doc 144 §4.2): só `removeSaleItem` e `updateSaleItem` reduzem o devido com pagamento existente. Ambos: lock → `readPayableState` → `assertReductionKeepsPaidCovered(resultingRevenue)`: `Σ pagos > computeBasePayable(resultingRevenue, cupom)` → deny "Esta alteração reduziria o valor da venda para R$ X, menos do que o total já pago (R$ P). Remova ou ajuste o pagamento antes." Aumentos passam. Provado: `100 pago 80 → 70 deny`; `pago 50 → 70 ok`; `→ 120 ok`; remover item de 30 com pago 80 sobre 100 deny; após `removeSalePayment` passa.

## 10. Corridas

- **pagamento × desconto explícito (GO §11):** `A = pagar 100 ∥ B = concluir com desconto 30` (×5): nunca `pago 100 ∧ CONCLUIDA(target 70)`; A vence → B negado (desconto reduziria abaixo do pago); B vence → B falha por "faltam" (pago 0) e A passa; ≤ 1 sucesso por rodada.
- **pagamento × redução de item (GO §12/§21):** `A = pagar 100 ∥ B = item → 70` (×5): invariante final `totalPaid ≤ basePayable`, exatamente 1 sucesso.

## 11. Históricos O01–O04 (DATA-033-R)

Inalterados (`#6` +0.05, `#16` +0.10, `#127` +3.00, `#186` +0.10; produção não tocada). Vendas sobrepagadas continuam **legíveis** (`getSaleById`, `listSales`, relatórios — teste com perfil O01 gravado em staging); novas mutações que agravem são negadas (pagamento em CONCLUIDA → "não pode ser editada"; em ABERTA sobrepagada → "já está quitada"; conclusão de ABERTA sobrepagada → deny humano, decisão manual). DRE/`totalNet`/`expectedCash` históricos não reescritos (+3.25 permanece visível). **DATA-033-R = OPEN.**

## 12. Fronteira do provider

Webhook Asaas, alocação online (`totalPaid 0`, `totalDiscount` derivado) e PAY-10 **inalterados**; sem `SalePayment` para provider; S4 não implementado. `initiateSalePayment` usa o helper canônico (§2). **Auditoria GO §25:** cobrança `PENDING` de 100 + redução de itens para 70 → **permitido** (pago 0 ≤ 70) e a cobrança continua 100 PENDING → **novo finding PAY-13 · PENDING CHARGE × SALE EDIT** (o cliente pode pagar 100 por uma venda que passou a valer 70; ou pagar 70 online? não — a cobrança é fixa em 100). Registrado, não corrigido, não bloqueia o fix manual.

## 13. PAY-12 / DATA-030

Não corrigidos; cancelamento/estorno e recibo online × CashSession inalterados (`cancelSale`, `computeCashSales`, webhook sem diff).

## 14. Testes

| Suíte | Resultado |
|---|---|
| `src/domain/payable.test.ts` (unit) | 6/6 |
| `data-033-fix-hardgate-settlement-target` (DATA-034 §29, era RED 2/3 sob ee312f1) | **6/6 GREEN** |
| `data-033-overpayment-characterization` (doc 143; os 4 `it.fails` promovidos a `it`, "ATUAL" reescritos para o comportamento novo, histórico RED preservado em texto) | **16/16 GREEN** |
| `data-034-033-payment-invariants` (matriz §13–§19, §22–§25, §31, históricos, fidelidade) | **14/14 GREEN** |
| Regressões alvo (F1.2/DATA-032, F1.1/F1.0, DATA-001, 003, 006, 007, 009, 010A, 013, 018, 019, PAY-10, R1, submission/SalesEvent idempotency, UX-KDS-01/02, R-b, B3.1, /hoje, /pedidos, RBAC) | **31 arquivos / 243 testes / 0 falhas** |
| Unit / Components / Security | 14 / 129 / 8 / 46 / 22 / 189 |
| Integração completa (banco limpo) | **53 arquivos / 388 testes / 0 falhas — 1ª execução, sem waiver** (20:28–20:29Z) |
| `tsc` / `lint` / `audit` | 0 / 0 / 0 (prod e full) |

Fidelidade (§6/§33): cupom `50/10 pago 40` → EARN 40; PDV `50 pago 40 + explicit 10` → EARN 50 (política antes = depois). Payload fabricado contra `addSalePaymentAction` (`remaining/amountDue/totalPaid/change/settled`) ignorado pelo schema; cap/troco recomputados.

## 15. Browser (staging, dev server do worktree, JWT local sem senha; fixtures `d034b-` criadas e removidas)

Painel do browser ficou oculto (app sem foco) durante a validação: as interações foram executadas pelo DOM da página real (setters nativos + eventos React + `requestSubmit`), com o texto hidratado e o banco de staging como evidência.

**`/vendas/[id]` (venda `#10826`, 47.95, sem cupom):** hint "Restante: R$ 47,95" no campo Valor; método Cartão débito → **sem** campo "Valor recebido"; PIX → sem campo; **sobrepagamento** PIX 48,00 → erro humano na tela: "O valor informado (R$ 48,00) é maior que o saldo restante de R$ 47,95."; **parcial** PIX 20,00 → aceito; **dinheiro** 27,95 com recebido 30,00 → aceito (DB: `DINHEIRO 27.95 recv=30.00`), hint vira "Venda quitada", `totalPaid 47,95`; **quitada** PIX 1,00 → erro: "Esta venda já está quitada (valor devido R$ 47,95, pago R$ 47,95). Nenhum pagamento adicional é aceito."

**`/vendas/[id]` com cupom (venda `#10827`, 50,00 − cupom 10,00, source SITE):** dinheiro 40,00 recebido 50,00 → aceito (**exato = basePayable 40**), "Venda quitada"; "Concluir venda" (confirm nativo) → badge **Concluída**; DB: `CONCLUIDA paid=40.00 coupon=10.00 discount=10.00 closedBy=admin`, fidelidade **EARN 40** (política revenue − cupom preservada). Sob `ee312f1` esta conclusão era negada ("faltam R$ 10,00").

**PDV (venda `#10828`, item 47,95):** desconto explícito 7,95 → "Desconto: R$ 7,95 → a cobrar R$ 40,00"; Dinheiro, recebido 50,00 → "Troco: R$ 10,00", botão "Registrar Dinheiro — R$ 40,00" → "Pago: R$ 40,00 · Restante: R$ 0,00 · Dinheiro (recebido R$ 50,00, troco R$ 10,00)"; "Concluir venda" → "Venda concluída — R$ 47,95 · Troco: R$ 10,00"; DB: `CONCLUIDA openedInPdv=true revenue=47.95 paid=40.00 discount=7.95 | DINHEIRO 40.00 recv=50.00` (**totalPaid = valor aplicado**, não o entregue). 0 `window.alert` de erro. Fixtures `d034b-` e a venda do PDV removidas ao final.

## 16. Schema

`schema delta = 0`, `migrations = 0` (`git diff ee312f1 -- prisma` vazio); nenhuma coluna para desconto explícito, troco ou `unapplied`.

## 17. Achados e veredito

| Item | Estado |
|---|---|
| Arquivos runtime (51b2de3) | `src/domain/payable.ts` (novo), `src/server/services/sales.service.ts` (lock, `readPayableState`, cap, S2, guarda, F1.2), `src/server/services/payment.service.ts` (helper), `src/components/sales/SalePaymentsEditor.tsx`, `src/app/(app)/vendas/[id]/page.tsx` — 5 arquivos, +212 / −17 (`git diff --stat ee312f1 51b2de3`) |
| Lifecycle delta | `concludeSaleCore`/`cancelSale`/`reopenSale`/`setOrderRequestStatus` 0; `assertSaleSettledForCompletion` alterado (DATA-034, decisão aprovada) |
| Provider delta | `initiateSalePayment` só troca a expressão do valor pelo helper (mesmo resultado); webhook 0 |
| DATA-034 | **FIXED IN STAGING** (helper único; F1.2/cobrança/cap concordam; fidelidade preservada) |
| DATA-033 | **FIXED IN STAGING** (cap cumulativo Decimal + S2 server-side + guarda retroativa) |
| DATA-033a | **FIXED IN STAGING** (lock FOR UPDATE; corridas provadas) |
| DATA-033-R | OPEN (histórico, decisão administrativa) |
| PAY-13 (novo) | OPEN · cobrança online PENDING não acompanha edição de itens |
| PAY-12 / DATA-030 / KDS / F2 | intocados |

**RC recomendado:** sim — build congelado de `51b2de3` sobre `ee312f1` (0 migrations), após GO; deploy só com GO. **Próximo GO:** "DATA-034/033 RC BUILD". **PARAR. Não deployar.**
