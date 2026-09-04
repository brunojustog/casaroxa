# 114 — PAY-10 · LATE PAYMENT AFTER CANCELLED SALE (Fase F0.5)

**Data:** 2026-09-04 · **Branch:** `ux/target-architecture` (base 2ac4a55) · **Prod:** `7ab4e75` / schema 57 (não alterada) ·
**Escopo:** slice técnico de integridade de pagamento. NÃO inclui F1, UI administrativa de correção, refund automático, PIN/reauth,
reopen de Sale, merge/archive de cliente. **Schema delta = 0 · migration delta = 0 · dependency delta = 0.**

## 1. Reprodução (caminho REAL)

`tests/integration/pay-10-late-payment.test.ts` — Sale ABERTA com item (ficha com 1 ingrediente) + `OnlinePayment` PENDING → **`cancelSale`
(primitive real, ADMIN)** → `handlePaymentWebhook(PAYMENT_RECEIVED)`. Run **antes do fix** (RED, 4/8 falhas), estado observado:

| Observação | Antes do fix |
|---|---|
| Sale.status / progress | CANCELADA / NOVO (webhook não reabre nem conclui — `concludeSaleCore` já protegia com claim `status=ABERTA`) |
| OnlinePayment.status / paidAt | RECEIVED / preenchido (fato financeiro registrado) |
| StockMovement | 0 SAIDA |
| LoyaltyTransaction | 0 EARN |
| CashSession | sem efeito (venda online não cria `SalePayment`) |
| OrderRequest | n/a (Sale pura); sinal de encomenda CANCELADA/RECUSADA: `depositPaidAt` gravado + **"Sinal recebido" enviado** |
| Notificações | **WhatsApp "✅ Pagamento recebido! … Já estamos preparando seu pedido" enviado ao cliente** (falha central) |
| Outbox | 0 |
| Guest/public | `PaymentClient` renderiza **"Pagamento confirmado! Já estamos preparando seu pedido"** (derivado só do payment RECEIVED) |
| Provider response | `{processed: true}` → rota responde 200 (correto: evento autêntico e persistido) |
| Admin | nenhuma superfície mostra o pagamento online da venda; exceção só no banco |

Falha exata do PAY-10 = **afirmação de sucesso operacional** (cliente + UI pública) e **invisibilidade administrativa** de um recebimento
real sobre uma venda cancelada. Não havia efeito duplicado de estoque/loyalty (DATA-006/007 já garantiam).

## 2. Modelo de pagamento (auditado, não assumido)

`OnlinePayment` (polimórfico: `saleId @unique` | `raffleId` | `orderRequestId @unique`; `asaasPaymentId @unique`; `customerId`; `billingType`;
`value`; `status`; `invoiceUrl/pixPayload/pixQrCodeBase64`; `dueDate`; `paidAt`; `lastEventRaw Json`; `createdAt/updatedAt`).
`OnlinePaymentStatus` = `PENDING | RECEIVED | CONFIRMED | OVERDUE | REFUNDED | FAILED | CANCELLED` (mapeamento em `asaas.service.ts:288`).
**Não existem**: campo/estado de reconciliação, `NEEDS_REVIEW`/`LATE_RECEIVED`/`ORPHANED`, refund/void/cancel de cobrança no app, vínculo
Sale↔CashSession, `SalePayment` para pagamento online. `Sale` tem `status/cancelledAt/cancelledById/cancelReason`. Outbox
(`OutboundNotification`) só para WhatsApp de READY/REJECTED/LOYALTY_*; "Pagamento recebido"/"Sinal recebido" saem por `sendText` direto.

## 3. Comportamento quebrado (antes)

`handlePaymentWebhook` gateava os efeitos pós-transação em `isReceivedNow && local.sale` (pré-leitura da venda) — não no **resultado** da
transição de negócio. Como `concludeSaleCore` retorna `{concluded:false}` sem lançar, o webhook seguia para a mensagem de sucesso.

## 4. Invariante desejado (implementado)

```
provider payment fact  → sempre registrado: OnlinePayment.status ← RECEIVED/CONFIRMED (claim DATA-006), paidAt, lastEventRaw
Sale business transition → SOMENTE pela claim atômica de concludeSaleCore (WHERE status = ABERTA), na mesma transação
Sale cancelada          → permanece CANCELADA; webhook não tem autoridade para reabrir/concluir (decisão administrativa posterior)
efeitos pós-tx          → decididos por `concluded` (resultado da claim), nunca por pré-leitura:
                            concluded = true  → fluxo normal (WhatsApp "Pagamento recebido", LOYALTY_REDEEM in-tx…)
                            concluded = false → ZERO sucesso ao cliente, ZERO estoque/loyalty (já garantido), console.warn [PAY-10]
                                                + push admin "Pagamento recebido em venda não concluída" (best-effort, fora da tx)
exceção derivável       → (OnlinePayment.status ∈ {RECEIVED, CONFIRMED}) ∧ (Sale.status = CANCELADA); ordem por paidAt vs cancelledAt;
                          evento do provider preservado em lastEventRaw. Mecanicamente distinguível por query — sem texto livre, sem campo novo.
```
Mesma regra para sinal de encomenda: `depositPaidAt` gravado (fato); "Sinal recebido" suprimido e push admin quando a encomenda está
CANCELADA/RECUSADA.

## 5. Concorrência

| Ordem | Resultado (determinístico) |
|---|---|
| A — cancel commit → webhook | `cancelSale` claim (`status = status lido`) vence; webhook: claim do payment vence (RECEIVED), `concludeSaleCore` claim `status=ABERTA` falha → `concluded=false` → exceção PAY-10, 0 sucesso |
| B — webhook commit → cancel | venda CONCLUIDA + mensagem legítima; `cancelSale` compensa (AJUSTE + REVERSAL) ou, se leu ABERTA e a claim falhou, lança "mudou de estado" |
| C — concorrentes | uma das duas claims em `Sale` perde: ou A ou B. Teste com 5 rodadas de `Promise.allSettled([cancelSale, webhook])`: payment sempre RECEIVED; se CANCELADA → estoque líquido 0 (0/0 ou 1 SAIDA + 1 AJUSTE) e sucesso só quando a venda chegou a concluir; se CONCLUIDA → cancel rejeitado |

Nenhum `read Sale → if cancelled → write` em JS: a decisão está na claim de `concludeSaleCore` dentro da mesma `$transaction` do claim do
payment. PAY-01..04/09 intactos (rota do webhook não alterada).

## 6. Verdade financeira ≠ verdade operacional

Registrado: RECEIVED/paidAt/lastEventRaw. Não descartado, não escondido (push admin + alerta na página da venda). Não ressuscitado: sem
`Sale → ABERTA`, sem `concludeSaleCore` forçado. Refund/void/cancel de cobrança **não** executados (F1/decisão administrativa).

## 7. Notificações

| Canal | Normal (concluiu) | PAY-10 (cancelada antes) | Replay do mesmo evento |
|---|---|---|---|
| WhatsApp "Pagamento recebido… preparando" | 1× | **0** | 0 (claim DATA-006) |
| WhatsApp "Sinal recebido" (encomenda) | 1× | **0** (CANCELADA/RECUSADA) | 0 |
| LOYALTY_REDEEM (outbox, in-tx) | quando houver resgate | 0 | 0 (unique) |
| Push admin (novo, best-effort) | 0 | **1** ("Pagamento recebido em venda não concluída" → `/vendas/<id>`) | ≤ 1 (só no evento que fez a transição) |
| CAPI / e-mail | n/a neste caminho | 0 | 0 |

Nenhuma mensagem nova ao cliente foi criada automaticamente. A UI pública (`PaymentClient`) passa a mostrar, com `saleStatus = CANCELADA`,
"Pagamento recebido, mas este pedido foi cancelado — nossa equipe vai entrar em contato" em vez de "Pagamento confirmado!".

## 8. Estoque / loyalty / caixa

Late PIX após cancelamento → StockMovement Δ = 0, EARN = 0 (provado nos testes; `concludeSaleCore` não é chamado com efeito). DATA-019
intacta (cancel de venda paga antes: REVERSAL normal). Caixa: venda online nunca cria `SalePayment`, logo late PIX **não aparece** em
`cashSales` nem no fechamento; aparece apenas em `OnlinePayment` (relatórios online) — risco de contabilização: receita online de venda
cancelada sem estorno fica "recebida" fora de qualquer conferência → **DATA-030 (F1/F3)**: reconciliação de recebimentos online × caixa.

## 9. Idempotência

Mesmo evento RECEIVED ×2 (normal) → 1 conclusão, 1 mensagem. ×5 (cancelada) → 1 transição financeira, `paidAt` estável, 0 mensagens,
0 estoque/loyalty, push admin ≤ 1. Evento não-recebido continua `update` cru (**PAY-11**, fora deste slice — pode rebaixar RECEIVED).

## 10. Provider response

Evento autêntico/válido/persistido → `{processed:true}` → HTTP 200 (contrato mantido; sem 5xx por exigir revisão humana). Payment
desconhecido → `{processed:false, reason}` (200, comportamento pré-existente). Rota/autenticação intactas.

## 11. Materialização histórica (prod, read-only, sem PII — 12:15Z/12:4xZ)

```
OnlinePayment total = 3  (RECEIVED 2 · OVERDUE 1) — todos vinculados a Sale (raffle 0, sinal de encomenda 0)
Sale por status     = ABERTA 1 · CANCELADA 8 · CONCLUIDA 121
Sale CANCELADA com OnlinePayment = 1 (payment OVERDUE — nunca recebido)
PAY-10 histórico (CANCELADA ∧ RECEIVED/CONFIRMED) = 0 · RECEIVED após cancelamento = 0 · RECEIVED antes do cancelamento = 0
Sale CONCLUIDA com RECEIVED = 2 (fluxo normal) · OrderRequest CANCELADA/RECUSADA com depositPaidAt = 0
```
**Materialização histórica = nenhuma**: não há registro em produção a reconciliar; o fix protege o futuro. Produção não foi alterada.

## 12. Visibilidade administrativa

Antes: nenhuma. Agora: (a) push para todos os usuários admin no evento (se VAPID configurado; best-effort); (b) página `/vendas/<id>` mostra
alerta âmbar "Pagamento online recebido em venda cancelada — requer reconciliação (PAY-10)" com valor/forma/paidAt/cancelledAt e, quando não
há exceção, uma linha discreta com o status do pagamento online; (c) `console.warn [PAY-10]`. Requisito para F1: lista de exceções de
reconciliação (query derivada §4) e ação administrativa (estorno/decisão).

## 13. Decisão de schema

**schema sufficient = YES.** O caso é representável com campos existentes: `OnlinePayment.status ∈ {RECEIVED,CONFIRMED}` ∧ `Sale.status =
CANCELADA` (+ `paidAt` vs `cancelledAt` para ordem; `lastEventRaw` para o evento). "Requer reconciliação" = a própria conjunção enquanto F1
não introduzir resolução (`resolvedAt/resolution`). Sem migration; sem texto livre como estado. Limitação documentada: Sales canceladas pelo
cron de reserva não têm `cancelledAt` (conjunção continua detectável; ordem indeterminada).

## 14. Implicações para F1

- **Cancelar venda já paga (RECEIVED antes do cancel)** — comportamento atual: permitido (ADMIN), compensa estoque/loyalty, **pagamento fica
  RECEIVED sem estorno nem marcação** → estado financeiro inconsistente (cliente pagou, venda cancelada). Safe behavior: bloquear ou exigir
  decisão explícita (estorno/crédito) registrada. **Finding novo PAY-12 — blocker do subtipo "cancelar Sale paga online" em F1.**
- Após este fix, F1 pode expor cancelamento de Sale **não paga online** (PENDING/sem OnlinePayment, ou pagamento em SalePayment de balcão)
  com segurança; **não** deve expor cancelamento de Sale com OnlinePayment RECEIVED/CONFIRMED sem PAY-12 (semântica de estorno) e sem o
  vínculo de caixa (DATA-022) para pagamentos em dinheiro de sessão fechada.
- PAY-11 (downgrade de RECEIVED por evento posterior) permanece aberto; fix de uma linha (claim `notIn [RECEIVED, CONFIRMED]` exceto
  transições legítimas REFUNDED/CHARGEBACK) — não incluído aqui por instrução de escopo.

## 15. Testes e gates

| Gate | Resultado |
|---|---|
| PAY-10 targeted (`pay-10-late-payment.test.ts`, 8 cenários: normal · replay normal ×2 · cancelada + RECEIVED tardio · replay ×5 · RECEIVED antes do CANCEL · CANCEL × RECEIVED concorrentes 5 rodadas · unknown payment/payload · sinal de encomenda cancelada) | RED antes (4/8) → **GREEN 8/8** |
| payment webhook (`data-006-webhook-concurrent`, `data-007-online-no-stock-loyalty`, `data-013-late-payment` [caracterização atualizada], `data-013-presale-payment-guard`, `ai-03-webhook-replay`) + segurança (`tests/security`: PAY-01 fail-closed, PAY-02 rate-limit, PAY-03/04 IDOR, PAY-09 guest) + DATA-019 + submissão D.1 + SalesEvent + R1 | **8 arquivos · 46/46** |
| unit | **13 arquivos · 116/116** |
| `npx tsc --noEmit` · `npm run lint` · `npm audit` | 0 · 0 (warning de deps do `useEffect` corrigido) · 0 |
| integração completa (42 arquivos, DB staging schema 57) | **41/42 · 268/269** — única falha: timeout de 30 s em `data-002-confirm-purchase` (concorrência de compras) durante lint/tsc paralelos; isolado ×2 = **verde**; diff não toca compra/estoque → ambiental, **não** classificado como OPS/TEST-02 (baseline `7ab4e75`; a família outbox não reapareceu) |
| Node 20 clean-room build (`node:20-slim`, `npm ci`, guard `prebuild`, `npm run build`) | **exit 0 · node:20-slim · Compiled successfully · 52 páginas · 0 vulnerabilidades** (imagem `rcx-f05-build:wip` sha256:50b95170aa2b… — só gate, não é artefato de release) |
| schema / migration / dependency delta | **0 / 0 / 0** |

Assertions por cenário (§26 do GO): Sale.status · OnlinePayment.status/paidAt/lastEventRaw · StockMovement SAIDA/AJUSTE · LoyaltyTransaction
EARN · OutboundNotification · sendText (sucesso/sinal) · sendPushToAllUsers (admin) · retorno do handler (`processed`).
Não validado em browser: a tela de exceção do `PaymentClient` exige provedor real (Asaas mockado nos testes); a lógica é uma condicional
sobre `saleStatus` coberta por tsc/lint. Recomendação: conferência humana em staging antes do RC.

## Mudanças (diff mínimo)

- `src/server/services/payment.service.ts` — `handlePaymentWebhook`: captura `concluded`/status pós-claim; sucesso ao cliente só se `concluded`;
  exceção → warn + push admin; sinal de encomenda CANCELADA/RECUSADA → sem "Sinal recebido" + push admin. Auth/claim/rota intactos.
- `src/components/public/checkout/PaymentClient.tsx` — `lateAfterCancel`: com `saleStatus === "CANCELADA"` e payment recebido, não afirma sucesso.
- `src/app/(app)/vendas/[id]/page.tsx` — alerta de reconciliação + linha de status do pagamento online (read-only).
- `tests/integration/pay-10-late-payment.test.ts` (novo, 8 cenários) · `tests/integration/data-013-late-payment.test.ts` (caracterização
  atualizada: sem mensagem de sucesso).
