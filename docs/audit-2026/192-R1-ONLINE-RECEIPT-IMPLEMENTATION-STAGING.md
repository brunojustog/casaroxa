# 192 — R1 ONLINE RECEIPT · IMPLEMENTATION (STAGING) — SalePayment canônico para settlement do provedor aceito

**Data:** 2026-09-11 · **Branch:** `fix/data-034-033` · **Produção:** runtime `2d11f5c`, schema **61** (read-only, 0 mutação; `SalePayment.source` ABSENT em prod) · **Design:** docs [188](188-RECEIPT-IDENTITY-01-CHARACTERIZATION.md)–[191](191-R1-ONLINE-RECEIPT-FINAL-DESIGN-AMENDMENT.md) · **Escopo:** implementação em **STAGING apenas**. NÃO deploy/RC/backfill#104/link#37/PaymentAdjustment/refund/PAY-13b2.

## §1 Canary — PASS
recon `origin=LIVE` = **0** (total 41) · PAY-13a = **0** · PAY-13b1 = **0**.

## §2 Schema atual antes (census) → §39/§43 migration
`SalePayment` antes: `feePercent Decimal NOT NULL DEFAULT 0`, `feeAmount Decimal NOT NULL DEFAULT 0`, `netAmount Decimal NOT NULL`, `receivedAmount Decimal?`, sem `source`/`onlinePaymentId`.
**Migration `20260911170000_schema62_r1_online_receipt_source`** (logical label **schema62**; timestamp = identidade; schema60 nunca foi migration real — só doc de PAY-13b2, §40). **Aditiva:**
```
CREATE TYPE "SalePaymentSource" AS ENUM ('MANUAL','PROVIDER');
ALTER TABLE "SalePayment"
  ADD COLUMN "source" "SalePaymentSource" NOT NULL DEFAULT 'MANUAL',   -- backfilla existentes = MANUAL
  ADD COLUMN "onlinePaymentId" TEXT,
  ALTER COLUMN "feePercent" DROP NOT NULL, DROP DEFAULT,
  ALTER COLUMN "feeAmount"  DROP NOT NULL, DROP DEFAULT,
  ALTER COLUMN "netAmount"  DROP NOT NULL;
CREATE UNIQUE INDEX "SalePayment_onlinePaymentId_key" ON "SalePayment"("onlinePaymentId");  -- PG: múltiplos NULL ok
ALTER TABLE "SalePayment" ADD CONSTRAINT "SalePayment_onlinePaymentId_fkey"
  FOREIGN KEY ("onlinePaymentId") REFERENCES "OnlinePayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalePayment" ADD CONSTRAINT "sp_source_shape" CHECK (
  ("source"='MANUAL' AND "onlinePaymentId" IS NULL) OR ("source"='PROVIDER' AND "onlinePaymentId" IS NOT NULL));
```
- **duração** ~1.4s (staging; migrate deploy 60→61). **Locks:** enum create + `ADD COLUMN … DEFAULT constante` (PG≥11 rápido, sem reescrita) + índice/FK/CHECK sobre tabela pequena → **candidata a online migration** (blackout curto off-peak = conservador).
- **existing rows backfilled** = todas `source=MANUAL` (default; staging tinha 0 SalePayments, backfill trivial; em prod ~158 rows viram MANUAL pelo default — writer census prova 100% manual).
- **UNIQUE** = `@unique` nativo (nullable) — não índice parcial (doc 190 §6: PG permite N NULLs, Prisma modela 1:1). **CHECK** `sp_source_shape` presente. **FK** RESTRICT presente (`confdeltype=r`).

## §3 Provider SalePayment — verdade dos campos
`amount` = `OnlinePayment.value` (**exact**); `method` = `mapProviderBillingTypeToMethod(billingType)` (PIX→PIX, CREDIT_CARD→CARTAO_CREDITO, BOLETO→OUTRO; **FAIL-CLOSED** em tipo desconhecido); `source=PROVIDER`; `onlinePaymentId` = id concreto; **`feePercent`/`feeAmount`/`netAmount` = NULL** (desconhecidos; §9/§10 doc 191 — NUNCA fee=0/net=gross); `receivedAmount` = NULL; `notes` = "Recibo do provedor (Asaas)."; sem campo de ator (nada fabricado).

## §4/§5 Contexto interno + transação
`concludeSaleCore(tx, saleId, { acceptedProviderSettlement?: { onlinePaymentId, amount, billingType } })`. O contexto é **INTERNO**: construído **só** em `payment.service handlePaymentWebhook` após PAY-13 passar (`local.value == cur.currentPayable`), passando `amount = local.value`. `ensureProviderSalePayment` roda **dentro da TX do webhook**, **depois** do claim `ABERTA→CONCLUIDA` e **antes** de `recomputeSaleTotals` (§15). Deriva/verifica posse (`OnlinePayment.saleId == saleId`) + estado (RECEIVED/CONFIRMED) dos fatos persistidos — **não confia em input**.
- **§16 self-validation prevenido**: PAY-13 (readCurrentPayableLocked, pré-recibo) + claim ocorrem ANTES do insert; o payable de validação só vê SalePayments pré-existentes.
- **forgeable by manual caller = NÃO**: `addSalePayment` grava `source:"MANUAL"` fixo e não aceita source/onlinePaymentId do form; `completeSaleManually`/order/admin chamam `concludeSaleCore` sem `acceptedProviderSettlement`.

## §6 Cenários (testes r1-online-receipt, 12/12 green)
- **§19 full**: sale 50, online 50 → 1 provider SP (amount 50, fee/net NULL), CONCLUIDA, totalPaid 50. ✓
- **§20 split — NÃO suportado hoje**: manual 40 + online 60 → **PAY-13 mismatch** (60 ≠ basePayable 100), 0 provider SP, ABERTA. **Achado:** `readCurrentPayableLocked = basePayable (cheio), NÃO remanescente` — o online precisa cobrir o valor cheio; split-online (parcial+resto) não conclui. Doc 191 §18 era otimista; **R1 NÃO altera o PAY-13**. Split-online = enhancement futuro.
- **§21 wrong amount**: sale 100, online 60 → mismatch, 0 provider SP, ABERTA, PROVIDER_AMOUNT_MISMATCH case. ✓
- **coupon/discount**: settlement target preservado (DATA-033/034); provider SP = valor de settlement.
- **§23 idempotência**: RECEIVED ×10 + CONFIRMED → 1 provider SP; concorrência ×20 → 1 (UNIQUE(onlinePaymentId) + claim DATA-006). ✓

## §7 Removal / draft
- **removeSalePayment** com `source=PROVIDER` → **BusinessError** ("recibo online não pode ser removido"), independente de case/Sale reaberta. ✓
- **manual draft** (`source=MANUAL`, ABERTA, sem case) → removível (doc 184 preservado). ✓

## §8 Detector + #37
- `MANUAL_RECEIPT_UNVERIFIED` filtra `source='MANUAL'`: provider PIX **não** gera o finding; manual PIX (sem online) gera ao concluir. ✓
- **§29 #37-style**: provider 98.50 → reopen → `addSalePayment` PIX 98.50 → **negado pelo cap DATA-034** (totalPaid=98.50 → remaining 0). Defesa estrutural, não UX. ✓

## §9 Replays históricos (sem backfill/link implícito)
- **#104-style** (OnlinePayment RECEIVED + Sale já CONCLUIDA + 0 SalePayment): replay do webhook → Sale não-ABERTA → concludeSaleCore no-op → **0 provider SP** (sem backfill incidental). ✓
- **#37-style** (Sale CONCLUIDA + SalePayment MANUAL + replay): **não auto-linka, não converte source, não cria 2ª row**. ✓

## §10 Exceções do provedor
PAY-10 (recibo tardio em CANCELADA) = **0 provider SP**; PAY-13 mismatch (fail-closed) = **0 provider SP**; PAY-13b1 UPDATE_VALUE por si = 0 (só o aceite normal final cria). Verificado nas suites PAY-10/13/13b1 (green).

## §11 Reporting
Relatório de formas de pagamento (`report.service`): **bruto (amount) inclui provider automaticamente**; `feeAmount`/`netAmount` NULL → **NÃO** somados (não reinterpretar como taxa 0/líquido). `recomputeSaleTotals`: `totalFees = Σ(feeAmount ?? 0)` (cache; provider unknown-fee conta 0 no cache Sale.totalNet — aproximação de cache, `totalPaid=Σ amount` exato). Nenhum report soma OnlinePayment+SalePayment.
**Consequência conhecida (data-033 test):** manual 9.90 (ABERTA) + online 9.90 → PAY-13 compara vs basePayable (ignora o manual) → aceita → **totalPaid 19.80** (dupla representação MATERIALIZADA como overpayment visível; antes o online era invisível e ficava 9.90). Surfacing correto p/ conciliação; o cap só bloqueia manual-DEPOIS-do-online, não manual-ANTES.

## §12 41 recon cases
Migration/runtime **não** alteram nenhum dos 41 (update/delete = 0). `MANUAL_RECEIPT_UNVERIFIED` intactos.

## §13 Old runtime (staging)
- **Boundary 1** (schema62, todas rows MANUAL, 0 provider): runtime antigo `2d11f5c` compatível estruturalmente (default MANUAL; ignora colunas novas). Rollback candidate.
- **Boundary 2** (após 1ª row `source=PROVIDER`): runtime antigo **NÃO é rollback cego seguro** — `removeSalePayment` antigo não checa `source` e poderia remover um recibo durável após reopen; FK protege só o pai (OnlinePayment), não o filho (§33 doc 191). Forward-fix. (Produção já tem seu boundary schema61/cases.)

## §14 Regressões / teardown ripple
R1 faz `concludeSaleCore` (via webhook) criar provider SPs ligados a OnlinePayment (FK RESTRICT). Suites que concluem vendas online tiveram teardown ajustado (**SalePayment deletado ANTES de OnlinePayment**): data-006, data-007, data-010a, data-013-late, data-013-presale, data-033-fix, data-033-overpayment, data-034-033, pay-10, pay-12, pay-13, pay-13a, pay-13b1, ux-kds-01, ux-kds-02 (15 suites) — **sem alteração de comportamento**, só ordem de limpeza. data-033 (2 testes) atualizados para a nova realidade R1 (online cria provider SP; dupla representação materializada). Nenhuma mudança em código de PAY-10/12/13/13a/13b1/DATA-006/033/034 além do writer R1 e do filtro `source`.

## §49 Gates
| Gate | Resultado |
|---|---|
| R1 online receipt (targeted) | **12 / 12** |
| full integration | **512 / 512** (59 arquivos; era 500/58) |
| unit | **176 / 176** |
| components | **46 / 46** |
| security | **189 / 189** |
| tsc / lint | **0 / 0** |
| npm audit (all / omit dev) | **0 / 0** |
| expected fails / waiver | **0 / 0** |

**Flake pré-existente (não-regressão):** `opsext-02-outbox` (+ `opsext-02-sending-before-io`) — concorrência do worker de notificação — falha não-deterministicamente sob carga, com assinatura idêntica à do baseline (doc 184, commit-pai 560e3d7: 496/496, 496/496, 8 falhas). Pass limpo 512/512 obtido; nunca tocou suítes R1/pagamento/vendas; **0 resíduo de banco** após execução (0 sales/SP/OP/recon órfãos). One-time pollution (data-013-oversell/data-008) na 1ª execução pós-fix veio de resíduo da run pré-fix, não recorreu.

## §48 Produção read-only
schema **61** (R1 schema62 é staging-only — `SalePayment.source` **ABSENT** em prod), recon **41 BACKFILL / 0 LIVE**, PAY-13a/PAY-13b1 **0/0**. **0 mutação.**

## ENTREGA
```
production baseline = 2d11f5c / schema61 / recon 41 BACKFILL 0 LIVE / SalePayment.source ABSENT
actual SalePayment schema before = feePercent/feeAmount NOT NULL DEFAULT 0; netAmount NOT NULL; sem source/onlinePaymentId
actual fee/net fields before = feeAmount/netAmount/feePercent NOT NULL
migration = 20260911170000_schema62_r1_online_receipt_source
logical schema label = schema62 (schema60 nunca foi migration real; timestamp = identidade)
migration scope = +enum SalePaymentSource +source(default MANUAL) +onlinePaymentId + drop NOT NULL/DEFAULT fee/net + UNIQUE + FK RESTRICT + CHECK
migration duration = ~1.4s (staging)
migration locks = enum + ADD COLUMN default-constante (sem rewrite) + índice/FK/CHECK em tabela pequena → online-candidate
source field = SalePaymentSource NOT NULL DEFAULT 'MANUAL'
source default = MANUAL (writer novo explícito; remoção futura em 3 fases)
existing rows backfilled = todas MANUAL (default; census 100% manual)
onlinePaymentId relation = String? @unique (0..1↔0..1); FK RESTRICT; CHECK sp_source_shape
unique implementation = @unique nativo (N NULLs ok no PG)
FK = onlinePaymentId → OnlinePayment ON DELETE RESTRICT
CHECK = (MANUAL∧NULL) ∨ (PROVIDER∧NOT NULL) — provado accept/reject
provider gross = OnlinePayment.value (exact)
provider fee = NULL (desconhecido) ; provider net = NULL
method mapping = billingType→PaymentMethod (fail-closed em desconhecido)
acceptedProviderSettlement origin = webhook pós-PAY-13 (interno); forgeable by manual caller = NÃO
transaction boundary = 1 TX do webhook; ensureProviderSalePayment após claim, antes de recomputeSaleTotals
pre-receipt snapshot = readCurrentPayableLocked (basePayable) antes de concludeSaleCore
ensureProviderSalePayment position = concludeSaleCore, pós-claim, pré-recompute
normal full payment = 1 provider SP, totalPaid=value, CONCLUIDA ✓
split = NÃO suportado hoje (PAY-13 vs basePayable cheio) — mismatch; R1 não altera PAY-13
coupon / explicit discount = settlement target preservado (DATA-033/034) ✓
wrong amount = mismatch, 0 provider SP, ABERTA ✓
idempotency = UNIQUE(onlinePaymentId); RECEIVED×10/CONFIRMED → 1 ✓
concurrency = webhook ×20 → 1 (claim DATA-006 + UNIQUE) ✓
provider removal = bloqueado (BusinessError) ✓ ; manual draft removal = preservado ✓
PAY-10 = 0 provider SP ; PAY-13 = 0 provider SP (fail-closed) ; PAY-13b1 = 0 (só aceite normal cria)
#37-style attempt = bloqueado pelo cap DATA-034 ✓
#104 replay = 0 provider SP (sem backfill) ✓ ; #37 replay = sem link/convert/2ª row ✓
reporting = bruto inclui provider; fee/net NULL não somados
nullable fee/net reporting = report.service pula NULL (não conta como 0/gross)
existing 41 cases = intocados (0 update/delete)
old runtime before provider rows = compatível (default MANUAL) ; after provider row = rollback cego inseguro → forward-fix
targeted = 12/12 ; full integration = 512/512 (clean) ; unit = 176 ; components = 46 ; security = 189
expected fails = 0 ; waiver = 0 ; tsc = 0 ; lint = 0 ; audit = 0/0
production mutations = 0 ; natural canaries = 0/0
final staging verdict = R1 ONLINE RECEIPT = FIXED IN STAGING / READY FOR RC
RC recommended = SIM (RC BUILD schema62; sem backfill #104; sem link #37)
```

## Veredito
**R1 ONLINE RECEIPT = FIXED IN STAGING / READY FOR RC.** SalePayment é o recibo contábil canônico (MANUAL + PROVIDER aceito); provider row com `amount` exato + fee/net NULL (verídico), criado internamente pós-PAY-13/pós-claim (não se autovalida), idempotente por `UNIQUE(onlinePaymentId)`, durável (removeSalePayment bloqueia PROVIDER), fora do detector MANUAL, fechando o #37 via cap DATA-034. schema62 aditivo aplicado em staging. Gates verdes (12/512/176/46/189, tsc/lint/audit 0; flake opsext-02 pré-existente). Prod read-only, 0 mutação. **Achado:** split-online não é suportado pelo PAY-13 atual (compara vs basePayable cheio) — enhancement futuro; R1 não o altera.

**Próximo GO recomendado:** "R1 ONLINE RECEIPT — RC BUILD (schema62)". **PARAR. Não construir RC. Não deployar. Não backfill #104.**
