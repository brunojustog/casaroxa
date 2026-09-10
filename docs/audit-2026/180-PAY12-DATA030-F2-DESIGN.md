# 180 — PAY-12 / DATA-030 · F2 DESIGN — PaymentReconciliationCase + PaymentAdjustment ledger

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Produção:** runtime `5466608`, schema **59** · **Base:** [179](179-PAY12-DATA030-FINANCIAL-RECONCILIATION-CHARACTERIZATION.md) (F2 aprovado) · **MODO: DESIGN ONLY** — sem implementação, migration, runtime, dados, refund, Asaas mutativo. **Nada aplicado.**

## 1. Modelo fundamental (§1) — 4 conceitos separados

| Conceito | Entidade | Mutável? |
|---|---|---|
| **payment/receipt fact** | SalePayment / OnlinePayment (status) | **NÃO** (história imutável) |
| **reconciliation case** | `PaymentReconciliationCase` | lifecycle (status), fato base imutável |
| **reconciliation decision** | campos `requiredAction` + `resolutionOutcome` + ator no case | append-only |
| **completed financial adjustment** | `PaymentAdjustment` | **NÃO** (fato realizado) |

**Hard invariants:** `decision made != adjustment completed`; **`case.status` sozinho NUNCA prova que dinheiro se moveu** (só um `PaymentAdjustment` prova).

## 2. Política de negócio fixada (§2)

`automatic refund = NEVER`. `refund authority = ADMIN`. Nenhum cancelamento/mismatch/overpayment/late-receipt dispara refund automático — apenas **abre um case** para decisão humana.

## 3. Overpayment (§3)

Decimal exato (centavos). Condição: `Σ receipts reconhecidos > settlementTarget` por **≥ R$ 0,01** (sem tolerância arbitrária). `feeAmount` do meio de pagamento **≠** valor pago pelo cliente (comparar `amount`, não `netAmount`).

## 4. Evidência do PIX manual (§4)

Campos externos **opcionais** (só quando realmente informados): `endToEndId`, `txid`, `providerReference`, `evidenceReference`. Ausência → **`unverified`** (nunca gerar id falso). `externalTransactionId` normalizado + `externalSource` (ex.: PIX_BANK, ASAAS) com unique parcial `WHERE externalTransactionId IS NOT NULL`. Não exigir id que o operador possa não ter.

## 5/6. Taxonomia de case (§5/§6) — sem semântica duplicada

**PAY-10 e PAY-12 colapsam em UM tipo canônico** `CANCELLED_SALE_WITH_RECEIPT` (mesma unidade de resolução: dinheiro numa venda cancelada → refund-ou-aceitar). Distinguem-se por `detectionTrigger`, **não** por tipo:
- `CANCELLATION_WITH_EXISTING_RECEIPT` (PAY-12 — cancelar venda que já tinha recibo)
- `PROVIDER_RECEIPT_AFTER_CANCELLATION` (PAY-10 — recibo tardio após cancelamento)

**Tipos iniciais (só problemas de hoje):** `CANCELLED_SALE_WITH_RECEIPT`, `PROVIDER_AMOUNT_MISMATCH`, `MANUAL_RECEIPT_UNVERIFIED`, `OVERPAYMENT`. **Compatibilidade futura (não adicionar agora):** `SUPERSEDED_ATTEMPT_RECEIVED`, `DOUBLE_PROVIDER_RECEIPT`.

## 7. Subject / identidade natural por tipo (§7)

| Tipo | Subject | Motivo |
|---|---|---|
| `CANCELLED_SALE_WITH_RECEIPT` | **Sale** | resolução é por venda (cobre todos os recibos, incl. split) |
| `PROVIDER_AMOUNT_MISMATCH` | **OnlinePayment** | o fato é do provedor (1 cobrança) |
| `MANUAL_RECEIPT_UNVERIFIED` | **SalePayment** | cada recibo manual é independentemente não-verificado |
| `OVERPAYMENT` | **Sale** | agregado de recibos vs target (§29) |

Split payment (§9) considerado: os tipos Sale-subject cobrem N recibos numa venda com **um** case.

## 8. Idempotência DB-enforced (§8)

Preferir **invariantes relacionais** (partial unique por subject+type WHERE aberto) a `dedupeKey` textual (evita collision/semantic drift):
```sql
CREATE UNIQUE INDEX "prc_open_per_sale_type"     ON "PaymentReconciliationCase"("saleId","type")          WHERE "saleId" IS NOT NULL          AND status IN ('OPEN','UNDER_REVIEW');
CREATE UNIQUE INDEX "prc_open_per_op_type"       ON "PaymentReconciliationCase"("onlinePaymentId","type") WHERE "onlinePaymentId" IS NOT NULL AND status IN ('OPEN','UNDER_REVIEW');
CREATE UNIQUE INDEX "prc_open_per_salepay_type"  ON "PaymentReconciliationCase"("salePaymentId","type")   WHERE "salePaymentId" IS NOT NULL   AND status IN ('OPEN','UNDER_REVIEW');
```
⇒ mesmo com webhook ×N/concorrência/cancelamentos repetidos: **≤1 case aberto por (subject, type)**.

## 9. Split payments (§9)

Venda cancelada com 2 recibos split legítimos → **UM** case Sale-level `CANCELLED_SALE_WITH_RECEIPT` (a unidade de resolução financeira é a venda). Não "uma linha = uma exceção". Prod: 2 vendas têm múltiplos SalePayments.

## 10/11/12. Lifecycle + requiredAction vs outcome (§10/§11/§12)

**Lifecycle:** `OPEN → UNDER_REVIEW → RESOLVED`. `RESOLVED` **só** quando a disposição necessária foi completada **ou** nenhuma ação financeira é necessária.

**Separar `requiredAction` (intenção) de `resolutionOutcome` (fato):**
```
requiredAction   ∈ { NONE, REVIEW, VERIFY_EVIDENCE, REFUND, DECIDE_DISPOSITION }
resolutionOutcome∈ { ACCEPTED_AS_PAYMENT, REFUNDED, OFFSET_CREDIT_APPLIED, DUPLICATE_CONFIRMED, NO_FINANCIAL_ACTION_REQUIRED }
```
Exemplo: `requiredAction=REFUND ∧ status=OPEN` → depois de `PaymentAdjustment REFUND` completado → `resolutionOutcome=REFUNDED ∧ status=RESOLVED`. **`REFUND_REQUIRED` NUNCA é outcome terminal** — é `requiredAction`. Nunca representar intenção como fato.

## 13. Reopen (§13)

`RESOLVED` **não** volta a `OPEN` apagando a resolução antiga. Novo fato financeiro → **novo case** (ou append de audit event conforme identidade semântica). História preservada.

## 14/38. Auditoria (§14/§38) — census

**NÃO existe AuditLog genérico.** Há históricas por-entidade (IngredientPriceHistory/ProductPriceHistory/SettingsHistory/FixedCostItemHistory) e o precedente **`AiActionApproval`** (decisão durável com `status`+`decidedBy`(SetNull)+timestamps+argsHash/nonce). ⇒ **Reutilizar o padrão AiActionApproval: campos de ator/timestamp inline no case** (`openedById`/`openedAt`, `reviewedById`/`reviewedAt`, `resolvedById`/`resolvedAt`, `resolutionReason`) — **sem** terceira tabela `PaymentReconciliationEvent` no v1 (suficiente para open/review/resolve). Só criar tabela de eventos se surgir necessidade de multi-review; registrado como extensão futura.

## 15/16/17. PaymentAdjustment (§15/§16/§17)

`PaymentAdjustment = ajuste financeiro local COMPLETADO` (não request, não HTTP do provedor, não decisão). Tipos iniciais: `REFUND`, `OFFSET_CREDIT`. **Valor positivo + tipo/direção explícita** (evita sinal ambíguo); Decimal exato > 0. FKs (só as necessárias): `caseId` (obrigatória), `saleId`, `sourceSalePaymentId?`, `sourceOnlinePaymentId?`, `cashMovementId?` (refund em dinheiro), `createdById` (SetNull). Sem "nullable FK soup" — cada FK tem unidade semântica.

## 18. Provider refund ≠ PaymentAdjustment (§18)

`OnlinePaymentOperation` (schema59) = ciclo de operação **externa** no provedor; `PaymentAdjustment` = fato contábil **local**. Refund futuro no provedor: `OnlinePaymentOperation COMPLETED` **não** equivale a `adjustment accounted`. **Ponte:** um `PaymentAdjustment REFUND` pode referenciar a `OnlinePaymentOperation` que o efetivou (`sourceProviderOperationId?`), mas a contabilização é o adjustment, não a operação.

## 19/20. Cash / card / PIX refund (§19/§20)

- **Cash:** `PaymentAdjustment REFUND` + `CashMovement OUT (SANGRIA)` **atomicamente** (mesma TX); `CashMovement` ganha referência auditável ao adjustment/case (`adjustmentId?`/`referenceType`). **Nunca** SANGRIA só por cancelamento.
- **Card/PIX:** separar prova do refund do provedor/banco do registro local; `REFUNDED` só com evidência quando disponível; manual sem provedor integrado → registrar referência/comprovante quando houver.

## 21. ACCEPTED_AS_PAYMENT (§21) — perigoso

Marcar um case como `ACCEPTED_AS_PAYMENT` **NÃO** executa `concludeSaleCore` automaticamente. Caracterização:
- **Venda cancelada** (PAY-12): "aceito" = **manter o dinheiro, sem refund** — **não** ressuscita a venda (sem estoque/fidelidade/conclusão).
- **Venda aberta + recibo divergente** (PAY-13): aceitar como pagamento exigiria uma **primitiva idempotente separada** que rode `concludeSaleCore` sob as regras PAY-13 (não implícito na resolução do case).

## 22. Resolução atômica com efeitos (§22)

Resolução que produza `PaymentAdjustment`/`CashMovement`/`SalePayment`/aceitação operacional → **TX + claim** (updateMany guardado por `status`) para impedir **duplo refund / dupla saída de caixa / duplo SalePayment / duplo estoque / dupla fidelidade**. Dois ADMINs concorrentes → **uma** disposição financeira autoritativa.

## 23/24. Casos de produção + backfill (§23/§24)

| Sale | tipo | subject | source facts | requiredAction | resolution | origin |
|---|---|---|---|---|---|---|
| **#1** | CANCELLED_SALE_WITH_RECEIPT | Sale | SalePayment CARTAO_CREDITO 79.90 | DECIDE_DISPOSITION (refund? aceitar?) | NONE | BACKFILL |
| **#21** | CANCELLED_SALE_WITH_RECEIPT | Sale | SalePayment CARTAO_CREDITO 29.90 | DECIDE_DISPOSITION | NONE | BACKFILL |
| **#127** | OVERPAYMENT (+3.00) e/ou MANUAL_RECEIPT_UNVERIFIED | Sale / SalePayment | PIX 109.90 vs payable 106.90, sem txid | VERIFY_EVIDENCE / DECIDE_DISPOSITION | NONE | BACKFILL |

**§24:** `createdAt/detectedAt = tempo real do backfill`; `occurredAt = melhor timestamp histórico suportado` (cancelamento/pagamento). `origin ∈ {LIVE, BACKFILL}`. **Não** fabricar refund evidence / identidade bancária / ator histórico onde não há prova.

## 25/26. PAY-10 × PAY-12 dedupe (§25/§26)

Ambos → canonical `CANCELLED_SALE_WITH_RECEIPT` (subject Sale), triggers `PROVIDER_RECEIPT_AFTER_CANCELLATION` (PAY-10) e `CANCELLATION_WITH_EXISTING_RECEIPT` (PAY-12). O índice parcial `(saleId, type) WHERE aberto` garante **≤1 case aberto** independentemente de qual trigger disparou primeiro (o segundo faz `ensure`/no-op ou append de trigger secundário).

## 27. PAY-13 (§27)

`PROVIDER_AMOUNT_MISMATCH` por `OnlinePayment`; múltiplos webhooks → ≤1 aberto; fato do provedor preservado; Sale continua **fail-closed** (PAY-13 inalterado; o case é aditivo à barreira existente).

## 28. DATA-030 (§28)

`MANUAL_RECEIPT_UNVERIFIED` (PIX manual sem identidade) = **"prova externa não representada"**, não "pagamento falso". Evidência adicionada depois → **verificar/resolver** sem alterar o `SalePayment` histórico (a evidência vai no case, não reescreve o recibo).

## 29/30. Overpayment/underpayment (§29/§30)

- **§29:** condição = `Σ receipts reconhecidos vs settlementTarget` (não uma linha isolada) — porque split existe; evita duplicar OVERPAYMENT a cada split. Um case OVERPAYMENT por Sale.
- **§30:** **NÃO** criar `UNDERPAYMENT` — o lifecycle atual já representa venda aberta/incompleta corretamente (cap DATA-034). Só criar se surgir money-fact que o lifecycle ordinário não represente.

## 31/32. Reporting alvo (§31/§32)

Métricas **independentes** (não `Sale.status` sozinho): `Sale economic value` · `settlement target` · `receipts recorded` · `provider receipts` · `adjustments/refunds` · `net retained receipts` · `unresolved reconciliation amount` · `operationally concluded sales`. **§32:** venda cancelada + R$79,90 retido aparece na dimensão **"recibo/caixa retido"**, separada de **"revenue"** (que continua CONCLUIDA-only). Retido ≠ receita.

## 33/34/35. Futuro PAY-13b2 + double receipt + blocking (§33/§34/§35)

- **§33 unblock de B:** **NÃO** é `case.status == RESOLVED` genérico. É função de **disposição financeira final + segurança da tentativa corrente**: `A refunded ∧ adjustment accounted` → pode remover *aquele* bloqueio; `requiredAction=REFUND` (ainda não refundado) → **continua bloqueado**.
- **§34 double receipt:** `A RECEIVED ∧ B RECEIVED` permanecem imutáveis; reconciliação gera 0+ adjustments; **nunca** apagar/colapsar receipts.
- **§35 blocking semantics:** derivar `blocksPaymentExposure`/`blocksSaleConclusion` de **(type + lifecycle + requiredAction + adjustments completados)** — **não** booleans mutáveis redundantes.

## 36/37. RBAC + delete (§36/§37)

- **§36:** OPERADOR = **view only**; ADMIN = review / anexar evidência-referência / escolher disposição / registrar adjustment-refund / resolver. Ações financeiras **server-authoritative** (requireRole ADMIN).
- **§37:** cases/adjustments = auditoria financeira → FK **RESTRICT** (parent histórico não some por cascade de Sale/User); ator `SET NULL` (preserva o case; se houver snapshot de nome, mantê-lo). Relaciona **DATA-016**.

## 39. Prisma proposto (§39) — NÃO APLICAR

```prisma
model PaymentReconciliationCase {
  id                String   @id @default(cuid())
  type              PaymentReconciliationType
  status            PaymentReconciliationStatus @default(OPEN)
  detectionTrigger  PaymentReconciliationTrigger
  requiredAction    PaymentReconciliationAction  @default(REVIEW)
  resolutionOutcome PaymentReconciliationOutcome?
  // subject (exatamente um preenchido conforme §7)
  saleId            String?
  onlinePaymentId   String?
  salePaymentId     String?
  // snapshot de valores no momento da detecção (auditoria)
  receiptAmount     Decimal? @db.Decimal(14,2)
  settlementTarget  Decimal? @db.Decimal(14,2)
  deltaAmount       Decimal? @db.Decimal(14,2)   // receipt - target (overpayment/mismatch)
  // evidência externa opcional
  externalTransactionId String?
  externalSource        String?
  evidenceReference     String?
  origin            PaymentReconciliationOrigin @default(LIVE)   // LIVE | BACKFILL
  occurredAt        DateTime
  detectedAt        DateTime @default(now())
  openedById        String?
  reviewedById      String?  ; reviewedAt DateTime?
  resolvedById      String?  ; resolvedAt DateTime?
  resolutionReason  String?
  sale          Sale?          @relation(fields:[saleId], references:[id], onDelete: Restrict)
  onlinePayment OnlinePayment? @relation(fields:[onlinePaymentId], references:[id], onDelete: Restrict)
  salePayment   SalePayment?   @relation(fields:[salePaymentId], references:[id], onDelete: Restrict)
  openedBy      User?          @relation(fields:[openedById], references:[id], onDelete: SetNull)
  adjustments   PaymentAdjustment[]
}
model PaymentAdjustment {
  id                     String @id @default(cuid())
  caseId                 String
  type                   PaymentAdjustmentType   // REFUND | OFFSET_CREDIT
  method                 PaymentMethod?           // como o refund saiu (DINHEIRO/PIX/cartão)
  amount                 Decimal @db.Decimal(14,2) // > 0
  saleId                 String?
  sourceSalePaymentId    String?
  sourceOnlinePaymentId  String?
  sourceProviderOperationId String?               // ponte §18 (não implica contabilização)
  cashMovementId         String?  @unique          // refund em dinheiro (§19)
  evidenceReference      String?
  createdById            String?
  createdAt              DateTime @default(now())
  case          PaymentReconciliationCase @relation(fields:[caseId], references:[id], onDelete: Restrict)
  cashMovement  CashMovement? @relation(fields:[cashMovementId], references:[id], onDelete: Restrict)
}
```
(SalePayment/OnlinePayment/CashMovement ganham back-relations; nenhuma coluna existente alterada.)

## 40. Invariantes DB propostos (§40) — NÃO APLICAR

```sql
-- idempotência de case aberto (§8): 3 índices únicos parciais (por sale/op/salePayment + type WHERE aberto)
-- adjustment positivo:
ALTER TABLE "PaymentAdjustment" ADD CONSTRAINT "pa_amount_pos" CHECK ("amount" > 0);
-- identidade externa opcional única:
CREATE UNIQUE INDEX "prc_external_txn" ON "PaymentReconciliationCase"("externalSource","externalTransactionId") WHERE "externalTransactionId" IS NOT NULL;
-- subject exatamente-um (opcional, CHECK):
ALTER TABLE "PaymentReconciliationCase" ADD CONSTRAINT "prc_one_subject" CHECK (num_nonnulls("saleId","onlinePaymentId","salePaymentId") >= 1);
```

## 41. Writer impact (§41)

`cancelSaleCore` (emitir CANCELLED_SALE_WITH_RECEIPT idempotente quando totalPaid>0/RECEIVED), webhook PAY-10 (ensure mesmo case), webhook PAY-13 mismatch (emitir PROVIDER_AMOUNT_MISMATCH), `addSalePayment` (detectar OVERPAYMENT/MANUAL_RECEIPT_UNVERIFIED), actions admin de reconciliação (resolver + adjustment + cash refund atômico), `CashMovement` (link ao adjustment), reports (novas dimensões §31). Tudo aditivo aos writers existentes; **PAY-13/PAY-13a/PAY-13b1 preservados** (o case é aditivo, não substitui a barreira fail-closed).

## 42. Migration impact (§42)

2 tabelas + ~6 enums (type/status/trigger/action/outcome/origin + adjustment type) + FKs Restrict/SetNull + 3-4 índices parciais + backfill (#1/#21/#127) + writers/reports. Aditivo (não altera colunas existentes) → provável online-safe (add table/index em tabelas novas; back-relations em existentes não travam). **Não** atribuir número de schema ainda (design maduro, mas depende de decisões de política — §44).

## 43. Canários (§43) — read-only

`PAY-13a natural CREATE canary = 0` · `PAY-13b1 natural UPDATE_VALUE canary = 0` → nenhum disponível. Runtime 5466608, restarts 0. 0 mutação.

## 44. Decisões finais (§44)

```
preferred model                       = F2 (PaymentReconciliationCase + PaymentAdjustment)
cancelled+receipt canonical type      = CANCELLED_SALE_WITH_RECEIPT (único)
late receipt separate type            = NÃO (mesmo tipo; detectionTrigger PROVIDER_RECEIPT_AFTER_CANCELLATION)
case subject strategy                 = por tipo (Sale / OnlinePayment / SalePayment) — §7
case idempotency strategy             = índice único parcial por (subject, type) WHERE status ∈ {OPEN,UNDER_REVIEW} (relacional, não dedupeKey)
case lifecycle                        = OPEN → UNDER_REVIEW → RESOLVED (sem reopen destrutivo)
requiredAction                        = NONE/REVIEW/VERIFY_EVIDENCE/REFUND/DECIDE_DISPOSITION (intenção)
terminal resolution outcomes          = ACCEPTED_AS_PAYMENT/REFUNDED/OFFSET_CREDIT_APPLIED/DUPLICATE_CONFIRMED/NO_FINANCIAL_ACTION_REQUIRED (REFUND_REQUIRED NÃO é outcome)
case status sufficient to unblock     = NO (unblock = disposição financeira final + segurança da tentativa; nunca status==RESOLVED genérico)
adjustment meaning                    = fato contábil local COMPLETADO (não request/HTTP/decisão); valor > 0 + tipo explícito
refund required representation        = requiredAction=REFUND (case OPEN)
refund completed representation       = PaymentAdjustment REFUND + resolutionOutcome=REFUNDED + status=RESOLVED (+ CashMovement OUT se dinheiro)
manual PIX evidence                   = campos externos opcionais (endToEndId/txid/reference); unique parcial WHERE not null
manual PIX without evidence           = MANUAL_RECEIPT_UNVERIFIED (não é fake; prova externa ausente)
overpayment threshold                 = > R$ 0,01 (Decimal exato; sem tolerância; comparar amount, não netAmount)
overpayment aggregation               = Σ receipts reconhecidos vs settlementTarget (não linha isolada; 1 case/Sale)
historical occurredAt                 = melhor timestamp histórico do evento (cancelamento/pagamento)
historical detectedAt                 = tempo real do backfill (origin=BACKFILL)
audit mechanism                       = campos inline no case (padrão AiActionApproval); sem tabela de eventos no v1
PAY-10/PAY-12 dedupe                  = mesmo case canônico; índice parcial (saleId,type) garante ≤1 aberto
PAY-13 case                           = PROVIDER_AMOUNT_MISMATCH por OnlinePayment; ≤1 aberto; Sale fail-closed
future PAY-13b2 unblock condition     = A refunded ∧ adjustment accounted (não status genérico); REFUND_REQUIRED → ainda bloqueado
implementation authorized             = NO
```

Confirmações exigidas pelo GO §44: **`case status sufficient to unblock = NO` · `automatic refund = NO` · `implementation authorized = NO`.**

## 45. Veredito

**F2 DESIGN COMPLETO — implementação NÃO autorizada.** Duas tabelas (`PaymentReconciliationCase` + `PaymentAdjustment`), sem terceira tabela de auditoria (padrão `AiActionApproval` inline), 4 tipos de hoje (PAY-10/PAY-12 unificados em `CANCELLED_SALE_WITH_RECEIPT` por `detectionTrigger`), subject/idempotência relacional por tipo (≤1 aberto), lifecycle `OPEN→UNDER_REVIEW→RESOLVED` com **`requiredAction` separado de `resolutionOutcome`** (intenção ≠ fato), refund automático **NUNCA** (ADMIN), `PaymentAdjustment` = fato contábil completado (≠ decisão, ≠ operação do provedor), cash refund atômico com CashMovement, split/overpayment agregados por venda, reporting em dimensões independentes (retido ≠ receita), unblock futuro de PAY-13b2 por disposição financeira final (não por status). Backfill de #1/#21/#127 sem fabricar prova (origin=BACKFILL). Prod read-only: canários 0, 0 mutação.

**`case status sufficient to unblock = NO` · `automatic refund = NO` · `implementation authorized = NO`.**

**Decisões de política pendentes com o Bruno (pré-requisito de qualquer implementação):** (a) fonte de e2eId/txid do PIX manual (o operador copia do app do banco? integração de extrato?); (b) para #1/#21 (cartão de vendas canceladas) — houve estorno real no adquirente? aceitar como retido?; (c) tolerância/ação de overpayment (aceitar até quanto sem case?); (d) política de refund em dinheiro (SANGRIA vinculada).

**Próximo GO recomendado:** decidir (a)–(d) com o Bruno; depois "PAY-12/DATA-030 IMPLEMENTATION (schema61) — STAGING" (2 tabelas + enums + índices parciais + backfill + writers idempotentes em cancel/PAY-10/PAY-13/addSalePayment + admin UX read-only→resolve + reporting), flag/gate se necessário. Se surgir cobrança online natural → canário PAY-13a; se surgir 1º UPDATE_VALUE natural → canário PAY-13b1. **PARAR. Não implementar. Não criar schema. Não alterar produção.**
