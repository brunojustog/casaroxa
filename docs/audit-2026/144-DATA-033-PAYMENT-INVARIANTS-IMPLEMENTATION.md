# 144 — DATA-033 FIX · Invariantes de pagamento — HARD GATE §1/§2 ACIONADO (STOP antes da implementação)

**Data:** 2026-09-08 · **Branch:** `audit/data-033` (worktree `F:\tmp\rcx-kds2`, base `a9d132d` = prod runtime `ee312f1`) · **Modo:** somente análise + teste de caracterização; **0 runtime, 0 schema, 0 migration, 0 mutação de dados, 0 deploy** · **Veredito:** §17 — **STOP** (GO §2: "se F1.2 e `initiateSalePayment` discordarem sobre o valor devido: STOP antes da implementação e reportar novo finding").

Este documento reserva o número 144 previsto no GO; a implementação (quando o valor devido canônico for adjudicado) entra no doc seguinte.

## 1. Valor devido canônico — resultado do hard gate

Não existe uma função `amountDue`/`remaining`/`settlementTarget` no domínio. Cada superfície recompõe o devido a partir de `Sale.totalRevenue` (= Σ `SaleItem.totalPrice`, bruto) com componentes **diferentes**:

| Superfície (nome real) | Devido / restante | itens | cupom (`couponDiscount`) | desconto explícito (PDV) | outro desconto | taxas |
|---|---|---|---|---|---|---|
| `recomputeSaleTotals` (`sales.service.ts`) | `totalRevenue = Σ itens`; `totalDiscount = max(0, revenue − paid)` (derivado) | ✔ | ✖ (não subtrai) | ✖ (não persiste) | ✖ | separadas (`totalFees`, `totalNet`) |
| `assertSaleSettledForCompletion` (F1.2) | `restante = totalRevenue − totalPaid − descontoExplícito` | ✔ | **✖ ignora** | ✔ (só no gate) | ✖ | ✖ |
| `initiateSalePayment` (cobrança online, `payment.service.ts:309`) | `value = Number(totalRevenue) − Number(couponDiscount)` | ✔ | **✔ subtrai** | ✖ | ✖ | ✖ |
| fidelidade (`loyalty.service.ts:65`) | base = `totalRevenue − couponDiscount` | ✔ | ✔ | ✖ | ✖ | ✖ |
| PDV (`PdvClient` + `/api/pdv/atual`: `total = Number(totalRevenue)`) | `restante = max(0, total − totalPaid − descontoDigitado)` (Number, tolerância 0.005) | ✔ | ✖ | ✔ (digitado, vai ao gate) | ✖ | ✖ |
| `/vendas/[id]` | mostra "Bruto" = `totalRevenue`, "Desconto" = `totalDiscount` derivado; editor aceita qualquer valor | ✔ | ✖ | ✖ | ✖ | ✖ |
| `addSalePayment` | nenhum devido; aceita qualquer `amount > 0` | — | — | — | — | — |

**`canonical payable amount = INDEFINIDO`** enquanto cupom existir: F1.2 exige `Σ pagos ≥ totalRevenue` (bruto) e a cobrança/fidelidade consideram `totalRevenue − couponDiscount` (líquido). Sem cupom (`couponDiscount = 0`) as definições coincidem em `totalRevenue` menos o desconto explícito do PDV.

## 2. Prova (staging, `tests/integration/data-033-fix-hardgate-settlement-target.test.ts`, 3/3)

Venda de site com itens 50.00 e `couponDiscount` 10.00 (forma persistida por `createPublicOrder`):

| Passo | Resultado atual |
|---|---|
| `initiateOnlinePayment({kind:"sale"})` | `createAsaasPayment` recebe **`value: 40`** (cliente deve 40) |
| pagamento manual de **40.00** (o devido) + `completeSaleManually` | **NEGADO**: "Venda ainda não paga (faltam R$ 10,00)" — o gate usa o bruto |
| pagamento manual de **50.00** + `completeSaleManually` | CONCLUIDA com `totalPaid 50`, `couponDiscount 10` → cliente pagou 10 a mais do que a cobrança online cobraria |
| pagamento de 40.00 + `completeSaleManually({explicitDiscount: 10})` | CONCLUIDA — o operador precisa "redigitar" o cupom como desconto explícito |

Um invariante `Σ pagos + amount ≤ devido` teria de escolher: com `devido = totalRevenue` (F1.2) o pagamento de 50 é aceito (e é exatamente o sobrepagamento que se quer impedir); com `devido = totalRevenue − couponDiscount` (cobrança) o pagamento de 40 passa mas a conclusão manual continua negando. **Não se escolhe silenciosamente** (GO §2).

**Exposição em produção hoje:** `couponDiscount > 0` em **0/167** vendas (cupons só nascem em `createPublicOrder`; o cupom de fidelidade R$ 10 é emitido por `concludeSaleCore` a cada 100 pontos e pode ser usado no checkout do site a qualquer momento). Latente, não observado; passa a materializar no primeiro pedido de site com cupom pago por outro meio (PIX manual, cartão na retirada) ou concluído manualmente.

## 3. Novo finding — **DATA-034 · SETTLEMENT TARGET INCONSISTENT (coupon)**

- **Onde:** `assertSaleSettledForCompletion` (F1.2) ignora `couponDiscount`; `initiateSalePayment`/`loyalty` subtraem; `recomputeSaleTotals` não persiste o líquido.
- **Efeito:** venda com cupom não pode ser quitada manualmente pelo valor devido; ou o operador paga o bruto (sobrepagamento de exatamente `couponDiscount`) ou redigita o cupom como desconto explícito (o desconto explícito não é persistido; o DRE registra `totalDiscount` derivado = cupom, e `couponDiscount` também → cupom contado duas vezes em `discount + couponDiscount` do DRE).
- **Classificação:** OPEN · P2 (latente: 0 casos; bloqueia DATA-033 FIX). Não corrigido neste GO.
- **Opções a adjudicar (decisão de domínio, não técnica):**
  - **A (recomendada):** devido canônico = `totalRevenue − couponDiscount` (líquido de cupom), único helper `saleAmountDue(sale)` em `src/domain` (Decimal) usado por F1.2, cobrança, fidelidade, PDV e pelo novo invariante de pagamento; `couponDiscount` continua bruto/líquido separados como hoje (schema 0). F1.2 muda: passa a aceitar quitação em 40 na venda com cupom (é correção de DATA-034 e toca lifecycle — precisa de GO explícito porque F1.2 é boundary de prod).
  - **B:** manter F1.2 bruto e proibir cupom fora do fluxo online (o site com cupom só quita por webhook). Não resolve retirada paga em cartão/PIX manual.
  - **C:** persistir o líquido em `totalRevenue` (subtrair cupom em `recomputeSaleTotals`). Muda relatórios/DRE/fiscal e o significado histórico de `totalRevenue` — não recomendado.

## 4. O que ficou pronto para a implementação (sem editar código)

**4.1 Lock compartilhado da Sale (§4 do GO).** Padrão já aprovado no projeto: claim atômico via `updateMany` condicional (DATA-008/009/010A) — serve para transições de estado, não para somas. Para "somar pagamento sem ultrapassar o devido" a primitive proposta é `lockSaleForUpdate(tx, saleId)` = `SELECT id FROM "Sale" WHERE id = $1 FOR UPDATE` (`tx.$queryRaw`) dentro da mesma `$transaction`, seguida de releitura autoritativa (itens, pagamentos, cupom) e recompute em Decimal; escrita só depois. Todos os writers que alteram `Σ pagos` ou o devido usam o mesmo lock → concorrência serializada por linha da Sale (DATA-033a) e corrida pagamento × redução de item (GO §21) resolvidas pela ordem do lock.

**4.2 Inventário de writers que podem reduzir o devido com pagamento existente (§19):**

| Writer real | Reduz o devido? | Guarda hoje |
|---|---|---|
| `removeSaleItem(itemId)` | sim | só `ensureEditable` (ABERTA) |
| `updateSaleItem(itemId, {quantity, unitPrice})` (redução de qty/preço) | sim | idem |
| `addSaleItem` | não (aumenta) | — |
| `updateSaleHeader` | não (não toca totais) | — |
| cupom (`applyCouponInTransaction`) | só na criação do pedido público (sem pagamento ainda) | n/a |
| desconto explícito do PDV | não altera o devido persistido (só o gate) | — |
| `removeSalePayment` | não reduz o devido (reduz o pago) | ABERTA |
| tools de IA / imports / APIs PDV | nenhum toca itens de venda | — |

**4.3 Regras propostas (Decimal, server-side, dentro do lock):** `addSalePayment`: `amount > 0`, `amount ≤ restante` (restante = devido − Σ pagos; `restante ≤ 0` → deny "venda já quitada"), mensagem "O valor informado (R$ A) é maior que o saldo restante de R$ X."; DINHEIRO: `receivedAmount` opcional, se presente `≥ amount`; não-DINHEIRO: `receivedAmount` presente → deny ("Valor recebido só se aplica a pagamento em dinheiro"); `totalPaid` continua Σ `amount` (troco derivado). `removeSaleItem`/`updateSaleItem`: recalcular devido resultante e exigir `Σ pagos ≤ devido_resultante`, senão "Esta alteração reduziria o valor da venda para menos do que o total já pago (R$ P). Remova ou ajuste o pagamento antes." Aumentos sempre permitidos. Vendas históricas sobrepagadas (O01–O04) continuam legíveis/reportáveis: o invariante só age em novas mutações.

**4.4 Matriz de testes prevista (§7–§12, §14–§16, §21–§23, §32):** exato · parcial · +0.01/+0.05/+3.00 · cumulativo 30+20 ok / +0.01 deny · concorrentes 50∥50 (×5) exatamente 1 · 70∥70 uma · 40∥60 ambas · troco 33/50 → `totalPaid 33` · `receivedAmount` em cartão deny · `receivedAmount < amount` deny · payload fabricado contra `addSalePaymentAction` · redução 100 pago 80 → 70 deny · 100 pago 50 → 70 ok · aumento ok · corrida pagamento 100 ∥ redução para 70 → invariante final · O01–O04 legíveis. Os 4 `it.fails` do doc 143 são promovidos a `it` na implementação.

**4.5 UX prevista (§17):** `/vendas/[id]` ganha "Valor recebido" só para DINHEIRO (troco derivado), não envia `receivedAmount` para cartão/PIX; PDV inalterado na UX (servidor revalida).

## 5. Fronteiras confirmadas (nada tocado)

| Item | Estado |
|---|---|
| O01–O04 | inalterados (`#6`, `#16`, `#127`, `#186`; +3.25) — **DATA-033-R = OPEN / HISTORICAL OVERPAYMENT RECONCILIATION** (finding documental; sem remediação inventada) |
| Provider (webhook Asaas, alocação online, PAY-10) | inalterado; S4 continua desenho futuro |
| PAY-12 | não corrigido; cancelamento/estorno inalterados |
| DATA-030 | não corrigido; recibo online × CashSession inalterados |
| DRE / `totalNet` / `expectedCash` históricos | inalterados |
| KDS / OperationalOrder / F2 | intocados |
| Schema / migrations | delta 0 / 0 (nenhuma opção de §3 exige schema) |

## 6. Testes executados

`data-033-fix-hardgate-settlement-target` 3/3 (novo) · `data-033-overpayment-characterization` 16 + 4 `it.fails` (doc 143, inalterado). Suíte completa não reexecutada (0 runtime alterado); `tsc` 0 nos arquivos novos.

## 7. Veredito e próximo passo

**DATA-033 FIX = STOPPED AT HARD GATE (§2)** — implementação não iniciada porque o valor devido não é canônico (DATA-034). **DATA-033 = CHARACTERIZED / ROOT CAUSE CONFIRMED · DATA-033a = OPEN · DATA-033-R = OPEN · DATA-034 = OPEN (novo)**.

**Decisão pendente do Bruno (uma linha):** adjudicar o devido canônico — recomendação **A**: `devido = totalRevenue − couponDiscount`, helper único `saleAmountDue`, F1.2 alinhado. **Próximo GO recomendado:** "DATA-034 + DATA-033 FIX — amountDue canônico + cap cumulativo + troco server-side + lock da Sale + guarda retroativa" (runtime only, schema 0; F1.2 passa a usar o helper; testes do doc 143 promovidos a verdes; suíte completa; browser `/vendas` e PDV). **PARAR. Não deployar.**
