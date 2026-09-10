# 163 — PAY-12a fix + PAY-12 exceção financeira interina · Cancelamento canônico e visibilidade de recebimento

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` (rc `rc/data-034-033`) · **Commit runtime+testes:** `6c444b5` · **Produção:** runtime `a69814d`, schema 58 (intocada; sem deploy) · **PAY-13a:** DEPLOYED / CANARY PENDING · **Schema delta:** 0 · **Migrations:** 58 (nenhuma nova) · **Mutações em produção por este GO:** 0.

Escopo: (1) eliminar o bypass W3 de estoque/fidelidade/ator no cancelamento de encomenda; (2) rota única e canônica para cancelar Sale vinculada; (3) tornar visível ao admin o cancelamento com recebimento não reconciliado; (4) preservar todos os fatos financeiros. **Não** implementa refund, não chama o Asaas, não cria ledger, não altera schema/caixa, não toca PAY-13a/b.

## 1. Core canônico (§1–§3)

`cancelSaleCore(tx, saleId, userId, reason)` extraído de `cancelSale` (`sales.service.ts`) — único lugar que aplica os efeitos, na transação do chamador: claim atômico DATA-010A, reversão de estoque (AJUSTE `SALE_CANCEL` por SAIDA), estorno de fidelidade DATA-019 (mesma tx), liberação de reserva de pré-venda, `cancelledById`. Idempotente: Sale já CANCELADA → no-op (retorna a venda; não re-reverte). **Não** toca pagamentos. `cancelSale(saleId, userId, reason)` passou a ser um wrapper que abre a transação e delega ao core, preservando o contrato público W1/W2: cancelar venda já CANCELADA lança `"Venda já está cancelada."`.

Ordem de locks (linked cancel): `setOrderRequestStatus` claim (updateMany) na OrderRequest → dentro da mesma tx, `cancelSaleCore` claim na Sale. Sem inversão em relação à ordem já estabelecida (OrderRequest antes de Sale, como em `concludeSaleCore` na entrega). Efeitos puramente locais → tudo numa transação, rollback atômico.

## 2. W3 era o bug (§2, §4, §5)

Antes: `setOrderRequestStatus(…,"CANCELADA")` fazia `tx.sale.update({ status: CANCELADA, cancelReason: "Encomenda cancelada" })` — sem estoque, sem fidelidade, sem `cancelledById`. Agora chama `cancelSaleCore(tx, req.saleId, userId, "Encomenda cancelada")` (import adicionado de `./sales.service`), com guarda de invariante: cancelar encomenda com Sale vinculada exige `userId` (o action de CANCELADA exige ADMIN e sempre passa o ator).

| Caso | Resultado |
|---|---|
| OrderRequest PRONTA + Sale CONCLUIDA → cancelar | Sale CANCELADA · OrderRequest CANCELADA · estoque revertido **exatamente 1×** · fidelidade estornada **1×** · reserva liberada 1× · `cancelledById` = ator · pagamentos intocados |
| OrderRequest + Sale ABERTA → cancelar | sem reversões fabricadas: `SALE_CANCEL` 0, REVERSAL 0 (nada consumido/creditado); Sale CANCELADA, ator gravado |

## 3. Idempotência (§6)

- Sequencial (cancel ×2): 2ª chamada de `cancelSale` lança "já está cancelada" (W1); via encomenda, 2ª transição é no-op (`didTransition:false`); `cancelSaleCore` é no-op se já CANCELADA. Reversões nunca duplicadas.
- Concorrente (cancel A ‖ cancel B na mesma encomenda): o claim DATA-010B da OrderRequest serializa — um vencedor chama o core, o outro recebe count 0 e sai idempotente. Medido: `SALE_CANCEL` = 1, REVERSAL = 1.

## 4. Regressões W1/W2/W4/W5 (§7–§9)

- **W1** (admin direto): efeitos idênticos aos validados (DATA-010A claim, DATA-019 estorno, AJUSTE 1×, `cancelledById`); throw em cancelamento duplo preservado. Suítes DATA-010A/DATA-019 verdes.
- **W2** (tool de IA `cancel_sale`): chama `cancelSaleService` = `cancelSale` = mesmo core. Nenhum segundo caminho de efeitos criado. **Política de aprovação de IA não alterada** neste GO. Verificação: o tool já exige `requiresRole: ADMIN` e é `destructive` (confirmação textual); ele **não** passa pela fila `AiActionApproval` — isso é o comportamento pré-existente e documentado (doc 162 e CLAUDE.md: "chat tools do not route through the approval queue"), consistente com a policy vigente. **Nenhum bypass novo de aprovação previamente exigida** → nenhum finding novo aberto por este eixo.
- **W4** `rejectOrderRequest`: só PENDENTE (sem Sale vinculada com efeitos) — não precisa do core. **W5** `cleanupExpiredReservations`: só cancela Sale ABERTA de reserva expirada **e** sem OnlinePayment capturável (guard `paymentBlocksRelease`) — nunca cancela venda paga/concluída. Nenhum dos dois pode cancelar Sale com efeitos já aplicados. Sem STOP.

## 5. Fatos de pagamento preservados (§10) — hard rule

`cancelSaleCore` não escreve em `SalePayment` nem `OnlinePayment`; status do provedor, `paidAt`, `receivedAmount` intactos; nenhum pagamento apagado; nenhum refund fictício. Teste dedicado: `SalePayment` antes = depois (id/method/amount), `totalPaid` inalterado.

## 6. Exceção financeira derivada (§11–§12) — `classifyCancelledReceipt`

`src/domain/payable.ts` (puro, zero Prisma, zero schema). Marca `CANCELLED_WITH_UNRECONCILED_RECEIPT` quando `saleStatus === "CANCELADA"` **e** (`Σ SalePayment.amount > 0` — via `Sale.totalPaid` denormalizado — **ou** `OnlinePayment.status ∈ {RECEIVED, CONFIRMED}`). `PENDING`/`OVERDUE` **não** são recebimento (pertencem a PAY-10/PAY-13b). Estados de provedor `REFUNDED`/`CANCELLED`/`FAILED` **não** contam como recebimento online: uma cobrança REFUNDED sem `SalePayment` local **não** é marcada (evita read-model incompatível com refund já ocorrido); mas se houver `SalePayment` local > 0, permanece marcada pelo recebimento local. Retorna `{ flagged, reasons: (LOCAL_PAYMENT|ONLINE_RECEIVED)[], localPaid, onlineReceived }`. 11 testes unit cobrindo a matriz.

## 7. Superfícies admin (§13–§14)

- **`/vendas/[id]`** (`page.tsx`): banner vermelho `data-testid="pay12-cancelled-receipt"` quando `flagged` inclui `LOCAL_PAYMENT` (dinheiro/cartão/PIX manual — antes invisível). Copy: *"⚠ Venda cancelada com pagamento registrado. Recebimento de R$ X continua registrado nesta venda e não há devolução registrada no sistema. Confira a devolução/reconciliação financeira (dinheiro na gaveta, estorno no cartão ou PIX de volta) — o sistema não registra a devolução automaticamente."* **Não** afirma "cliente deve receber" (pode ter havido devolução externa não registrada). O caso online-recebido continua coberto pelo banner PAY-10 já existente (`lateAfterCancel`), evitando banner duplicado.
- **`/vendas`** (`page.tsx` + `SalesTable.tsx`): badge `danger` `data-testid="pay12-reconcile-badge"` "Pagamento a reconciliar" ao lado do status quando `flagged` (qualquer razão), sem abrir a venda. `listSales` passou a incluir `onlinePayment.status`. Status persistido não alterado.

## 8. Validação em navegador (§29) — staging

Dev server do worktree (`npm run dev -- -p 3100`, `.env.local` → staging 5544), sessão ADMIN via JWT mintado (nunca senha). 4 fixtures CANCELADAS (removidas ao fim):

| Fixture | `/vendas` badge | `/vendas/[id]` banner | refund enganoso |
|---|---|---|---|
| sem recebimento | ausente | ausente | — |
| cartão 50,00 | "Pagamento a reconciliar" | `pay12-cancelled-receipt` (R$ 50,00) | 0 |
| PIX manual 30,00 | "Pagamento a reconciliar" | `pay12-cancelled-receipt` | 0 |
| OnlinePayment RECEIVED 60,00 | "Pagamento a reconciliar" | PAY-10 (online) | 0 |

Console sem erros; nenhuma mensagem de "devolução concluída/realizada". Screenshots capturados (lista com 3 badges; detalhe do cartão com o banner).

## 9. Caixa e relatórios (§18–§19) — mitigação, não reconciliação

- **Caixa:** `computeCashSales`, `CashSession`, `CashMovement` **não** alterados. **A devolução física não é inferível pelo sistema** — o cancelamento reduz o esperado (só DINHEIRO, já hoje) sem exigir saída de caixa; se o dinheiro não voltou, sobra física. Por isso PAY-12 permanece OPEN também por este eixo.
- **Relatórios:** DRE/dashboard/relatório por forma de pagamento **não** corrigidos. Confirmado: venda cancelada segue excluída (filtros `status=CONCLUIDA`), fato de pagamento segue persistido, e a exceção agora é visível nas superfícies de venda do admin. Mitigação de visibilidade, não reconciliação contábil final.

## 10. Projeção em produção (§22) — read-only

| Métrica | Valor |
|---|---|
| cancelled-with-receipt (read-model) | **2** — `#1` CARTAO_CREDITO R$ 79,90 · `#21` CARTAO_CREDITO R$ 29,90 |
| total recorded receipt | **R$ 109,80** |
| outra classe (CANCELADA + OnlinePayment não recebido) | **1** — `#80` OVERDUE (PAY-13b/PAY-10; não é recebimento) |
| canceladas totais | 8 (6 sem recebimento) |

Estado de prod inalterado por este GO: canário 0 desde `CANARY_ENABLE_AT`, `OnlinePayment` total 3, migrations 58, runtime `a69814d`, restarts 0. (`Sale.updatedAt` mais recente é de operação orgânica da loja em 2026-09-10 — nenhuma escrita deste GO.)

## 11. Gates (§25–§28)

| Gate | Resultado |
|---|---|
| PAY-12a integração (novo) | 5/5 |
| unit (inclui 11 novos de `classifyCancelledReceipt`) | 14 arquivos / 148 |
| components | 8 / 46 |
| security | 22 / 189 |
| full integration | 56 / 440 (0 falhas; regressões DATA-010A/019/018/031-032, PAY-10/13/13a, UX-KDS, OperationalOrder, outbox verdes) |
| tsc / lint | 0 / 0 |
| npm audit (prod e dev) | 0 / 0 |
| next / sharp / js-yaml | 15.5.24 / 0.35.4 / 4.3.2 (inalterados) |
| expected fails / waiver | 0 / 0 |
| schema delta / migrations | 0 / 0 |

Runtime files: 6 (`payable.ts`, `sales.service.ts`, `order-request.service.ts`, `vendas/page.tsx`, `vendas/[id]/page.tsx`, `SalesTable.tsx`), +138/−14.

## 12. Status

- **PAY-12a = FIXED IN STAGING** (W3 passa pelo lifecycle canônico; estoque/fidelidade/ator corretos; idempotente; regressões verdes).
- **PAY-12 = MITIGATED IN STAGING / REFUND-RECONCILIATION PRIMITIVE STILL OPEN** — a exceção é visível, mas não há ledger de devolução nem representação de refund; ambiguidade de caixa (devolução física não inferível) e de relatório (recebimento não reportado) preservadas de propósito. **Não** é FIXED.
- **PAY-13a** = DEPLOYED / CANARY PENDING (inalterado). **PAY-13b** = OPEN / DESIGNED. **DATA-033-R** O01/O02/O04 = accepted / no rewrite; **O03** = WAITING_EXTERNAL_INPUT. **DATA-030** OPEN.

**RC recomendado:** SIM — slice pequeno, runtime-only, schema 0, gates verdes; candidato natural a um RC BUILD schema58+PAY-12a sobre `a69814d` (o runtime já em produção só ganha o fix de cancelamento e a visibilidade). **Próximo GO recomendado:** "PAY-12a RC BUILD + DEPLOY" (clean-room, artefato único, sem migration nova — o schema já é 58 em prod) **ou**, se o PO preferir acumular, seguir para o ledger de devolução (P2, `REFUND_REQUIRED`) junto com PAY-13b/DATA-030. **PARAR. Não deployar.**
