# 162 — PAY-12 · Cancelamento de venda já recebida (refund/void) — CARACTERIZAÇÃO READ-ONLY

**Data:** 2026-09-09 · **Produção:** runtime `a69814d`, schema 58 · **PAY-13a:** DEPLOYED / CANARY PENDING (0 `OnlinePayment` desde 17:35:52Z) · **Mutações em produção:** 0 (só leituras; totais Sale 167 / SalePayment 160 / OnlinePayment 3 / StockMovement 1445 / Loyalty 51 / CashMovement 14, `max(updatedAt)` 06/09 inalterados) · **Staging:** cenários executados com fixtures `pay12c-` e removidos (0 vendas/OP/sessões residuais) · **Código:** delta 0 (arquivo de caracterização temporário, não commitado).

Definição: **PAY-12 = venda/pagamento já recebido financeiramente, seguido de cancelamento administrativo, sem refund/void/reconciliação no provedor ou representação local de devolução.**

## 1. Writers de cancelamento (§1)

| # | Writer | Entrada | Autorização | Transação/lock | Efeitos revertidos | Provedor | SalePayment | OnlinePayment | Loyalty | Estoque | Outbox/mensagens |
|---|---|---|---|---|---|---|---|---|---|---|---|
| W1 | `cancelSale` (`sales.service`) | `/vendas/[id]` via `cancelSaleAction` | **ADMIN** (`requireRole`) | 1 tx; claim atômico `updateMany where status=lido` (DATA-010A); sem `FOR UPDATE` | se estava CONCLUIDA: estoque (AJUSTE `SALE_CANCEL` por SAIDA) + fidelidade (REVERSAL, DATA-019) + libera reserva de pré-venda | **nenhuma chamada** | **intocado** (linhas, `totalPaid`, `totalNet` permanecem) | **intocado** (status do provedor permanece) | REVERSAL(EARN) sempre; REVERSAL(REDEEM)+invalida cupom se não usado | AJUSTE 1× por SAIDA | `LOYALTY_REVERSAL` (WhatsApp ao cliente, só se havia EARN); **nenhuma** mensagem de cancelamento/estorno |
| W2 | AI tool `cancel_sale` (`tools.write.ts`) | chat IA | `requiresRole: ADMIN`, `destructive: true` (confirmação só textual) | delega a W1 | = W1 | = W1 | = W1 | = W1 | = W1 | = W1 | = W1 (sem passar por `AiActionApproval`) |
| W3 | `setOrderRequestStatus(…, "CANCELADA")` (`order-request.service`) | `/pedidos`/encomendas | **ADMIN** para CANCELADA (action) | 1 tx; claim atômico no `OrderRequest` (DATA-010B); permitido de PENDENTE/APROVADA/EM_PRODUCAO/**PRONTA** | **`tx.sale.update` plano** → Sale CANCELADA com `cancelReason="Encomenda cancelada"`, **sem** `cancelledById`, **sem** verificar `Sale.status`, **sem** estoque, **sem** fidelidade, **sem** reserva | nenhuma | intocado | intocado | **não reverte** | **não reverte** | nenhuma (READY/REJECTED são de outros destinos) |
| W4 | `rejectOrderRequest` | recusar PENDENTE | ADMIN/OPERADOR | claim PENDENTE→RECUSADA | — (PENDENTE não tem Sale) | — | — | depósito (`depositPayment`) intocado | — | — | WhatsApp de recusa |
| W5 | `cleanupExpiredReservations` (`sales-event.service`) | cron | sistema | claim `ABERTA→CANCELADA` só com reserva expirada e **sem** OnlinePayment capturável (`paymentBlocksRelease`) | devolve capacidade | nenhuma | — | guard: aborta se RECEIVED/CONFIRMED apareceu | — | — | — |

Não são writers de Sale: `fiscal.service` (FiscalDocument CANCELADA), `purchase.service` (Purchase), `cancelInventory`. Não existe cancelamento pelo cliente (rota pública `/api/public/sale/[id]` é GET). **Nenhum writer verifica se a venda foi paga.**

## 2. Classes de pagamento (§2)

| Classe | Representação | Integração de estorno |
|---|---|---|
| A. DINHEIRO | `SalePayment` (amount, `receivedAmount`/troco), entra em `computeCashSales` se venda CONCLUIDA | nenhuma (dinheiro físico) |
| B. Cartão manual (CARTAO_CREDITO/DEBITO) | `SalePayment` (fee snapshot) | nenhuma (maquininha externa) |
| C. PIX manual | `SalePayment` | nenhuma (DATA-030: sem contraparte) |
| D. OnlinePayment PENDING | `OnlinePayment` (Asaas), `totalPaid` **não** muda | provedor: cobrança segue pagável |
| E. OnlinePayment RECEIVED | `OnlinePayment` + venda concluída pelo webhook; **`totalPaid` permanece 0** (recebimento online não vira `SalePayment`) | nenhuma chamada de refund existe no código |
| F. OnlinePayment CONFIRMED | idem E | idem |
| G. OnlinePayment OVERDUE | cobrança vencida mas QR pagável (12 meses; `OVERDUE → RECEIVED` já observado em prod) | idem D |

## 3. Comportamento atual medido em staging (§3–§7)

Cenário base: venda 10,00 com 1 item (ficha 1 ingrediente), cliente com fidelidade, sessão de caixa aberta. Medidas antes → depois do `cancelSale` (W1):

| Classe | Sale | `SalePayment`/`totalPaid`/`totalNet` | OnlinePayment | Estoque (SAIDA/AJUSTE) | Loyalty (saldo) | `computeCashSales` | CashMovement | Outbox | WhatsApp/push |
|---|---|---|---|---|---|---|---|---|---|
| A DINHEIRO (recv 20, troco 10) CONCLUIDA→cancel | CANCELADA, `cancelledById` ✓, `closedAt` mantido | **10 / 10 / 10 mantidos** | — | 1 / **1** | EARN 10 → REVERSAL 10 (10 → 0) | **10 → 0** | **0** | LOYALTY_REVERSAL 1 | 0 / 0 |
| A' DINHEIRO pago mas ABERTA → cancel | CANCELADA | 10 mantidos | — | 0 / 0 | — | 0 (nunca contou) | 0 | — | 0 |
| A'' DINHEIRO sem cliente | CANCELADA | mantidos | — | 1 / 1 | — | 10 → 0 | 0 | — | 0 |
| B CARTAO_CREDITO | CANCELADA | mantidos | — | 1 / 1 | REVERSAL | n/a | 0 | 1 | 0 |
| C PIX manual | CANCELADA | mantidos | — | 1 / 1 | REVERSAL | n/a | 0 | 1 | 0 |
| D PENDING + ABERTA → cancel | CANCELADA | 0 | **PENDING/ACTIVE mantido (pagável)** | 0 / 0 | — | — | 0 | — | 0 |
| D + RECEIVED tardio (PAY-10) | **segue CANCELADA** | 0 | RECEIVED, `paidAt` ✓ (fato preservado) | 0 / 0 | 0 | — | 0 | — | **push admin 1, cliente 0**; replay: sem duplicata |
| E RECEIVED (webhook concluiu) → cancel | CANCELADA | **0 / 0 / 0** (online não é SalePayment) | **RECEIVED mantido, sem refund** | 1 / 1 | REVERSAL | — | 0 | 1 | 0 |
| E + CONFIRMED depois do cancel | segue CANCELADA | 0 | fato preservado, sem efeitos | 1 / 1 | — | — | 0 | — | 0 |
| F CONFIRMED → cancel | CANCELADA | 0 | **CONFIRMED mantido** | 1 / 1 | REVERSAL | — | 0 | 1 | 0 |
| G OVERDUE + ABERTA → cancel | CANCELADA | 0 | **OVERDUE mantido (QR pagável)** | 0 / 0 | — | — | 0 | — | 0 |
| G + RECEIVED tardio | segue CANCELADA | 0 | RECEIVED (PAY-10) | 0 | — | — | 0 | — | push admin 1 |
| **W3 encomenda PRONTA com Sale CONCLUIDA (PIX 10) → `setOrderRequestStatus(CANCELADA)`** | **CANCELADA sem `cancelledById`** | mantidos | — | **1 / 0 (estoque NÃO revertido)** | **EARN 10 mantido, saldo 10 (NÃO revertido)** | n/a | 0 | **0** | 0 |

Idempotência/limites: `cancelSale` 2ª vez → `BusinessError "Venda já está cancelada"` (0 efeitos duplicados: AJUSTE 1, REVERSAL 1); `reopenSale` de cancelada → erro ("apenas concluídas"). Não existe caminho CANCELADA → qualquer outro estado.

**PAY-10 regressão (§7): preservado** — cancelada + RECEIVED tardio: fato preservado, Sale segue CANCELADA, 0 estoque/fidelidade/sucesso ao cliente, 1 exceção admin, replay sem duplicata (idêntico ao doc 114/153).

## 4. Estoque e fidelidade (§8–§9)

- **Estoque:** só ingredientes (SAIDA por ficha técnica na conclusão; `Product` não tem saldo próprio). W1 reverte **uma vez** via AJUSTE `SALE_CANCEL` espelhando cada SAIDA, dentro da tx do claim; idempotente por claim (2ª chamada nem entra). **W3 não reverte** → subfinding.
- **Fidelidade (DATA-019):** W1 cria REVERSAL(EARN) sempre e REVERSAL(REDEEM)+invalida cupom não usado; idempotente por `UNIQUE(reversesTransactionId)`; saldo pode ficar negativo; mensagem LOYALTY_REVERSAL ao cliente. **Gap novo:** W3 não chama `reverseLoyaltyForCancelledSale` → EARN (e eventual auto-redeem/cupom) permanecem numa venda cancelada. **Subfinding aberto: PAY-12a** (= DATA-010B-gap): cancelamento de encomenda com Sale CONCLUIDA vira Sale CANCELADA sem compensação de estoque/fidelidade/autor.

## 5. Métodos manuais: o que "cancelar" significa contabilmente (§10)

Nenhuma representação de devolução existe: 0 `SalePayment` negativos ou zero (prod e código: `amount ≤ 0` é rejeitado), 0 tabelas refund/void/crédito/reversal, 0 `CashMovement` de devolução, `OnlinePaymentStatus.REFUNDED` só nasce de evento do provedor (`mapAsaasStatus` conhece REFUNDED/REFUND_REQUESTED/REFUND_IN_PROGRESS — feito no painel do Asaas, nunca pelo app). Portanto: **recebeu R$ 100 + cancelou = R$ 100 permanecem registrados como recebidos na venda, a venda sai de todos os relatórios, e nada diz se o dinheiro voltou ao cliente.** "Cancelar" hoje = cancelamento **operacional** (pedido não vale) + **exclusão da receita nos relatórios**, **sem** fato financeiro de devolução.

## 6. Caixa (§11)

`computeCashSales` soma `SalePayment DINHEIRO` de vendas **CONCLUIDA** por `createdAt` do pagamento → cancelar após receber **reduz `expectedCash` imediatamente** (10 → 0 medido) **sem `CashMovement`** e sem exigir saída de caixa. Se o dinheiro não foi devolvido, a gaveta fica com **sobra física igual ao valor** (diferença positiva no fechamento); se foi devolvido, bate — mas o sistema não sabe qual dos dois. Sessão já fechada: valores armazenados congelados, recomputo diverge (mesmo mecanismo do doc 160 §7). Prod: 0 vendas canceladas com DINHEIRO (os 2 casos são cartão) → sem impacto histórico de caixa.

## 7. Relatórios (§12)

Medido: venda cartão-débito 10 concluída → relatório por forma de pagamento "Cartão débito = 1/10", KPI 30 dias revenue 10 / net 10; após cancel → relatório **vazio**, KPI **0/0**; `SalePayment` **continua** (1 linha, `totalPaid` 10). Todos os relatórios (`report.service` por período/origem/produto/forma, `dashboard`, `getRevenueLast30Days`, caixa) filtram `status = CONCLUIDA`. **Dupla interpretação confirmada:** receita e pagamento **excluídos** dos relatórios, mas o recebimento **existe** (na venda, no provedor, na gaveta/conta) → dinheiro recebido **não reportado** em lugar nenhum enquanto não for devolvido; e se for devolvido, a devolução também não é reportada. Não há distorção de receita gross; há **sub-reporte de recebimentos** e **caixa esperado ≠ físico** (DINHEIRO).

## 8. Produção (§13–§14) — read-only, sem PII

8 vendas CANCELADAS; **2 com `SalePayment` > 0** (confirmado, sem assumir), **1 com OnlinePayment (OVERDUE)**, 0 com RECEIVED/CONFIRMED:

| Venda | Método/valor | Pago em | Concluída | Cancelada (ADMIN) | Estoque | Loyalty | Motivo (palavra-chave) | Refund |
|---|---|---|---|---|---|---|---|---|
| #1 | CARTAO_CREDITO 79,90 | 02/08 13:33Z | 02/08 13:33Z | 04/08 14:17Z | SAIDA 4 / AJUSTE 4 (revertido) | — (sem cliente) | "teste" (49 chars) | nenhuma evidência |
| #21 | CARTAO_CREDITO 29,90 | 04/08 11:54:13Z | nunca (ABERTA) | 04/08 11:54:36Z (23 s depois) | 0 / 0 | — | 16 chars, sem palavra-chave | nenhuma evidência |
| #80 | OnlinePayment CREDIT_CARD 56,90 **OVERDUE** (venceu 15:53Z de 20/08, `PAYMENT_OVERDUE`, `deleted=false`) | — | nunca | 21/08 11:41Z | 0 | — | vazio | n/a (nunca recebido; cobrança não deletada no provedor → pagável se o cliente concluir o cartão; PAY-13b) |

Matriz global OnlinePayment × Sale: RECEIVED×CONCLUIDA 2, OVERDUE×CANCELADA 1; nunca houve REFUNDED/CANCELLED/FAILED. Evidência de refund: `SalePayment` negativos 0, notas com devol/estorno 0, `CashMovement` com devol/estorno/cancel 0, tabelas refund 0, `AiActionApproval` de cancel 0, vendas reabertas 0. #1 é venda de teste da inauguração (motivo "teste"), #21 cancelada 23 s após o pagamento (erro operacional provável — não inferido como refund).

## 9. Capacidade do provedor (§15) — só código/docs locais

| Item | Estado |
|---|---|
| refund endpoint conhecido no código | **não** (`asaas.service` expõe create/list/update billing/pay card/QR/get/ping; sem refund) |
| statuses de refund | `mapAsaasStatus` mapeia REFUNDED/REFUND_REQUESTED/REFUND_IN_PROGRESS → local REFUNDED (só via webhook; hoje nenhum handler local reage a REFUNDED além de gravar status) |
| cancelamento antes do recebimento | `DELETE /v3/payments/{id}` (soft delete, restaurável; **não é refund**) — documentado no doc 154 (PAY-13b), não implementado |
| partial refund / PIX refund / card refund | **REQUIRES PROVIDER VERIFICATION** (fora de código/docs locais; sandbox não validado) |

## 10. Opções semânticas (§16)

| Opção | Correção | Risco de falha externa | Auditabilidade | Métodos manuais/dinheiro | UX operador | Schema |
|---|---|---|---|---|---|---|
| **P1** negar cancelamento após recebimento até refund | forte para online; **bloqueia** a operação real (pedido errado pago em dinheiro precisa ser cancelado e o dinheiro devolvido na hora) | nenhum (não chama provedor) | alta (nada some) | inviável sem primitiva de devolução manual | ruim (trava) | 0 |
| **P2** cancelamento cria estado `REFUND_REQUIRED` | correta e explícita; separa cancelamento operacional de fato financeiro | nenhum no cancel; refund vira passo posterior | alta (estado consultável, fila de reconciliação) | funciona: `REFUND_REQUIRED` fechado por "devolvi em dinheiro/PIX/cartão" registrado | boa (banner/fila) | **sim** (estado na Sale ou ledger de devolução) |
| **P3** cancelar operacionalmente, preservar recebimento, refund/reconciliação explícita depois | = comportamento atual **+** exceção derivável (`CANCELADA ∧ (totalPaid>0 ∨ OP∈{RECEIVED,CONFIRMED})`) visível ao admin, sem estado novo | nenhum | média→alta (derivável, mas sem registro do desfecho até existir ledger) | sim | boa | **0** para a exceção; ledger de devolução depois = schema |
| **P4** refund automático no provedor durante o cancelamento | errada por construção: HTTP dentro/ao lado da tx (§11); refund pode ser indevido (cobrança de valor diferente, cliente já recebeu produto) | **alto** (timeout ambíguo, refund sem cancel, cancel sem refund, webhook tardio) | baixa | não cobre manuais | perigosa | precisa de claim durável (PAY-13a-like) |

## 11. Atomicidade HTTP (§17)

Como no PAY-13a: a tx do DB **não** pode incluir o refund do provedor. Qualquer desenho futuro precisa de claim durável antes do HTTP (`REFUND_CLAIMED` → POST → `REFUNDED`/`REFUND_RECONCILE_REQUIRED`), classificador fail-closed para timeout/5xx/ambíguo, idempotência por referência e tratamento do webhook REFUNDED que chega antes/depois. Isso é exatamente P2 com ledger — não P4.

## 12. Adjudicação

**PAY-12 = CHARACTERIZED / CONFIRMED.** Cancelamento (todos os writers) é operacional e de relatório; o fato financeiro de recebimento é preservado sem representação de devolução em nenhuma classe (dinheiro, cartão, PIX manual, online PENDING/RECEIVED/CONFIRMED/OVERDUE); consequências: recebimento não reportado, caixa esperado ≠ físico para DINHEIRO, cobrança online PENDING/OVERDUE de venda cancelada continua pagável (→ PAY-10 exceção; PAY-13b DELETE). **Subfinding PAY-12a (novo, OPEN):** `setOrderRequestStatus(CANCELADA)` cancela a Sale sem compensação de estoque/fidelidade/autor — reproduzido em staging (SAIDA 1 / AJUSTE 0, EARN mantido). PAY-10 preservado. DATA-019 preservado em W1. **Schema necessário:** 0 para a exceção derivável (P3) e para corrigir PAY-12a (rotear W3 por `cancelSale`); ledger de devolução/`REFUND_REQUIRED` (P2) exige schema — a decidir com PAY-13b e DATA-030.

**Próximo GO recomendado:** "PAY-12a FIX — encomenda CANCELADA roteia a Sale por `cancelSale` (estoque/fidelidade/autor) + exceção derivável `CANCELADA-COM-RECEBIMENTO` (banner em `/vendas/[id]` e lista) — runtime only, schema 0, testes RED→GREEN"; P2 (ledger de devolução) só após PAY-13b/DATA-030. O03 permanece WAITING_EXTERNAL_INPUT; O01/O02/O04 não reabertos. PAY-13a segue DEPLOYED / CANARY PENDING. **PARAR.**
