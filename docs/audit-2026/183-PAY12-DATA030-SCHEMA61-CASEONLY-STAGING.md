# 183 — PAY-12 / DATA-030 · schema61 — PaymentReconciliationCase (slice v1 case-only) — STAGING

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` (commit `88f001e`) · **Produção:** runtime `5466608`, schema **59** (read-only) · **Design:** docs [179](179-PAY12-DATA030-FINANCIAL-RECONCILIATION-CHARACTERIZATION.md)–[182](182-PAY12-DATA030-F2-FINAL-DESIGN-GATE.md) · **Slice:** `PaymentReconciliationCase` **only** (sem `PaymentAdjustment`/refund/cash). **Staging apenas — sem deploy.**

## 1. Canário (§1) — HARD GATE

`pay13a_canary = 0` · `pay13b1_op_canary = 0` → nenhum canário natural → prosseguir.

## 2. schema61 (§2–§22)

Migration `20260910211538_schema61_payment_reconciliation_case` (**label schema61**; é a **60ª migration** aplicada — o label `schema60` fica reservado para o PAY-13b2 não construído). **Aditiva:** 6 enums + tabela `PaymentReconciliationCase` + 4 FKs + 2 CHECKs + 3 índices únicos parciais (SQL cru) + índices; **nenhuma coluna alterada** em Sale/SalePayment/OnlinePayment/OnlinePaymentOperation (só back-relations Prisma). Removido o `RenameIndex` incidental de OutboundNotification (drift pré-existente).

- **case model (§2):** um case = uma ocorrência imutável; **sem `reasons[]`** (v1); mesma Sale/recibo pode ter MANUAL + OVERPAYMENT como **2 cases** (UI agrupa por Sale).
- **types (§3):** CANCELLED_SALE_WITH_RECEIPT, PROVIDER_AMOUNT_MISMATCH, MANUAL_RECEIPT_UNVERIFIED, OVERPAYMENT (só). DOUBLE_PROVIDER_RECEIPT/SUPERSEDED_ATTEMPT_RECEIVED = follow-ups.
- **statuses (§11):** `OPEN`, `UNDER_REVIEW` (**sem `RESOLVED`** — schema61 não declara disposição financeira final).
- **requiredAction (§13):** REVIEW / VERIFY_EVIDENCE / DECIDE_DISPOSITION (**sem REFUND** — refund é o slice futuro).
- **subject (§5):** `subjectSaleId NOT NULL` (Sale reconciliada). **occurrence anchor (§6):** `anchorKind` (CANCELLATION_SNAPSHOT/ONLINE_PAYMENT/SALE_PAYMENT) + `anchorOnlinePaymentId?`/`anchorSalePaymentId?` — conceitos distintos.
- **anchor/type CHECK (§7/§8):** `prc_anchor_kind_shape` (kind ↔ colunas) + `prc_type_anchor_contract` (type ↔ kind).
- **occurrence unique (§9):** 3 índices únicos **FULL** (todos os status) — `(subjectSaleId,type) WHERE CANCELLATION_SNAPSHOT`, `(anchorOnlinePaymentId,type)`, `(anchorSalePaymentId,type)` → mesmo fato ×N = 1 case (mesmo após futura resolução); dinheiro novo (âncora nova) = novo case.
- **snapshots (§15/§16):** `expectedAmountAtDetection`/`observedAmountAtDetection` (Decimal); difference derivada.
- **origin/detection (§14):** `origin` LIVE/BACKFILL, `firstDetectionTrigger` (imutável), `occurredAt` (evento histórico), `detectedAt` (detecção real).
- **delete (§20/§45):** todas as FKs de âncora/subject = **RESTRICT** (não sumir por cascade de Sale/User; DATA-016); `reviewedBy` = SET NULL.

**Migration (§42):** aplicada em staging 59→60, wall ~3.9 s (inclui startup do container efêmero; DDL de tabela nova = rápido, AccessExclusive só na tabela nova + ShareRowExclusive breve nas referenciadas durante os FK-adds). pending 0. Estrutura: tabela + 2 CHECKs + 3 uniques de ocorrência presentes.

## 3. Idempotência (§29) e integrações (§25–§28, §30/§31)

`ensureReconciliationCase` = `createMany({skipDuplicates})` (= `ON CONFLICT DO NOTHING`, atômico **na TX**, sem P2002 vazado) + validação de contrato type↔anchor + **posse** (âncora concreta pertence à subjectSale, §10). Integrações **na mesma TX** do fato financeiro (§30):
- **PAY-12 (§25):** `cancelSaleCore` — recibos locais (Σ SalePayment>0) → CANCELLED/CANCELLATION_SNAPSHOT; OnlinePayment RECEIVED → CANCELLED/ONLINE_PAYMENT (âncora distinta, sem dedup por Sale).
- **PAY-10 (§26):** webhook RECEIVED numa venda **CANCELADA** (não concluída) → CANCELLED/ONLINE_PAYMENT; fato do provedor preservado, venda intocada.
- **PAY-13 (§27):** webhook com valor divergente → PROVIDER_AMOUNT_MISMATCH/ONLINE_PAYMENT; **aditivo à barreira fail-closed** (venda continua ABERTA, não concluída).
- **manual (§28):** `addSalePayment` PIX → MANUAL_RECEIPT_UNVERIFIED **somente se não houver ambiguidade** (a Sale não tem OnlinePayment RECEIVED — evita falso #37); OVERPAYMENT se Σ local cruzar o alvo (o cap DATA-034 torna isso inalcançável ao vivo — essencialmente só backfill).
- **removeSalePayment:** limpa cases ancorados NESTE SalePayment (o recibo — origem do case — está sendo desfeito pela correção do operador; libera o RESTRICT).
- **webhook ACK (§31):** DATA-006/PAY-10/PAY-13 preservados; evento repetido → ensure/no-op, sem 500.

## 4. #37 — RECEIPT-IDENTITY-01 (§4/§36)

#37 tem SalePayment PIX 98.50 + OnlinePayment RECEIVED 98.50 sem link estrutural. **Não** é afirmado como duplo pagamento/double receipt; MANUAL **não** é auto-criado (ambiguidade). **Follow-up RECEIPT-IDENTITY-01:** falta `SalePayment.onlinePaymentId?` (ou identidade de settlement) para deduplicar canais antes de somar. Não implementado neste GO.

## 5. Backfill (§23/§24/§43)

Script standalone `scripts/backfill-reconciliation.ts` (**não** roda no boot/seed), dry-run por padrão, `--apply` explícito, idempotente. Staging (fixtures prod-like #1/#21/#127/#37): **dry-run** = 5 linhas (2 CANCELLED, 1 OVERPAYMENT, 1 MANUAL, 1 skip #37) → **apply created=4** → **rerun created=0** (idempotente). Todos `origin=BACKFILL`, `status=OPEN`. **#37 → 0 cases** (ambiguidade). Backfill de produção **não** autorizado neste GO.

## 6. Testes (§37–§41/§46)

`tests/integration/pay-12-reconciliation-case.test.ts` (11) — cancelSaleCore idempotente, PAY-13 mismatch ×10=1, PAY-10 received-cancelled ×10=1, MANUAL vs #37-ambiguidade vs cartão, ensure ×10=1, multi-condição MANUAL+OVERPAYMENT=2, concorrência ×20 (sem P2002, 1 case), new-money (snapshot+provider = 2 âncoras). `src/domain/payment-reconciliation.test.ts` (6). **Regressões:** ajustei o cleanup de 19 suites (deletar recon cases antes de OnlinePayment/SalePayment — a proteção RESTRICT do case bloqueava os deletes de teardown); nenhuma alteração de comportamento de PAY-10/12a/13/13a/13b1/DATA-006/033/034.

| Gate | Resultado |
|---|---|
| targeted PAY-12 | **11 / 11** |
| full integration | **496 / 496** (58 arquivos; era 485/57) |
| unit | **176 / 176** (16; +6 recon domain) |
| components | 46 / 46 |
| security | 189 / 189 |
| expected fails / waiver | 0 / 0 |
| tsc / lint | **0 / 0** |
| npm audit (all / omit dev) | **0 / 0** |

## 7. RBAC / UI / reporting (§32–§35)

`/financeiro/conciliacao` (RSC): lista agrupada por Sale (abertas / em análise), tipo/status/ação/origem/valores/delta, link à venda; **nunca** afirma "devolvido/aceito". Ação única v1 = **"Marcar em análise"** (ADMIN via `requireRole`); OPERADOR só vê. **Nenhuma** role move dinheiro (sem refund/adjustment/cash). Reporting financeiro **não** reescrito (fora de escopo v1); o valor "pendente de conciliação" não é misturado com receita.

## 8. Rollback (§44) — old runtime × schema61

schema61 é **aditivo** → runtime `5466608` roda estruturalmente sobre schema61 (ignora a tabela nova); mas **não** cria/vê cases = **semanticamente degradado** (não é rollback plenamente equivalente). **Boundary:** rollback para `5466608` seguro **enquanto 0 recon cases** existirem; **depois** que cases existirem, o `removeSalePayment` do runtime antigo (que **não** limpa cases ancorados) falha por RESTRICT ao remover um SalePayment com case → rollback do app antigo torna-se operacionalmente inseguro para essa operação. Preservar schema61 + cases; forward-fix.

## 9. Segurança / delete (§45)

Sale/OnlinePayment/SalePayment com case ancorado **não** podem ser apagados destrutivamente (RESTRICT). Exceção intencional: `removeSalePayment` limpa o case do próprio SalePayment (correção deliberada da origem, mesma TX).

## 10. Produção (§47) — read-only

runtime `5466608`, schema **59**, restarts 0, `PaymentReconciliationCase` **ABSENT** (staging-only), canários 0, cancelled_receipt **2** (candidatos históricos = #1/#21). **0 mutação.**

## 11. Veredito

**PAY-12/DATA-030 CASE-ONLY = FIXED IN STAGING / READY FOR RC.** schema61 aditivo aplicado em staging (60ª migration): `PaymentReconciliationCase` (Modelo A, idempotência FULL por âncora, subject≠anchor, CHECKs type↔anchor, status OPEN/UNDER_REVIEW sem RESOLVED, requiredAction sem REFUND). Integrações idempotentes na TX (PAY-10/12/13/manual), `removeSalePayment` limpa cases da origem, Financeiro read+marcar-em-análise (nada move dinheiro), backfill standalone idempotente (dry-run→apply 4→rerun 0; #37 skip). Gates verdes (11 targeted, 496 integration, 176 unit, 46 comp, 189 sec, tsc/lint/audit 0). PAY-10/12a/13/13a/13b1 preservados; #37 = follow-up RECEIPT-IDENTITY-01. Prod read-only, 0 mutação.

**Próximo GO recomendado:** "PAY-12/DATA-030 RC BUILD (schema61)" — artefato com a migration + runtime detection + Financeiro; **sem** PaymentAdjustment. Depois, o slice do `PaymentAdjustment`/refund (requer as decisões de política do Bruno: fonte de e2e/txid do PIX manual; #1/#21 estorno real vs retido; refund em dinheiro). Se surgir cobrança online natural → canário PAY-13a; se surgir 1º UPDATE_VALUE natural → canário PAY-13b1. **PARAR. Não construir RC. Não deployar. Não implementar PaymentAdjustment/refund.**
