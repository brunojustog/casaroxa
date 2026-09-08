# 143 — DATA-033 · Semântica de sobrepagamento e invariantes de pagamento (caracterização read-only)

**Data:** 2026-09-08 · **Branch:** `audit/data-033` (worktree `F:\tmp\rcx-kds2`, base `a9d132d` = prod runtime `ee312f1` + testes/docs) · **Modo:** somente leitura em produção; testes de caracterização em staging; **0 fix, 0 runtime, 0 schema, 0 mutação de dados** · **Veredito:** §16–§19.

Nenhum nome/telefone de cliente neste documento; vendas por número interno; casos de sobrepagamento anonimizados `O01…O04`.

## 1. Baseline

| Campo | Valor (19:50:10Z) |
|---|---|
| Runtime prod | `casa-roxa-gestao:release-20260908-kds02-ee312f1`, `/app/COMMIT commit=ee312f1`, restarts 0 |
| Schema | 57 aplicadas, pending 0 |
| Modelos de recebimento (reais) | `Sale` (`totalRevenue`, `totalPaid`, `totalFees`, `totalNet`, `totalDiscount`, `couponDiscount`, `couponId/Code`), `SalePayment` (`method`, `amount`, `feePercent`, `feeAmount`, `netAmount`, `receivedAmount?`, `notes`), `OnlinePayment` (`value`, `status`, `paidAt`, `lastEventRaw`; polimórfico Sale/Raffle/OrderRequest, `saleId @unique`), `CashSession` (`openingFloat`, `cashSales`, `expectedCash`, `countedCash`, `difference`), `CashMovement` (SUPRIMENTO/SANGRIA; prod só SANGRIA 14). Não existem `remaining`, `amountTendered`, `changeAmount`, `unapplied`, crédito de cliente. `PaymentMethod` = DINHEIRO, PIX, CARTAO_CREDITO, CARTAO_DEBITO, APP_IFOOD, APP_OUTRO, OUTRO (sem "ONLINE"). |

## 2. Totais canônicos (`recomputeSaleTotals`, `sales.service.ts`)

Chamada na mesma transação por todo writer de item/pagamento e por `assertSaleSettledForCompletion`:

```
totalRevenue  = Σ SaleItem.totalPrice           (BRUTO — não subtrai desconto nem cupom)
totalCost     = Σ SaleItem.totalCost
totalPaid     = Σ SalePayment.amount            (qualquer método; OnlinePayment NUNCA entra)
totalFees     = Σ SalePayment.feeAmount
totalNet      = totalPaid − totalFees
totalDiscount = max(0, totalRevenue − totalPaid)  (DERIVADO do que faltou; nunca gravado por decisão)
```

Consequências: (a) `totalDiscount` é o **shortfall**, não um desconto decidido — o desconto explícito do PDV (`concludeSaleInputSchema.discount`) só é usado no predicado de quitação e **não é persistido**; (b) `couponDiscount` (só pedido público) não entra em `totalRevenue` (bruto) — `payment.service.initiateSalePayment` cobra `totalRevenue − couponDiscount` e `loyalty` usa a mesma base; (c) `remaining` não existe: `assertSaleSettledForCompletion` calcula `totalRevenue − totalPaid − descontoExplícito` e exige ≤ 0 (`totalPaid ≥ totalRevenue` passa, **inclusive com excesso**); (d) o PDV calcula `restante = max(0, total − totalPaid − desconto)` em `Number` no cliente. Prod: `totalPaid = Σ SalePayment.amount` em 167/167 vendas (cache = ledger); `totalRevenue = Σ itens` em 167/167 (os 32 "mismatches" da fórmula itens − desconto são exatamente o `totalDiscount` derivado).

## 3. Recon de produção (numeric exato, read-only)

| Métrica | Valor |
|---|---|
| Sales | **167** (ABERTA 1 · CONCLUIDA 158 · CANCELADA 8) |
| `totalPaid > totalRevenue` (overpaid) | **4** (todas CONCLUIDA) |
| exact-paid | 129 (CONCLUIDA 123 · CANCELADA 5 · ABERTA 1) |
| underpaid | 34 (CONCLUIDA 31 · CANCELADA 3) — nas 31 CONCLUIDA, `totalDiscount = revenue − paid` em 31/31 (desconto derivado); 18 PDV; 1 com `totalPaid = 0` e pagamento online RECEIVED (`#104`, revenue 9.90) e 1 com revenue 0 (`#176`) |
| SalePayment | 160 (CARTAO_CREDITO 41 · CARTAO_DEBITO 45 · DINHEIRO 38 · PIX 36); `receivedAmount` preenchido em 7 (3 com troco, 4 iguais), nulo em 153 |
| pagamento único > revenue | 4 (= os overpaid); vendas com >1 pagamento 2 (ambas multi-método); candidatos a duplicata (mesma venda/método/valor em 60 s) 0 |
| OnlinePayment de Sale | 3 (RECEIVED 2, OVERDUE 1); `value ≠ totalRevenue` 0; `value > totalRevenue` 0; evento (`lastEventRaw.payment.value`) ≠ `value` 0; RECEIVED com SalePayment espelhado 1 (PIX manual) |
| Overpaid por grupo | método CARTAO_CREDITO 1 · CARTAO_DEBITO 1 · DINHEIRO 1 · PIX 1; source LOJA 2 · WHATSAPP 1 · OUTRO 1; `openedInPdv=false` 4/4; vinculada a OrderRequest 1/4; OnlinePayment 0/4; status CONCLUIDA 4/4; `receivedAmount` nulo 4/4; idade >30 d 2 · 7–30 d 1 · <7 d 1 |
| Pagamentos do PDV (`openedInPdv`) | 79, `amount > revenue` **0**, `amount = revenue` 60 (restante exato); não-PDV 81, `amount > revenue` **4** |

## 4. Casos de sobrepagamento

| Caso | Venda | Data (SP) | Origem | Método | `totalRevenue` | `totalPaid` | Excesso | Estrutura |
|---|---|---|---|---|---|---|---|---|
| O01 | `#6` | 01/08 | LOJA (balcão, não PDV) | CARTAO_CREDITO | 47.95 | 48.00 | **0.05** | 1 pagamento, fee 0, itens 8.00 + 39.95 (0,5 × 79.90) |
| O02 | `#16` | 02/08 | LOJA (não PDV) | CARTAO_DEBITO | 54.90 | 55.00 | **0.10** | 1 pagamento (04/08), fee 0, 1 item |
| O03 | `#127` | 30/08 | OUTRO, **vinculada a encomenda** | PIX (manual) | 106.90 | 109.90 | **3.00** | 1 pagamento, itens 99.90 + 7.00; sem OnlinePayment |
| O04 | `#186` | 06/09 | WHATSAPP | DINHEIRO | 62.90 | 63.00 | **0.10** | 1 pagamento, `receivedAmount` nulo, itens 54.90 + 8.00 |

Soma dos excessos: **3.25**. `totalNet` acompanha o excesso (fees 0) → entra no DRE (§13).

## 5. Timeline e causa por caso (evidência persistida; sem inferência além dela)

| Caso | Sale criada → pagamento → conclusão | Desconto/cupom | Classe |
|---|---|---|---|
| O01 | 17:24 criada; itens 17:27/17:28; pagamento 17:29:02 (48.00); concluída 17:29:15 | 0 / 0 | **single payment > remaining** (valor arredondado para cima: 47.95 → 48) |
| O02 | 02/08 criada e item; pagamento 04/08 14:18:26 (55.00); concluída 14:18:35 | 0 / 0 | **single payment > remaining** (54.90 → 55) |
| O03 | 13:10 criada com 2 itens (aprovação de encomenda); pagamento 15:43:39 (109.90); concluída 15:43:45 | 0 / 0 | **single payment > remaining**; diferença exata de 3.00 sem item/desconto correspondente — motivo **não inferível** dos dados (possível valor cobrado a mais por item não lançado, ou digitação); classificado `other/unknown` |
| O04 | 13:16 criada com 2 itens; pagamento 16:52:56 (63.00 DINHEIRO, sem `receivedAmount`); concluída 16:53:01 | 0 / 0 | **single payment > remaining** em dinheiro: o valor entregue foi gravado como `amount` (troco de 0.10 não representado) |

Não há: pagamentos múltiplos cumulativos, desconto alterado após pagamento, duplicata, webhook + manual, nem artefato de arredondamento (excessos 0.05/0.10/3.00 são valores reais digitados). Os 4 vieram do editor de pagamentos de `/vendas/[id]` (único writer que aceita valor livre; §6) — `receivedAmount` nulo em 4/4 e `openedInPdv=false` em 4/4 comprovam que **não** passaram pelo PDV. Todos os 4 foram depois concluídos pelo predicado de quitação (`totalPaid ≥ totalRevenue` passa).

## 6. Inventário de writers de pagamento

| Entrypoint | Camada | Autorização | Validação de valor | Validação de restante | Transação | Idempotência/claim |
|---|---|---|---|---|---|---|
| `addSalePaymentAction(saleId, raw)` → `addSalePayment` | server action → service | `requireAuth()` (ADMIN **e** OPERADOR) | Zod `positivePrice` (> 0); `feePercent` 0–100; `receivedAmount ≥ 0` opcional | **nenhuma** (aceita qualquer valor; venda deve estar ABERTA — `ensureEditable`) | `$transaction`: insert + `recomputeSaleTotals` | **nenhuma** (sem lock/claim; concorrentes ambos persistem — §8) |
| PDV (`PdvClient` → `addSalePaymentAction`) | client | idem | client envia `amount = restante` (nunca maior) e `receivedAmount` só em DINHEIRO; alerta se recebido < restante | só no cliente (`restante` em `Number`, tolerância 0.005) | idem | idem |
| `/vendas/[id]` (`SalePaymentsEditor` → `addSalePaymentAction`) | client | idem | `value > 0` | **nenhuma** (valor livre) — **origem dos 4 casos** | idem | idem |
| `removeSalePaymentAction` → `removeSalePayment` | action → service | `requireAuth()` | — | — (só ABERTA) | `$transaction` + recompute | — |
| Webhook Asaas (`handlePaymentWebhook`) | route → service | token do webhook | **não compara `payment.value` do evento com `OnlinePayment.value`** (só `status`); não cria `SalePayment`; não altera `totalPaid` | n/a | `$transaction`: claim `updateMany status ∉ {RECEIVED,CONFIRMED}` (DATA-006) + `concludeSaleCore` (sem predicado de quitação) | claim atômico por `OnlinePayment` |
| Checkout público / PDV PIX (`initiateSalePayment`) | route/action → service | público (capability) / auth | `value = totalRevenue − couponDiscount` (Number), mínimo Asaas | n/a (cria cobrança, não recebimento) | — | 1 `OnlinePayment` por Sale (`saleId @unique`) |
| Tools de IA (`tools.write.ts`) | — | — | **não existe** tool de pagamento | — | — | — |
| Imports/admin (`/api/pdv/*`, exporters) | — | — | somente leitura | — | — | — |

Observação RBAC: registrar/remover pagamento é OPERADOR-permitido (coerente com PDV); não é finding deste GO.

## 7. `addSalePayment` — respostas diretas (provado por teste, §18)

| Pergunta | Resposta hoje |
|---|---|
| aceita `amount > remaining`? | **SIM** (47.95 → 48.00 aceito; `totalPaid 48`, `totalDiscount 0`; conclusão passa) |
| aceita pagamento com venda já quitada? | **SIM** (50 + 50 → `totalPaid 100`) |
| aceita segundo pagamento concorrente? | **SIM** (ver §8) |
| recomputa totais dentro da transação? | SIM (`recomputeSaleTotals` na mesma tx) |
| locks/claims? | **NÃO** (nenhum `FOR UPDATE`/`updateMany` condicional; só `ensureEditable` lê `status`) |

## 8. Concorrência

Restante 50; `Promise.all(addSalePayment 50 PIX, addSalePayment 50 DINHEIRO)` → **ambos persistidos**, `totalPaid = 100` (teste "CONCORRÊNCIA"). READ COMMITTED sem lock: cada tx insere e recomputa sobre o que vê; a segunda recomputa 100. **Subfinding DATA-033a (atomicidade de pagamento)** — mesma família de DATA-001/008/009 ("ler→checar→escrever" sem claim); registrado separadamente da semântica.

## 9. PDV e troco

Fluxo real (`PdvClient` + `SalePayment.receivedAmount`): venda 33, cliente entrega 50 em dinheiro → cliente envia `amount = 33` (restante) e `receivedAmount = 50`; `troco = receivedAmount − amount = 17` é **derivado** (exibido no PDV, no cupom e na tela do cliente); `totalPaid = 33`; `computeCashSales` (caixa) soma `amount`, não o entregue → gaveta esperada considera que o troco saiu. Ou seja, **o PDV já implementa S2** (cash tender separado). Prod: 3 pagamentos com `receivedAmount > amount` (`#9` 54.90/55.00, `#41` 69.90/70.00, `#75` 14.00/15.00), 0 pagamentos de PDV com `amount > revenue`. Lacuna: a regra é **só client-side** — o servidor aceita `amount > restante` e `receivedAmount < amount` de qualquer chamador (teste); e o balcão/`/vendas` não tem campo de "recebido", por isso O04 gravou 63.00 como `amount`.

## 10. Cartão

Não há cenário legítimo de `amount > remaining` no domínio atual: a taxa é representada por `feePercent/feeAmount/netAmount` (snapshot das Settings ou override), separada do `amount`; `totalNet = totalPaid − totalFees`. O01/O02 (cartão, fee 0.00 — Settings com taxa 0 na data ou override 0) foram digitação de valor arredondado, não taxa. Não confundir `netAmount` com "pago": o cliente pagou `amount`.

## 11. PIX / online (provider)

| Quantidade | Onde | Regra |
|---|---|---|
| esperado | `OnlinePayment.value` = `totalRevenue − couponDiscount` no `initiate` | autoridade local |
| recebido (provider) | `payload.payment.value` do webhook | **ignorado** — só `status` é lido; o valor fica apenas em `lastEventRaw` |
| alocação na Sale | **nenhuma**: não há `SalePayment` espelho; `totalPaid` permanece 0; a Sale é concluída por `concludeSaleCore` sem predicado de quitação | `totalDiscount` derivado vira `= totalRevenue` (ex.: `#104` 9.90 "de desconto") |

Testes (§18): provider envia 12.00 para esperado 9.90 → `value` 9.90 mantido, `lastEventRaw` 12.00, 0 `SalePayment`, `totalPaid 0`, CONCLUIDA, `totalDiscount 9.90`. Replay do mesmo webhook → claim DATA-006 nega, nada somado. Manual **depois** do webhook → negado (CONCLUIDA não é editável). Manual **antes** do webhook (venda ABERTA) → aceito e depois o webhook conclui: `totalPaid 9.90` + `OnlinePayment RECEIVED` = o mesmo dinheiro pode estar representado duas vezes se ambos forem reais (é o perfil da 1 venda de prod RECEIVED com SalePayment PIX). Prod: 0 casos de valor do provider ≠ esperado (`value` = revenue em 3/3; evento = `value` em 3/3). **Separação:** "provider genuinamente enviou mais" (nunca observado; fato preservável só em `lastEventRaw`) ≠ "processamento duplicado" (bloqueado por DATA-006).

## 12. Multi-pagamento / split

Suportado (N `SalePayment` por Sale; prod 2 vendas multi-método; PDV registra o restante por método e permite vários). O invariante tem de ser **cumulativo** (`Σ amount ≤ totalRevenue`), não por pagamento (teste: 30 + 30 sobre 50 aceito hoje → 60).

## 13. Desconto e cupom

- **Desconto:** não existe escrita de desconto sobre `totalRevenue`; o PDV envia desconto explícito só na conclusão (gate) e o valor persistido é o derivado `max(0, revenue − paid)`. Portanto "reduzir totalRevenue depois do pagamento" acontece por **edição/remoção de item** enquanto ABERTA (`updateSaleItem`/`removeSaleItem`, ambos permitidos com pagamentos existentes): pago 50 → item reprecificado 40 → `totalPaid 50 > totalRevenue 40`, conclusão passa (teste). Prod: 19 vendas com desconto derivado e `Sale.updatedAt` > último pagamento (aproximação; inclui a própria conclusão) — sem evidência de edição de item após pagamento nos 4 casos (todos os itens criados antes do pagamento).
- **Cupom:** `couponDiscount` só é gravado na criação do pedido público (`public-order.service`); não há aplicação/remoção após pagamento; não altera `totalRevenue` (bruto). Prod: 0 vendas com cupom. Cancelamento/cupom (finding conhecido) não tocado.

## 14. Precisão

Servidor: `toDecimal`/`sumDecimal`/`Prisma.Decimal`, colunas `Decimal(14,2)`, `toFixed(2)` na escrita (`10.004 → 10.00`; `10.005` depende do binário do `toFixed`), comparações exatas no predicado. Cliente PDV: `Number` com tolerância `0.005` em `restante`/`canConclude`; `Number(sale.total − totalPaid)`. `payment.service`: `Number(totalRevenue) − Number(couponDiscount)` e `× 100` para centavos (risco teórico de `x.xx5`). Recon: os 4 excessos são 0.05/0.10/0.10/3.00 — **sobrepagamentos reais**, nenhum artefato de 0.001; nenhuma diferença provider × local. Invariantes devem ser Decimal (centavos) server-side; a tolerância 0.005 do cliente não deve virar regra de domínio.

## 15. Efeitos do sobrepagamento hoje

| Superfície | Efeito |
|---|---|
| `Sale.status` / gate de conclusão | passa (`totalPaid ≥ totalRevenue`); excesso invisível |
| DRE (`financial.service`) | `revenue = Σ totalRevenue` (bruto, não afetado); **`netRevenue = Σ totalNet` inclui o excesso** (+3.25 em prod); `discount = Σ totalDiscount` derivado (inclui "descontos" de vendas online com `totalPaid 0`, ex. `#104` 9.90 — relação DATA-030) |
| Caixa (`computeCashSales`) | soma `SalePayment.amount` DINHEIRO de vendas CONCLUIDA por `createdAt` do pagamento → O04 infla `expectedCash` em 0.10 (se o troco foi dado) |
| Fidelidade | base = `totalRevenue − couponDiscount` → **não afetada** por `totalPaid` |
| Histórico do cliente / relatórios por método | `SalePayment.amount` → mostram o valor a maior |
| Cancelamento (`cancelSale`) | pagamentos ficam (prod: 2 canceladas com `totalPaid > 0`), sem estorno/marcação — PAY-12 |
| Reabertura (`reopenSale`, NOT APPROVED) | mantém pagamentos; recompute só ao editar |

## 16. Relação com PAY-12 e DATA-030

- **PAY-12:** cancelar venda com pagamento (manual ou online) não estorna nem marca; com sobrepagamento, o valor a estornar seria `totalPaid` (incl. excesso) e não `totalRevenue` — reconciliação fica mais ambígua; um eventual `unapplied` precisaria ser considerado no estorno. Dependência registrada; não corrigido.
- **DATA-030:** recebimentos online não têm `SalePayment` → não entram em caixa nem em `totalPaid` (e inflam `totalDiscount`); sobrepagamento manual em DINHEIRO entra no caixa pelo `amount` a maior. Qualquer semântica de alocação online (S4) deve nascer coordenada com DATA-030. Relação registrada; não corrigido.

## 17. Semânticas possíveis (avaliação)

| | Regra | Prós | Contras / lacunas |
|---|---|---|---|
| **S1 — proibido** | `Σ SalePayment.amount ≤ totalRevenue`; pagamento acima do restante = DENY | simples; sem schema; elimina os 4 casos; casa com o PDV (que já envia o restante) | precisa de S2 para dinheiro (senão o balcão volta a gravar o entregue); exige claim para concorrência |
| **S2 — cash tender separado** | `amount ≤ restante`; `receivedAmount ≥ amount` só em DINHEIRO; troco derivado | **já é o modelo do PDV e do schema** (`receivedAmount`); zero schema | a UI de `/vendas` não tem campo "recebido"; validação hoje é só client-side |
| S3 — crédito do cliente | excesso vira saldo do cliente | cobre "deixa o troco" / vale | exige modelo de crédito (schema, ledger, consumo) — sem demanda observada (excessos de centavos) |
| **S4 — dinheiro não alocado** | fato preservado; excesso explicitamente `unapplied` / a reconciliar | único que representa "provider enviou a mais" sem apagar fato | exige schema; 0 ocorrências em prod; só faz sentido para provider |

Por canal: **manual (`/vendas`, balcão)** → S1+S2; **PDV** → S2 (já); **provider** → fato preservado (PAY-10) + alocação = `min(value, esperado)`; excesso (nunca observado) → S4 quando/se existir; hoje: alerta administrativo (log/push como PAY-10), sem schema.

## 18. Testes de caracterização (`tests/integration/data-033-overpayment-characterization.test.ts`, staging, primitives reais)

**16 verdes (comportamento atual) · 4 `it.fails` (invariantes candidatos, RED registrado — passam enquanto o runtime viola; ao corrigir, promover a `it`).**

| Caso (GO §21) | Resultado hoje |
|---|---|
| exatamente o restante | `totalPaid = revenue`, `totalDiscount 0`, conclusão ok |
| abaixo do restante | `totalDiscount` derivado = gap; conclusão negada sem desconto explícito; aceita com desconto = gap (não persistido em separado) |
| acima do restante | **aceito** (48 sobre 47.95); RED S1 |
| segundo pagamento acima do acumulado | **aceito** (30 + 30 sobre 50); RED S1 cumulativo |
| venda já quitada recebe mais | **aceito** (100 sobre 50) |
| concorrentes A=50 ∥ B=50 sobre 50 | **ambos persistidos** (100); RED atomicidade |
| remoção de pagamento | única correção hoje; só ABERTA (CONCLUIDA nega) |
| troco (PDV) | `amount 33` / `receivedAmount 50` / `totalPaid 33`; caixa soma 33 |
| servidor sem guarda do PDV | aceita `amount 50 > restante 33` e `receivedAmount 20 < amount` |
| desconto/edição após pagamento | reprecificar 50→40 ou remover item com pagamento: `totalPaid > totalRevenue`, conclusão ok; RED retroativo |
| provider > esperado | `value` local mantido, evento em `lastEventRaw`, 0 SalePayment, `totalPaid 0`, CONCLUIDA, `totalDiscount = revenue` |
| replay do webhook | claim DATA-006; nada somado |
| manual após webhook | negado (CONCLUIDA) |
| manual antes do webhook | aceito + webhook conclui (dupla representação possível) |
| precisão | `10.004 → 10.00`; Decimal exato |

Suíte completa não reexecutada (nenhum runtime alterado); `tsc` 0 no arquivo.

## 19. Decisão recomendada, schema e próxima fase

| Decisão | Recomendação |
|---|---|
| manual payment invariant | **S1 cumulativo, server-side, Decimal**: em `addSalePayment`, dentro da tx e após lock da Sale, `Σ amount (existentes) + amount ≤ totalRevenue` (revenue recalculado dos itens na hora); acima → `BusinessError` humano ("valor maior que o restante de R$ X"); venda quitada → deny |
| cash tender semantics | **S2 (já do PDV), promovida a regra de servidor**: `receivedAmount` só com DINHEIRO; `receivedAmount ≥ amount`; troco = `receivedAmount − amount` derivado; `/vendas` passa a oferecer "recebido" para dinheiro (fase de implementação, não agora) |
| provider overpayment semantics | fato preservado (PAY-10) + alocação `min(value_evento, esperado)`; excesso (`value_evento > esperado`) → **exceção administrativa** (log + push, como PAY-10), sem mutação e sem schema; S4 (`unapplied`) só se o excesso for observado — coordenar com DATA-030 (alocação online em `totalPaid`) |
| concurrent payment invariant | claim atômico na Sale (`SELECT … FOR UPDATE` da linha da Sale na tx, ou `updateMany` condicional sobre um contador), padrão DATA-008/009; de dois pagamentos que cobrem o mesmo restante só um persiste |
| retroactive discount rule | `updateSaleItem`/`removeSaleItem` com pagamentos existentes: permitido só se `Σ pagos ≤ novo totalRevenue`; senão deny ("ajuste/remova o pagamento antes"); desconto explícito continua só no gate |
| schema required | **NÃO** para S1 + S2 + concorrência + regra retroativa (usam `receivedAmount` e lock). **SIM apenas para S4** (representar excesso do provider): menor opção = `Sale.unappliedPaid Decimal(14,2) default 0` (+ leitura no read model/relatórios), sem tabela nova — **não criar agora** |
| dados históricos | O01–O04 (3.25 no total) e os 31 "descontos derivados" ficam como estão; qualquer ajuste é decisão administrativa (fora deste GO) |

**DATA-033 = CHARACTERIZED / ROOT CAUSE CONFIRMED:** `addSalePayment` não valida restante nem serializa; os 4 casos são pagamentos únicos digitados acima do total no editor de `/vendas` (3 arredondamentos de centavos, 1 de R$ 3,00 sem causa inferível). Subfinding **DATA-033a** (atomicidade) aberto. **Próximo GO recomendado:** "DATA-033 FIX — invariante cumulativo + troco server-side + claim atômico + regra retroativa" (runtime only, schema 0, testes RED→GREEN promovendo os 4 `it.fails`), sem tocar PAY-12/DATA-030/reopen. **PARAR. Não implementar.**
