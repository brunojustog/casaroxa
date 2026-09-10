# 179 — PAY-12 + DATA-030 · Modelo durável de recibo financeiro / reconciliação — CARACTERIZAÇÃO

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Produção:** runtime `5466608`, schema **59** · **MODO: CARACTERIZAÇÃO + DESIGN INPUT ONLY** — sem implementação, schema, migration, refund, alteração de SalePayment, Asaas mutativo, correção de dados históricos. **0 mutação em produção.**

## 1. Pergunta central (§1)

Modelar de forma durável a diferença entre **dinheiro recebido** e **pagamento aceito automaticamente como liquidação normal da Sale**. Um recibo pode existir sem autorizar `concludeSaleCore` / estoque / fidelidade / encerramento automático.

## 2. Inventário de fatos de dinheiro (§2)

| Entidade | Fato que representa | Fonte da verdade | provider? | contábil? | user-entered? | reversível? | auditável? | identidade externa? |
|---|---|---|---|---|---|---|---|---|
| **SalePayment** | recibo de liquidação da Sale (instrumento+valor) | local | não | **sim** | **sim** (operador) | não (só delete) | parcial (createdAt, actor implícito) | **NÃO** (sem txid) |
| **OnlinePayment** | tentativa concreta de cobrança no provedor + `status` (fato do provedor) | provedor | **sim** | derivado | não | não | sim (asaasPaymentId, lastEventRaw) | **sim** (asaasPaymentId) |
| **CashMovement** | entrada/saída de dinheiro na sessão de caixa | local | não | sim | sim | não | sim (session, actor) | **não** (não ligado a Sale) |
| **CashSession** | saldo/fechamento da gaveta | local | não | sim | sim | — | sim | — |
| **Sale.totalPaid / totalRevenue / couponDiscount** | Σ pagos / valor econômico / desconto | derivado/local | não | sim | parcial | — | sim | — |
| **LoyaltyTransaction** | EARN/estorno de fidelidade | local | não | não (crédito) | não | sim (reversesId) | sim | — |
| **OrderRequest.depositPaidAt** | sinal de encomenda pago | provedor (webhook) | sim | derivado | não | não | parcial | via OnlinePayment |

**Achado-raiz:** nenhuma entidade separa "recibo do provedor" de "recibo contábil reconhecido" de "Sale concluída". SalePayment mistura tudo (§4).

## 3. Writers de recibo (§3)

| Writer | Cria/altera | Actor | Autorização | TX | Idempotência | identidade externa |
|---|---|---|---|---|---|---|
| `addSalePayment` (sales.service:658) | SalePayment.create | operador/caixa | requireAuth | sim (lock Sale, cap DATA-033/034) | **não** (nenhuma chave externa) | **nenhuma** |
| `removeSalePayment` (sales.service:685) | SalePayment.delete | operador | requireAuth | sim | — | — |
| webhook `concludeSaleCore` (payment.service) | OnlinePayment RECEIVED + conclui Sale (estoque/fidelidade) | provedor | token webhook | sim (DATA-006 claim) | **sim** (updateMany por status) | asaasPaymentId |
| card pay (payment.service:1069) | OnlinePayment via provedor | cliente | posse da Sale | — | via claim | asaasPaymentId |

**SalePayment não tem writer com idempotência por transação externa** — dois registros manuais do mesmo PIX seriam duas linhas.

## 4. Semântica do SalePayment (§4)

**D. mistura das três** — declaração de instrumento (`method`) **+** recibo contábil (`amount`/`netAmount`/`feeAmount`) **+** fato de liquidação em caixa (`receivedAmount` = dinheiro entregue, troco). Sem `status`/lifecycle e sem identidade externa. **Essa conflação é a raiz do problema PAY-12/DATA-030.** `saleId` **não** é unique → **split payment existe** (§25, 2 vendas em prod).

## 5. Semântica do OnlinePayment (§5)

Quatro fatos **não equivalentes**: (a) cobrança existe no provedor; (b) provedor diz RECEIVED/CONFIRMED; (c) recibo contábil reconhecido localmente; (d) Sale concluída com sucesso. PAY-10/PAY-13 já provam que (b) pode ocorrer sem (d). PAY-13b2 (superseded receipt) e double receipt ampliam isso.

## 6. Casos PAY-12 existentes (§6) — read-only

| Sale | status | totalPaid | SalePayment | OnlinePayment | reports | estoque/fidelidade | refund |
|---|---|---|---|---|---|---|---|
| **#1** | CANCELADA | 79.90 | 1 × CARTAO_CREDITO 79.90 | nenhum | **excluída** (só CONCLUIDA soma) | revertidos (PAY-12a) | **nenhuma evidência** |
| **#21** | CANCELADA | 29.90 | 1 × CARTAO_CREDITO 29.90 | nenhum | **excluída** | revertidos | **nenhuma evidência** |

`cancelSaleCore` **preserva** os SalePayments (não deleta, não refunda) → `totalPaid > 0` em CANCELADA → `classifyCancelledReceipt` deriva a exceção. **Mas** todos os relatórios filtram `status=CONCLUIDA` → o dinheiro retido some dos números (§21).

## 7. DATA-030 #127 (§7) — read-only

`status=CONCLUIDA · revenue 106.90 · coupon 0 · payable 106.90 · totalPaid 109.90` → **1 × PIX 109.90** (`receivedAmount` NULL, **sem txid**). O banco só prova: método PIX, valor 109.90, createdAt, actor implícito (operador logado). **NÃO** prova: e2eId/txid, transação bancária real, comprovante, referência de conciliação. Overpayment +3.00, causa não persistida (doc 160/161).

## 8. Manual PIX — gap de identidade (§8)

SalePayment **não tem** nenhum de: `txid`, `endToEndId`, `provider transaction id`, `receipt attachment`, `reconciliation reference`, `bank statement reference`. **Como provar que um PIX registrado manualmente corresponde a uma transação bancária real? → HOJE, IMPOSSÍVEL** (é a palavra do operador). Qualquer campo novo deve ser verificado contra fontes reais (o app não integra extrato bancário; PIX manual não passa pelo Asaas → não há e2eId disponível a menos que o operador copie do app do banco).

## 9. Cash refund gap (§9)

Sale paga em DINHEIRO → cancelada: `cancelSaleCore` **não** cria CashMovement de saída; CashMovement **não** é ligado a Sale (só a CashSession). Reports **não** distinguem "venda cancelada mas dinheiro não devolvido" de "dinheiro realmente devolvido". Prod: **0** SANGRIA com razão de devolução/estorno → nenhuma devolução de caixa jamais representada.

## 10. Card / manual PIX (§10)

`cancellation != refund` e `local correction != provider reversal`. Cancelar #1/#21 (cartão) **não** estorna no adquirente; remover um SalePayment manual **não** reverte no banco. O sistema não representa nem a necessidade nem a ocorrência de estorno externo.

## 11. Provider receipt sem Sale success (§11)

Casos que compartilham **"MONEY FACT EXISTS mas normal Sale success não é seguro"**: **PAY-10** (pagamento tardio após cancelamento), **PAY-13** (valor divergente), **PAY-13b2** superseded receipt (futuro), **double provider receipt** (futuro). **Devem compartilhar uma primitiva** de reconciliação (§12).

## 12–20. Modelo de reconciliação (§12–§20)

- **§12 primitiva `PaymentReconciliationCase`**: representa um **fato financeiro que exige resolução explícita** — **não** necessariamente um refund.
- **§13 tipos** (só os reais de hoje + marcar futuros): **hoje** `CANCELLED_SALE_WITH_RECEIPT` (PAY-12), `PROVIDER_AMOUNT_MISMATCH` (PAY-13), `LATE_CANCELLED_RECEIPT` (PAY-10), `MANUAL_RECEIPT_UNVERIFIED`/`OVERPAYMENT` (DATA-030/033). **Futuro (PAY-13b2)**: `SUPERSEDED_ATTEMPT_RECEIVED`, `DOUBLE_PROVIDER_RECEIPT` — **não** adicionar enum agora só para prever.
- **§14 durável vs derivado (HARD):** o fato histórico é eterno (ex.: superseded A = RECEIVED para sempre), mas a **exceção** pode ser **RESOLVED**. A derivação pura de hoje (`classifyCancelledReceipt`) **não consegue** guardar "resolvido" → reaparece para sempre. ⇒ **precisa de linha durável de case** para separar `fato existe` de `exceção não resolvida existe`.
- **§15 lifecycle mínimo:** `OPEN → UNDER_REVIEW → RESOLVED` (avaliar `VOIDED` só se necessário). **Hard invariant:** fato financeiro = história imutável; resolução do case = história separada.
- **§16 resolução:** decisão + ator + timestamp + evidência. Tipos candidatos (provar necessidade antes de adotar): `ACCEPTED_AS_PAYMENT`, `REFUND_REQUIRED`, `REFUNDED`, `OFFSET_CREDIT`, `DUPLICATE_RECEIPT`, `MANUAL_CORRECTION`, `NO_ACTION_REQUIRED`.
- **§17 resolução não altera história:** nunca apaga provider RECEIVED / SalePayment / valor / provider id / cancelamento. **Resolução acrescenta fatos.**
- **§18 refund é fato separado (HARD):** `"needs refund" != "refund happened"` e `provider refund != accounting refund record`. ⇒ um **ledger de Refund/PaymentAdjustment** separado do case.
- **§19 provider refund op:** `OnlinePaymentOperation` (schema59) pode registrar a **tentativa externa** de refund; isso **não** significa "refund contabilizado" (ledger separado).
- **§20 cash refund:** `CashMovement OUT` ligado ao case/refund record — **não** gerar automaticamente por cancelamento.

## 21–22. Reporting e dimensões contábeis (§21/§22)

**Reports que filtram `status=CONCLUIDA`** (excluem o recibo preservado): `sumPaymentsByMethod` (sales.service:104), `computeCashSales` (cash.service:18), `report.service` (635/721/791/860/925). ⇒ **venda cancelada + recibo preservado = R$0 nos relatórios** (dinheiro retido invisível). **§22 dimensões** que hoje colapsam em `Sale.status`: valor econômico bruto / settlement target / recibo registrado / recibo do provedor / refund-ajuste / dinheiro líquido retido / sucesso operacional da Sale. Não representar todas com um `Sale.status`.

## 23–25. Over/underpayment, múltiplos recibos (§23–§25)

- **§23 overpayment:** `recibo > settlementTarget` → **4 vendas CONCLUIDA em prod** (liga DATA-033-R +3.25, #127 +3.00). Avaliar se overpayment gera case (recomendado: `OVERPAYMENT` quando a diferença exceder tolerância; hoje só derivável).
- **§24 underpayment:** `recibo < target` → hoje o cap DATA-034 impede pagar acima; conclusão manual/auto segue regra existente (não concluir por baixo automaticamente).
- **§25 múltiplos recibos:** `saleId` não-unique → **split payment existe (2 vendas em prod)**. Semântica = pagamento dividido (métodos/valores somam em `totalPaid`); não é duplicata/parcela. Qualquer ledger novo deve preservar isso.

## 26–27. Idempotência e ator/evidência (§26/§27)

- **§26:** para recibos externos, futuro `provider` + `externalTransactionId` com UNIQUE (impede registrar o mesmo recibo 2×). Diferenciar `asaasPaymentId` (id da cobrança) de `settlement transaction id` (e2e/txid) quando o provedor der ambos.
- **§27:** case/resolução com ator + razão + timestamp + referência de evidência; **nunca** armazenar dados de cartão / secrets / credenciais bancárias.

## 28–29. UX e RBAC (§28/§29)

- **§28:** "Financeiro → Pendências de conciliação" (ou integrado à Venda). Ações: Ver detalhes / Marcar como verificado / Registrar devolução / Associar comprovante-referência.
- **§29:** resolver reconciliação / registrar refund / alterar disposição contábil = **ADMIN**; OPERADOR pode **visualizar** (confrontar com a política atual: OPERADOR não faz mutação financeira externa — consistente com PAY-13b1/b2).

## 30–35. Integrações (§30–§35)

- **§30 PAY-13:** valor divergente hoje = recibo preservado + Sale não concluída + alerta. Deve criar **case durável idempotente** (`PROVIDER_AMOUNT_MISMATCH`).
- **§31 PAY-10:** pagamento tardio após cancelamento → mesma primitiva; **≤1 case** por fato (não um por webhook — idempotência por chave natural).
- **§32 PAY-12:** case gerado **no cancelamento** vs **derivado na leitura** — tradeoff: *durável no cancelamento* permite resolução/ocultar quando resolvido (melhor); *derivado* (hoje, `classifyCancelledReceipt`) é read-only e não resolve. **Recomendado: durável** (senão a exceção nunca "some").
- **§33 DATA-030:** fluxo futuro = registrar recibo + evidência externa opcional + status de reconciliação; **nunca** transformar ausência de prova em fato bancário confirmado.
- **§34 PAY-13b2 futuro:** precisa representar `SUPERSEDED_ATTEMPT_RECEIVED` e transição `unresolved → resolved` para que o **bloqueio de exposição de B** (doc 178 §27/§28) possa ser removido legitimamente. **Primitiva usada = o mesmo `PaymentReconciliationCase`.**
- **§35 double receipt futuro:** representar `A RECEIVED ∧ B RECEIVED` sem efeitos duplicados de Sale, com case auditável mesmo após refund/resolution.

## 36–38. Idempotência de case, concorrência, delete (§36–§38)

- **§36:** mesmo webhook ×2/×10/concorrente → **≤1 case OPEN** por fato. Chave natural (ex.: `(type, onlinePaymentId)` ou `(type, saleId, salePaymentId)`) via índice único parcial `WHERE status ∈ {OPEN, UNDER_REVIEW}`.
- **§37:** dois ADMINs resolvendo o mesmo case → **1 transição autoritativa** (updateMany guardado por status), **sem** duplo refund/CashMovement. Claim/lock semelhante a PAY-13a.
- **§38:** case/refund = auditoria financeira → sem cascade destrutivo; relaciona **DATA-016**. FKs Restrict; nunca sumir por cancelamento/delete de Sale.

## 39–40. Opções de modelo (§39/§40)

| | Descrição | Representa os fatos de hoje? |
|---|---|---|
| **F1** | só `PaymentReconciliationCase` | representa a exceção+resolução, **mas não** registra que um refund realmente ocorreu (nem o CashMovement/valor devolvido) |
| **F2** | `PaymentReconciliationCase` **+** `PaymentAdjustment`/`Refund` ledger | **sim** — case = exceção/lifecycle; ledger = fato do dinheiro-de-volta (refund/offset/ajuste), com FK ao case, ao SalePayment/OnlinePayment e opcional ao CashMovement |
| F3 | Receipt + Adjustment ledger genérico + cases | over-engineering (plataforma contábil) — desnecessário para os fatos atuais |

**Modelo preferido = F2** (menor modelo que representa corretamente): o case guarda a exceção e sua resolução; um ledger `PaymentAdjustment` separado guarda o **fato** do refund/ajuste (o dinheiro que efetivamente voltou), preservando `"needs refund" != "refund happened"`. **§40 impacto** (estimativa, sem numerar schema): 2 tabelas novas (`PaymentReconciliationCase`, `PaymentAdjustment`) + FKs (Sale/SalePayment/OnlinePayment/User/CashMovement, Restrict) + índice único parcial de case-aberto; **backfill** dos casos existentes (#1, #21, #127) como cases `RESOLVED?`/`OPEN`; writers (cancel/webhook/manual) passam a emitir case idempotente; reports passam a mostrar "retido/pendente de conciliação". **Não** numerar schema ainda (design imaturo; depende de §33 evidência e da política de refund).

## 41–42. Follow-ups do schema60 (§41/§42)

- **§41 exactly-one-parent:** registrar como dependência futura — schema60 deve decidir se `OnlinePayment` exige **exatamente um** de `saleId`/`orderRequestId` (hoje **só convenção**; prod confirma 0 multi/0 zero). **Não** adicionar CHECK neste GO.
- **§42 old-runtime/schema60:** remover `@unique` faz o **novo** client schema60 não poder usar `findUnique({saleId})`, mas isso **não prova** que o runtime `5466608` já construído não roda sobre um DB schema60. Implementação/deploy futuro deve **testar empiricamente** `old runtime + schema60 + max attempts/parent = 1`. Boundary duro permanece: primeiro parent com attempts > 1 → runtime 1:1 **UNSAFE**.

## 43. Canários (§43) — read-only

`PAY-13a natural CREATE canary = 0` · `PAY-13b1 UPDATE_VALUE operation canary = 0` → nenhum disponível. Não adjudicados.

## 44. Prod recon (§44) — read-only, 0 mutação

cancelled_with_receipt **2** (#1 79.90 cartão, #21 29.90 cartão); DATA-030 #127 (PIX 109.90 vs payable 106.90, +3.00, sem txid); overpaid CONCLUIDA **4**; split-payment sales **2**; CashMovement 14, **refund-SANGRIA 0**; OnlinePaymentOperation journal 0; canários 0.

## 45. Decisão final (§45)

```
canonical provider receipt fact      = OnlinePayment.status ∈ {RECEIVED,CONFIRMED} + paidAt + lastEventRaw + asaasPaymentId (imutável)
canonical accounting receipt         = SalePayment (hoje) — mas conflado (§4); um recibo contábil "limpo" exigiria separar instrumento/recibo/settlement
SalePayment semantic                 = D (mistura: instrumento + recibo contábil + settlement de caixa; sem lifecycle; sem identidade externa)
reconciliation case needed           = SIM (durável)
durable case vs derived              = DURÁVEL (derivação pura não guarda "resolvido"; classifyCancelledReceipt insuficiente)
reconciliation lifecycle             = OPEN → UNDER_REVIEW → RESOLVED (VOIDED opcional); fato imutável, resolução separada
separate refund/adjustment ledger    = SIM (F2; "needs refund" != "refund happened"; provider refund != accounting refund)
manual PIX external identity gap     = REAL — SalePayment sem txid/e2eId/comprovante; PIX manual não passa pelo Asaas → sem e2e disponível salvo cópia manual do operador
PAY-10 primitive                     = PaymentReconciliationCase (LATE_CANCELLED_RECEIPT)
PAY-12 primitive                     = PaymentReconciliationCase (CANCELLED_SALE_WITH_RECEIPT), gerado no cancelamento (não só derivado)
PAY-13 primitive                     = PaymentReconciliationCase (PROVIDER_AMOUNT_MISMATCH), idempotente por webhook
DATA-030 primitive                   = PaymentReconciliationCase (MANUAL_RECEIPT_UNVERIFIED / OVERPAYMENT) + evidência externa opcional
future PAY-13b2 unblock primitive    = mesmo PaymentReconciliationCase (SUPERSEDED_ATTEMPT_RECEIVED, DOUBLE_PROVIDER_RECEIPT); resolução remove o bloqueio de exposição de B
recommended model                    = F2 (PaymentReconciliationCase + PaymentAdjustment/Refund ledger)
implementation authorized            = NO (design input; requer GO próprio de design/implementação; envolve política de refund e evidência externa)
```

## 46. Veredito

**PAY-12 + DATA-030 = CHARACTERIZED — modelo F2 recomendado (design input, NÃO autorizado a implementar).** Raiz: `SalePayment` conflaciona instrumento + recibo + settlement, sem lifecycle nem identidade externa; recibos preservados em vendas canceladas somem dos relatórios (todos filtram CONCLUIDA); PIX manual não tem prova externa; refund/estorno não é representado (0 SANGRIA de devolução; cancelamento ≠ refund). Primitiva única recomendada = **`PaymentReconciliationCase`** durável (OPEN/UNDER_REVIEW/RESOLVED; fato imutável, resolução separada; idempotente ≤1 aberto por fato) compartilhada por **PAY-10/PAY-12/PAY-13/DATA-030** e futura **PAY-13b2** (superseded/double receipt), **+** um ledger `PaymentAdjustment/Refund` separado ("needs refund" ≠ "refund happened"). Prod read-only: PAY-12 = #1/#21 (cartão preservado), DATA-030 = #127 (+3.00 sem txid), 4 overpayments, 0 refund-SANGRIA, canários 0, 0 mutação.

**Unresolved questions:** (a) fonte de e2eId/txid para PIX manual (integração de extrato? cópia manual? só Asaas dá e2e); (b) política de refund (automático nunca; manual ADMIN — precisa de GO próprio); (c) tolerância de overpayment que dispara case; (d) migração dos recibos históricos de vendas canceladas para reporting (retido vs devolvido).

**characterization verdict** = F2 recomendado; **implementation authorized = NO**. **Recommended next GO:** "PAY-12/DATA-030 DESIGN — PaymentReconciliationCase (+ Adjustment ledger)" — modelar F2 (tipos de hoje só; lifecycle; idempotência; resolução; ledger de refund; integração PAY-10/12/13; reporting de retido/pendente), sem implementar; decidir a política de refund e a fonte de identidade externa do PIX manual com o Bruno **antes** de qualquer schema. Se surgir cobrança online natural → canário PAY-13a; se surgir 1º UPDATE_VALUE natural → canário PAY-13b1. **PARAR. Não implementar. Não alterar schema. Não refundar nada.**
