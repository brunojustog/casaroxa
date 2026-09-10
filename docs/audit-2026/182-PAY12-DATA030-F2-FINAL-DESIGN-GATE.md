# 182 — PAY-12 / DATA-030 · F2 FINAL DESIGN GATE — agregação de case + separação subject/anchor + resolução v1

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Produção:** runtime `5466608`, schema **59** · **Base:** [179](179-PAY12-DATA030-FINANCIAL-RECONCILIATION-CHARACTERIZATION.md)/[180](180-PAY12-DATA030-F2-DESIGN.md)/[181](181-PAY12-DATA030-F2-CASE-IDENTITY-AMENDMENT.md) · **MODO: DESIGN ONLY / GATE FINAL PRÉ-IMPLEMENTAÇÃO** — sem implementação, migration, runtime, produção, refund. **Nada aplicado.**

## 1/2/3. Contradição "1 aberto" × "novo dinheiro" — RESOLVIDA por Modelo A (§1/§2/§3)

O doc 181 tinha tensão: um índice parcial `(subject,type) WHERE aberto` **bloquearia** dinheiro novo Y enquanto C1 aberto, sem persistir Y. **Escolha: Modelo A — um case por OCORRÊNCIA financeira imutável.** A unidade de dedupe é a **ocorrência** (fato concreto via âncora), **não** "assunto aberto". ⇒ **múltiplos cases OPEN por Sale/type são PERMITIDOS**; a UI agrupa por Sale. **Removido** o índice parcial de "1 aberto por subject+type" como mecanismo de dedupe (ele escondia dinheiro novo). Regressão: `X→C1 OPEN; Y (dinheiro novo) enquanto C1 aberto → C2 (nova ocorrência), nunca bloqueado/perdido`.

## 4. Terceira tabela? NÃO (§4)

Modelo A ancora cada case a **uma** ocorrência por FK concreta → **não** precisa de tabela de linkage (`PaymentReconciliationCaseOccurrence`) nem de tabela de audit-event. A decisão "sem terceira tabela" do doc 180 se mantém — e o Modelo A a torna natural (idempotência via constraint na âncora, não via linkage).

## 5/6/7. Subject ≠ occurrence anchor (§5/§6/§7)

Corrigir a conflation. **Dois conceitos distintos:**
- **`canonicalSubject`** = a entidade cujo problema financeiro é reconciliado (para agrupar/reportar/RBAC).
- **`occurrenceAnchor`** = o fato imutável que prova ESTA ocorrência (para idempotência).

Podem coincidir, mas nem sempre. Campos:
- `subjectSaleId` (sempre materializado — a Sale reconciliada; derivável de OnlinePayment/SalePayment, mas materializado p/ índice/agrupamento).
- âncora (exatamente uma não-nula): `anchorSalePaymentId` | `anchorOnlinePaymentId` | `anchorKind=CANCELLATION_SNAPSHOT` (usa `subjectSaleId` como âncora).

**§6 CANCELLED resolvido:** `canonicalSubject = Sale`; `occurrenceSource ∈ {CANCELLATION_SNAPSHOT, PROVIDER_RECEIPT}` → local = âncora CANCELLATION_SNAPSHOT (subjectSaleId; recibos locais congelados, 1/Sale, cobre split); provedor tardio = âncora `anchorOnlinePaymentId`.

**§7 CHECKs separados (dois invariantes distintos):**
```sql
-- subject: sempre há uma Sale de referência
CHECK ("subjectSaleId" IS NOT NULL)
-- occurrence anchor: exatamente uma âncora conforme anchorKind
CHECK (
  (anchorKind='CANCELLATION_SNAPSHOT' AND anchorSalePaymentId IS NULL AND anchorOnlinePaymentId IS NULL)
  OR (anchorKind='SALE_PAYMENT'        AND anchorSalePaymentId IS NOT NULL AND anchorOnlinePaymentId IS NULL)
  OR (anchorKind='ONLINE_PAYMENT'      AND anchorOnlinePaymentId IS NOT NULL AND anchorSalePaymentId IS NULL)
)
```
(Não usar um único `num_nonnulls` para subject e anchor — são responsabilidades diferentes.)

## 8. PAY-10 / PAY-12 mesmo dinheiro (§8)

- Recibos **locais** (SalePayments) e recibo do **provedor** (OnlinePayment) são **writers disjuntos e NÃO ligados** (verificado: único `salePayment.create` = addSalePayment; conclusão online não cria SalePayment).
- Se o webhook tardio é da **mesma OnlinePayment** já ancorada → `UNIQUE(anchorOnlinePaymentId, type)` casa → **ensure/no-op** (0 duplicata).
- Se é uma **OnlinePayment distinta / dinheiro adicional** → ocorrência distinta → novo case. **Não deduplicar coisas diferentes só por pertencerem à mesma Sale.**

## 9. Múltiplos recibos com case aberto (§9)

Numa Sale **CANCELADA**, `addSalePayment` exige ABERTA → SalePayments locais **congelados** (1 snapshot). `OnlinePayment.saleId @unique` (schema59) → **1** OnlinePayment por Sale. ⇒ hoje uma Sale cancelada tem **no máximo 2 ocorrências** (snapshot local + 1 provedor). "X/Y/Z chegando" só é possível sob schema60 (multi-attempt → N OnlinePayments) — cada uma âncora distinta → N cases (Modelo A). Regressão: mesmos X/Y/Z reobservados ×10 → 0 duplicatas (constraint full na âncora); recibo genuinamente novo W → nova ocorrência representada **exatamente uma vez**.

## 10/11. Universo de recibos + double-count (§10/§11) — ACHADO CRÍTICO

Verificado em produção: **#37 tem SalePayment PIX 98.50 E OnlinePayment RECEIVED 98.50 — o MESMO dinheiro representado duas vezes, sem link** (o operador registrou um PIX manual para uma venda também paga online); **#104** é online puro (OnlinePayment 9.90, sem SalePayment); `Sale.totalPaid = Σ SalePayment` (recomputeSaleTotals) — **não** inclui OnlinePayment. ⇒ **`Σ SalePayment + Σ OnlinePayment RECEIVED` DOUBLE-COUNTA #37** (98.50 → 197.00 = falso overpayment).

**Fonte canônica definida (por canal, nunca soma cega):**
```
aggregateRecognizedReceipts(Sale) =
  se tem OnlinePayment RECEIVED/CONFIRMED  E  tem SalePayment  → NÃO somar (overlap possível) → condição de reconciliação DOUBLE_REPRESENTATION (ex.: #37); overpayment NÃO computado por soma
  se só OnlinePayment RECEIVED             → OnlinePayment.value
  se só SalePayment                         → Σ SalePayment.amount (= totalPaid)
```
**§11 `coveredThroughReceiptId` = SalePayment.id NÃO é fonte canônica completa** (ignora OnlinePayment). ⇒ substituído por âncora concreta de trigger (§12). **Follow-up registrado:** um link `SalePayment.onlinePaymentId?` (futuro) permitiria dedup limpo; sem ele, Sale-com-ambos é um case (não um overpayment por soma). **#37 vira um case** sob o novo modelo (DOUBLE_REPRESENTATION / MANUAL_RECEIPT_UNVERIFIED do PIX que espelha o online).

## 12. Trigger concreto > watermark abstrato (§12)

**Adotado:** OVERPAYMENT ancora ao **recibo concreto que cruzou o limite** — `anchorSalePaymentId` (o SalePayment que levou `aggregate` de ≤target para >target) ou `anchorOnlinePaymentId` (se online). **Rejeitado** `coveredThroughReceiptId` (watermark abstrato). Identidade mais verdadeira: "o recibo R que abriu o overpayment".

## 13. Overpayment exato (§13)

`aggregateRecognizedReceipts − settlementTarget ≥ R$0,01` (Decimal/centavos; comparar `amount`, não `netAmount`). `target 100.00 ∧ aggregate 100.01 → exceção`.

## 14. Overpayment sobre já-overpago (§14)

`target 100 · A → 100.01 (case OPEN, âncora A) · B → 110.01`. B é dinheiro novo → **nova ocorrência ancorada em B** → novo case (Modelo A permite 2 OPEN). B **não** desaparece. (Alternativa "anexar B ao case existente" rejeitada: exigiria linkage; Modelo A é mais simples e não perde B.)

## 15. Resolução multi-reason (§15)

Um único case com `reasons[]` é aceitável **somente se uma única disposição administrativa tratar corretamente todas as reasons**. **Regra dura:** um case só chega a terminal (`RESOLVED`) quando **TODAS** as reasons estão satisfeitas. Se duas reasons exigem dispositions incompatíveis (ex.: uma exige REFUND, outra exige VERIFY_EVIDENCE, sem uma ação que cubra ambas) → **separar em cases distintos**. `can one case be RESOLVED while one reason remains unresolved? = NÃO`.

## 16. Prioridade de primary-type (§16)

`type` serve para **workflow/roteamento/índice**; `reasons[]` carrega **toda** obrigação financeira; como o terminal exige **todas** as reasons satisfeitas (§15), a prioridade **não esconde** obrigação. Justificativa da precedência:
- `CANCELLED_SALE_WITH_RECEIPT` (dinheiro numa venda morta — sem venda válida a atribuir; mais severo).
- `PROVIDER_AMOUNT_MISMATCH` (provedor pagou valor errado; venda não concluída, fail-closed).
- `OVERPAYMENT` (excesso numa venda válida; delta financeiro).
- `MANUAL_RECEIPT_UNVERIFIED` (lacuna de prova; menor risco financeiro direto).
Documentado: prioridade = ordem de severidade financeira/urgência de workflow, **não** substitui a satisfação de cada reason.

## 17. ACCEPTED_AS_PAYMENT — REMOVIDO do v1 (§17)

**Removido** como terminal "sem efeito". Se dinheiro é aceito contábil/operacionalmente como pagamento, isso tem semântica própria e possíveis side-effects (conclusão/estoque/fidelidade) → **fora do case-only v1**. Não afirmar que ocorreu se nada aconteceu.

## 18/19. Resolução terminal v1 (§18/§19)

**Único terminal outcome do v1 = `NO_FINANCIAL_ACTION_REQUIRED`**, e apenas quando: `ADMIN` + reason explícita + **nenhuma obrigação financeira pendente**. Se `requiredAction ∈ {REFUND, VERIFY_EVIDENCE, DECIDE_DISPOSITION}` → **não pode RESOLVED** no v1 (especialmente `REFUND` — impossível sem `PaymentAdjustment`). **Menor superfície segura recomendada:** v1 permite `OPEN → UNDER_REVIEW` livremente, e `RESOLVED` só via `NO_FINANCIAL_ACTION_REQUIRED`; todos os casos com obrigação financeira real permanecem **não-terminalizados** até o slice do `PaymentAdjustment`.

## 20/21. Backfill #1/#21/#127 (§20/§21)

- **#1/#21:** `refund evidence UNKNOWN` **não** bloqueia. Backfill: `type=CANCELLED_SALE_WITH_RECEIPT`, subject Sale, âncora CANCELLATION_SNAPSHOT, `requiredAction=DECIDE_DISPOSITION`, `status=OPEN`, `origin=BACKFILL`, `occurredAt`=cancelamento histórico, `detectedAt`=backfill. Sem resolução automática.
- **#127:** ocorrência concreta = o SalePayment PIX 109.90 (`anchorSalePaymentId`). `type=OVERPAYMENT` (delta +3.00), `reasons={OVERPAYMENT, MANUAL_RECEIPT_UNVERIFIED}`, `requiredAction=DECIDE_DISPOSITION`, `origin=BACKFILL`. **Não** fabricar e2eId/txid/refund/prova bancária.

## 22. Dependências de política de negócio (§22)

O slice S2 case-only **NÃO** depende de: fonte exata do e2e do PIX (evidência pode ficar ausente → MANUAL_RECEIPT_UNVERIFIED); disposição de estorno de #1/#21 (case fica OPEN); workflow de refund em dinheiro (refund fora de escopo). ⇒ **nenhuma decisão do Bruno bloqueia a persistência/detecção do v1.** (As decisões dele são pré-requisito do slice de `PaymentAdjustment`/refund, não do case-only.)

## 23. Primeiro slice final (§23)

**Dentro:** `PaymentReconciliationCase` + invariantes de ocorrência/idempotência + backfill histórico controlado + integração PAY-10/PAY-12/PAY-13 + tela Financeiro (lista/detalhe read + UNDER_REVIEW + RESOLVED-sem-dinheiro). **Fora:** `PaymentAdjustment`, refund, CashMovement, provider refund, PAY-13b2, mutação contábil, aceitação automática.

## 24. Modelo DB final (§24) — NÃO APLICAR

```prisma
model PaymentReconciliationCase {
  id                String  @id @default(cuid())
  type              PaymentReconciliationType
  reasons           PaymentReconciliationReason[]         // enum array (Postgres) — todas as condições
  status            PaymentReconciliationStatus @default(OPEN)   // OPEN | UNDER_REVIEW | RESOLVED
  requiredAction    PaymentReconciliationAction  @default(REVIEW) // NONE|REVIEW|VERIFY_EVIDENCE|REFUND|DECIDE_DISPOSITION
  resolutionOutcome PaymentReconciliationOutcome?          // v1: só NO_FINANCIAL_ACTION_REQUIRED
  // subject (sempre) + occurrence anchor (exatamente um por anchorKind)
  subjectSaleId     String
  anchorKind        PaymentReconciliationAnchorKind        // CANCELLATION_SNAPSHOT | SALE_PAYMENT | ONLINE_PAYMENT
  anchorSalePaymentId   String?
  anchorOnlinePaymentId String?
  // snapshots de valor (auditoria; não é ledger)
  receiptAmount     Decimal? @db.Decimal(14,2)
  settlementTarget  Decimal? @db.Decimal(14,2)
  deltaAmount       Decimal? @db.Decimal(14,2)
  // evidência externa opcional
  externalTransactionId String?
  externalSource        String?
  evidenceReference     String?
  firstDetectionTrigger PaymentReconciliationTrigger
  origin            PaymentReconciliationOrigin @default(LIVE)   // LIVE | BACKFILL
  occurredAt        DateTime
  detectedAt        DateTime @default(now())
  openedById        String?  ; reviewedById String? ; reviewedAt DateTime?
  resolvedById      String?  ; resolvedAt DateTime? ; resolutionReason String?
  sale          Sale           @relation(fields:[subjectSaleId], references:[id], onDelete: Restrict)
  anchorSalePayment   SalePayment?   @relation(fields:[anchorSalePaymentId], references:[id], onDelete: Restrict)
  anchorOnlinePayment OnlinePayment? @relation(fields:[anchorOnlinePaymentId], references:[id], onDelete: Restrict)
  openedBy      User?          @relation(fields:[openedById], references:[id], onDelete: SetNull)
  // PaymentAdjustment[] adjustments  — slice futuro (fronteira F2 preservada)
}
```
**SQL — idempotência por ocorrência (full, todos os status):**
```sql
CREATE UNIQUE INDEX "prc_occ_salepayment" ON "PaymentReconciliationCase"("anchorSalePaymentId","type")   WHERE "anchorSalePaymentId"   IS NOT NULL;
CREATE UNIQUE INDEX "prc_occ_onlinepay"   ON "PaymentReconciliationCase"("anchorOnlinePaymentId","type") WHERE "anchorOnlinePaymentId" IS NOT NULL;
CREATE UNIQUE INDEX "prc_occ_cancel"      ON "PaymentReconciliationCase"("subjectSaleId","type")          WHERE "anchorKind" = 'CANCELLATION_SNAPSHOT';
-- subject/anchor CHECKs = §7 ; external id opcional único = §4 ; delete = RESTRICT (DATA-016) / actor SET NULL
```
**Sem** partial-unique de "1 aberto" (Modelo A). **Sem** `coveredThroughReceiptId`. **Sem** `PaymentAdjustment` no v1.

## 25. Matriz de idempotência (§25) — RED→GREEN futuro

| Cenário | financial occurrences persisted | cases persisted |
|---|---|---|
| mesmo PAY-10 webhook ×10 | 1 | 1 |
| mesmo PAY-13 webhook ×10 | 1 | 1 |
| mesmo SalePayment manual re-scan ×10 | 1 | 1 |
| mesmo backfill re-run ×10 | 0 novos | idempotente (ensure) |
| recibo novo com case aberto | +1 | +1 (Modelo A) |
| recibo novo após case resolvido | +1 | +1 |
| split receipts (cancelada) | 1 snapshot | 1 |
| webhook concorrente ×10 | 1 (constraint) | 1 |
| cancel ‖ update concorrente | conforme locks (claim) | ≤1 por ocorrência |

## 26. Canários (§26) — read-only

`PAY-13a natural CREATE canary = 0` · `PAY-13b1 UPDATE_VALUE natural canary = 0` → nenhum disponível. 0 mutação.

## 27. Decisões finais (§27)

```
case aggregation model                 = A (um case por ocorrência financeira imutável; UI agrupa por Sale)
multiple open cases per subject/type   = YES (dedupe é por ocorrência, não por assunto aberto)
occurrence linkage model               = nenhum (Modelo A ancora por FK concreta; sem tabela de linkage/audit-event)
canonical subject meaning              = entidade cujo problema financeiro é reconciliado (Sale; materializada como subjectSaleId)
occurrence anchor meaning              = fato imutável que prova a ocorrência (FK concreta), separado do subject
CANCELLED subject                      = Sale
CANCELLED local occurrence anchor      = CANCELLATION_SNAPSHOT (subjectSaleId; recibos locais congelados; 1/Sale; cobre split)
CANCELLED late-provider anchor         = anchorOnlinePaymentId (por OnlinePayment)
MISMATCH subject/anchor                = subject Sale / anchor onlinePaymentId
MANUAL subject/anchor                  = subject Sale / anchor salePaymentId
OVERPAYMENT subject/anchor             = subject Sale / anchor = recibo concreto que cruzou o limite (triggeringSalePaymentId ou onlinePaymentId)
recognized receipt universe            = por CANAL (só SalePayment → Σ SalePayment; só OnlinePayment → OnlinePayment.value; AMBOS → não somar → DOUBLE_REPRESENTATION case)
online/local double-count protection   = sem link estrutural hoje (#37 prova overlap) → per-canal + Sale-com-ambos vira case; follow-up: SalePayment.onlinePaymentId? p/ dedup limpo
coveredThroughReceiptId retained       = NÃO (substituído por trigger concreto)
new money while case open              = nova ocorrência → novo case (Modelo A; nunca bloqueado/perdido)
multi-reason resolution rule           = terminal só quando TODAS as reasons satisfeitas; dispositions incompatíveis → cases separados
primary-type priority final            = CANCELLED > MISMATCH > OVERPAYMENT > MANUAL (severidade/workflow); reasons[] carrega toda obrigação; prioridade não esconde obrigação
V1 terminal outcomes                   = só NO_FINANCIAL_ACTION_REQUIRED (ADMIN + reason + 0 obrigação pendente); REFUND/etc não-terminalizáveis no v1
ACCEPTED_AS_PAYMENT in v1              = REMOVIDO
#1/#21 policy blocks implementation    = NÃO
PIX evidence policy blocks             = NÃO (evidência pode ficar ausente)
cash refund policy blocks              = NÃO (refund fora de escopo v1)
first implementation slice             = S2 (Case-only): case + ocorrência/idempotência + backfill + PAY-10/12/13 + tela Financeiro; sem adjustment/refund/cash/aceitação
design ready for implementation        = YES (slice S2); implementation authorized = NO neste GO
```

## 28. Veredito

**F2 FINAL DESIGN GATE PASSED — design PRONTO para implementação (slice S2 case-only); implementação NÃO autorizada neste GO.** Modelo **A** (um case por ocorrência imutável; múltiplos OPEN por Sale permitidos; sem tabela de linkage) resolve a contradição "1 aberto × dinheiro novo": dedupe por **constraint full na âncora concreta**, nunca por "assunto aberto". **Subject (`subjectSaleId`) separado do occurrence anchor** (`anchorKind` + FK), com CHECKs distintos. CANCELLED ancora ao fato (snapshot local congelado = 1/Sale, cobre split; provedor = 1/OnlinePayment). OVERPAYMENT ancora ao recibo-trigger concreto (sem watermark abstrato). **Achado crítico:** recibos online e locais são **desligados e podem representar o mesmo dinheiro (#37)** → `aggregateRecognizedReceipts` definido **por canal** (nunca soma cega), com Sale-com-ambos virando um case (double-representation); follow-up = link `SalePayment.onlinePaymentId?`. Multi-reason: terminal só com todas satisfeitas; prioridade de `type` não esconde obrigação. **v1 terminal só `NO_FINANCIAL_ACTION_REQUIRED`; `ACCEPTED_AS_PAYMENT` removido; refund/adjustment/cash fora.** #1/#21/#127 backfill sem bloqueador nem fabricação. Prod read-only: canários 0, 0 mutação.

**Novo follow-up registrado:** `#37` = double-representation (PIX manual 98.50 espelhando OnlinePayment RECEIVED 98.50, sem link) → sob o novo modelo é um case; e o link estrutural `SalePayment.onlinePaymentId?` é desejável para dedup de receita.

**Próximo GO recomendado:** "PAY-12/DATA-030 IMPLEMENTATION (schema61) — STAGING · SLICE S2 (Case-only)" — 1 tabela `PaymentReconciliationCase` + enums + índices únicos de ocorrência (full) + CHECKs subject/anchor + backfill idempotente (#1/#21/#127 incl. #37 double-representation) + writers idempotentes (cancelSaleCore/PAY-10/PAY-13/addSalePayment detect) + tela Financeiro (lista/detalhe, UNDER_REVIEW, RESOLVED-sem-dinheiro) + matriz de idempotência RED→GREEN; **sem** PaymentAdjustment/refund/cash. Depois: slice do `PaymentAdjustment`/refund (requer as decisões de política do Bruno). Se surgir cobrança online natural → canário PAY-13a; se surgir 1º UPDATE_VALUE natural → canário PAY-13b1. **PARAR. Não implementar. Não criar migration.**
