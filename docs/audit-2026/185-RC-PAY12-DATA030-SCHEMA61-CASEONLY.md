# 185 — RC BUILD · PAY-12 / DATA-030 · schema61 — PaymentReconciliationCase (case-only) — READY FOR PROD DEPLOY REVIEW

**Data:** 2026-09-11 · **Branch:** `fix/data-034-033` · **RC SHA:** `2d11f5c` (funcional `9484aac`) · **Produção atual:** runtime `5466608`, schema **59**, `PaymentReconciliationCase` **ABSENT** (read-only, 0 mutação) · **Escopo:** artefato case-only (schema61 + detecção + Financeiro + backfill), **sem** PaymentAdjustment/refund/cash/deploy/prod-backfill.

## §1 Canary precheck (hard gate)
`PAY-13a` natural CREATE (OnlinePayment desde 2026-09-09T17:35:52Z) = **0** · `PAY-13b1` UPDATE_VALUE (OnlinePaymentOperation) = **0**. Nenhum canário natural → prosseguir.

## §2 SHA funcional × artefato
`2d11f5c` difere de `9484aac` **somente** em `docs/audit-2026/184-…md` (89 linhas; 0 arquivos não-docs). Runtime/prisma/scripts/package/lock/Dockerfile idênticos ⇒ **funcional `9484aac` == artefato `2d11f5c`**. Revision do artefato = `2d11f5c`.

## §3 Manifest (delta `5466608..2d11f5c`) — sem delta incidental
- **prisma schema** 1 · **migration** 1 (`20260910211538_schema61_payment_reconciliation_case`) · **runtime** 5 (`domain/payment-reconciliation.ts`, `services/payment-reconciliation.service.ts`, `actions/payment-reconciliation.ts`, `services/payment.service.ts`, `services/sales.service.ts`) · **UI** 2 (`financeiro/conciliacao/page.tsx`, `components/financeiro/ReviewCaseButton.tsx`) · **unit test** 1 · **integration tests** 20 (1 novo + 19 cleanup de teardown) · **backfill** 1 · **docs** 10 (175–184).
- **package.json / package-lock.json / Dockerfile = 0** ⇒ dependências idênticas à prod (Next 15.5.24 / sharp 0.35.4 / js-yaml 4.3.2). Docs 175–184 aparecem porque `5466608` foi buildado antes deles (doc-only, 0 impacto runtime).

## §4/§5 Migration — aditiva (SQL cru auditado)
6 `CREATE TYPE` + 1 `CREATE TABLE` + 5 índices de suporte + 4 FKs (Sale/OnlinePayment/SalePayment **RESTRICT**, User SET NULL) + 2 CHECKs (`prc_anchor_kind_shape`, `prc_type_anchor_contract`) + **3 índices únicos parciais FULL** de ocorrência. **Nenhum** ALTER/DROP de coluna existente, **nenhum** RenameIndex incidental, **nenhuma** DDL destrutiva, **nenhum** backfill no boot. Colunas de Sale/SalePayment/OnlinePayment/OnlinePaymentOperation inalteradas. Índices de ocorrência keyed na **âncora** (não no status) ⇒ unicidade vale para OPEN, UNDER_REVIEW e qualquer status futuro (identidade da ocorrência).

## §6 Prova direta no PostgreSQL (staging descartável, `BEGIN…ROLLBACK`)
| Caso | Resultado |
|---|---|
| MANUAL/SALE_PAYMENT âncora=R subj=A | **accepted** |
| mesma ocorrência de novo | **rejected** (`prc_occ_sale_payment`) |
| mesma âncora R + OVERPAYMENT (tipo distinto) | **accepted** |
| SALE_PAYMENT kind mas com online id (shape errada) | **rejected** (`prc_anchor_kind_shape`) |
| PROVIDER_AMOUNT_MISMATCH + SALE_PAYMENT (type/anchor errado) | **rejected** (`prc_type_anchor_contract`) |
| MISMATCH/ONLINE_PAYMENT âncora=OP | **accepted** |
| CANCELLED/ONLINE_PAYMENT mesma OP (tipo distinto) | **accepted** |
| mesma OP + MISMATCH de novo | **rejected** (`prc_occ_online_payment`) |
| CANCELLED/CANCELLATION_SNAPSHOT subj=A | **accepted** |
| mesmo snapshot de novo | **rejected** (`prc_occ_cancellation_snapshot`) |

## §7 Subject ↔ anchor ownership
A posse (`anchor.saleId == subjectSaleId`) é primitiva de **aplicação** (`ensureReconciliationCase`, service linhas 47/51: lança "âncora não pertence à Sale"). O banco **não** materializa essa igualdade como constraint (não há CHECK cross-tabela) — logo uma inserção cross-sale seria aceita pelo DB e **rejeitada pelo service**. Guard confirmado no código; coberto pela suíte pay-12.

## §8 Snapshots monetários
`expectedAmountAtDetection`/`observedAmountAtDetection` (DECIMAL 14,2) preservam a razão histórica por tipo (CANCELLED snapshot local, PAY-10 recibo tardio, PAY-13 mismatch expected/observed, MANUAL observed, OVERPAYMENT observed/target). Nenhum case depende de recomputar o payable atual para explicar sua origem.

## §9/§10 Commitment boundary + timing do MANUAL
`Sale ABERTA` → SalePayment rascunho corrigível (add/remove só ABERTA via `ensureEditable`); **sair de ABERTA** (conclusão/cancelamento) → recibo vira fato durável. Provado (suíte pay-12): ABERTA + add PIX → **0 case**; remove PIX → permitido, **nenhum** case criado/apagado; **conclusão** → `MANUAL_RECEIPT_UNVERIFIED` na MESMA TX; reobservação (reabrir→reconcluir) ×N → **1 case**. Boundaries verificados: `concludeSaleCore` (detecta), `completeSaleManually`→core, `cancelSaleCore` (CANCELLED, não MANUAL), encomenda vinculada→core, `reopenSale` (não recria/apaga). Sem segundo path de compromisso que burle a detecção.

## §11 Atomicidade de commit
Conclusão é uma única TX: se a transação falha, `updateMany(ABERTA→CONCLUIDA)` não commita e o `ensureManualUnverifiedCase` (mesma TX) reverte junto ⇒ **case=0, concluded=false**. Vencedor único do claim (DATA-001/010B). Sem case órfão sem conclusão nem conclusão sem case requerido.

## §12 Remove após commitment
`manual PIX → conclusão → case → reopenSale → removeSalePayment` ⇒ **BusinessError tipado** ("pendência de conciliação… Financeiro › Conciliação"); case e SalePayment **preservados**; erro de FK cru **não** exposto. Sem pre-delete cleanup.

## §13 Hard-delete search
`grep paymentReconciliationCase.(delete|deleteMany)` no runtime (`src/`) = **0 call-sites**. Backfill = create-only. Teardown de teste = permitido (fora do runtime).

## §14 FK RESTRICT cru (DB)
`DELETE` de SalePayment ancorado → **rejeitado**; OnlinePayment ancorado → **rejeitado**; Sale subject → **rejeitado**. Independe do service.

## §15 DATA-016
`confdeltype` (Postgres): `OnlinePaymentOperation.onlinePaymentId→OnlinePayment = r`, `PaymentReconciliationCase.{subjectSaleId→Sale, anchorOnlinePaymentId→OnlinePayment, anchorSalePaymentId→SalePayment} = r` (RESTRICT); refs a User = SET NULL. Nenhuma facilidade administrativa apaga auditoria financeira.

## §16/§17/§18 PAY-12 / PAY-10 / PAY-13 (suíte, verde)
- **PAY-12**: cancelamento autoritativo + `CANCELLED_SALE_WITH_RECEIPT/CANCELLATION_SNAPSHOT` na TX; ×10 → 1.
- **PAY-10**: recibo tardio do provedor em venda **CANCELADA** → fato preservado, venda continua CANCELADA, case âncora ONLINE_PAYMENT; webhook ×10 / concorrente ×20 → 1; **sem** `concludeSaleCore`.
- **PAY-13**: valor divergente → fato preservado, venda **fail-closed** (não concluída), `PROVIDER_AMOUNT_MISMATCH` com expected/observed; webhook ×10 → 1. Case **não** substitui a barreira.

## §19 OVERPAYMENT
Criação ao vivo = **none** (cap DATA-034 em `addSalePayment` recusa `amount>remaining`; `assertSaleSettledForCompletion` recusa concluir com `pago>alvo`). Sem detector morto escondido em runtime. **Backfill-capable** (âncora = SalePayment histórico). Regressão: alvo 100.00 + recibos históricos 100.01 → backfill case.

## §20 Mixed representation / #37
Regra dura: `SalePayment + OnlinePayment` sem identidade estrutural **nunca** somados cegamente. `#37` (PIX 98.50 + OnlinePayment RECEIVED 98.50) → **0** cases automáticos (ambiguidade). **RECEIPT-IDENTITY-01** permanece **OPEN**. Não afirmado como double payment/receipt.

## §22/§23/§24 Backfill (clone prod-like das 4 achados canônicos)
Fixtures fiéis à forma real de prod (#1 CANCELADA/CARTAO 79.90; #21 CANCELADA/CARTAO 29.90; #127 CONCLUIDA/PIX 109.90 sobre base 106.90; #37 CONCLUIDA/PIX 98.50 + OnlinePayment RECEIVED 98.50).
- **Dry-run** = 5 linhas: #1→1 CANCELLED, #21→1 CANCELLED, #127→OVERPAYMENT+MANUAL (2), #37→skip. **Total apply esperado = 4.**
- **Apply** created=**4**; **rerun** created=**0**; **rerun** created=**0**. Fingerprint dos 4 cases idêntico entre execuções (`1ab00c9b…`, n=4).
- **Fontes intactas**: fingerprint de Sale/SalePayment/OnlinePayment **inalterado** (`1b897a9c…` antes = depois). Única mutação = inserts em `PaymentReconciliationCase`. Todos `origin=BACKFILL`.
- Backfill é **standalone/explícito/idempotente**, **não** boot/seed (entrypoint/seed não o referenciam).

## §25/§26/§27/§28 RBAC / UI / público / reporting
`/financeiro/conciliacao` (RSC, auth-gated backoffice). Única ação mutante = `markCaseUnderReviewAction` com `requireRole("ADMIN")` **no servidor** (OPERADOR falha independente da UI). **Sem** delete/resolve/refund/adjustment/accept. Nenhuma rota pública expõe case/notas/snapshots/atores. Reporting/receita/caixa **não** reescritos (manifest §3 sem alterações nesses serviços).

## §29/§30/§31 Compatibilidade runtime antigo × schema61 / rollback boundary
Determinado por construção, sem bootar a imagem antiga (cujo entrypoint roda `migrate deploy`+seed → mutação não-controlada; recusado por disciplina):
- **§29 (0 cases)**: migration aditiva ⇒ o cliente Prisma do runtime `5466608` (schema59) nunca referencia a tabela nova ⇒ **estruturalmente compatível**.
- **§30 (cases>0)**: única divergência = deletes destrutivos de linhas ancoradas, bloqueados pelo **FK RESTRICT no DB** (§14), independente do runtime. O `removeSalePayment` do `5466608` (sem cleanup/checagem de case) receberia um erro de FK cru (P2003) em vez de BusinessError → "technically runnable, **semantically degraded**". Leituras/checkout normais inalterados.
- **§31 boundary**: `schema61 + 0 cases` → rollback p/ runtime antigo é candidato seguro. Após a **1ª case row** → runtime antigo semanticamente degradado. Em incidente pós-backfill: **preservar schema61 + cases + forward-fix/desabilitar feature**, nunca apagar cases nem enfraquecer FK.

## §32 Ordem de deploy recomendada (caracterização, sem executar)
1. migrate `59→61`; 2. validar tabela/constraints, `cases=0`; 3. swap runtime `5466608→2d11f5c`; 4. validar criação de case ao vivo; 5. rodar backfill de produção **explicitamente** (GO separado); 6. verificar os cases esperados; 7. observar. Mantém a maior janela de rollback antes do backfill. Nenhum detalhe do código exige ordem diferente.

## §33 Migration lock analysis (medido, staging)
DDL puro < 1s. FK-adds nas tabelas existentes: Sale **12.9ms**, OnlinePayment **4.4ms**, SalePayment **2.1ms**, User **4.1ms** — a tabela filha nasce **vazia**, então a validação do FK varre o filho vazio (não o pai) ⇒ sem scan das tabelas grandes; `AccessExclusive` só na tabela nova; `ShareRowExclusive` breve nas referenciadas (adicionar trigger). **Candidata a deployment online** com preflight de locks; blackout curto off-peak = conservador, não obrigatório.

## §34 Test flake classification
`opsext-02-*` / `data-006/019` (concorrência do worker de notificação) falham não-deterministicamente sob carga, mesmo com `fileParallelism:false` — timing de `dispatchOutbound`/`pg_stat_activity`/recovery. **Pré-existente** (assinatura reproduzida no commit-pai `560e3d7`, sem esta correção: 3 execuções = 496/496, 496/496, 8 falhas). Nunca tocou suítes de vendas/conciliação. Não reinterpretado como flake sem reprodução no baseline.

## §35/§36 Gates (estado final selecionado — tudo verde)
| Gate | Resultado |
|---|---|
| targeted (pay-12 + PAY-10/12a/13/13a/13b1 + DATA-006/033/034) | **152 / 152** (9 arquivos) |
| pay-12 reconciliation | **15 / 15** |
| full integration | **500 / 500** (58 arquivos) |
| unit | **176 / 176** (16) |
| components | **46 / 46** (8) |
| security | **189 / 189** (22) |
| expected fails / waiver | **0 / 0** |
| tsc / lint | **0 / 0** |
| npm audit (all / omit dev) | **0 / 0** |

## §37/§38/§39/§40 Clean-room build + artifact freeze
Build único `--no-cache` (Node 20, worktree limpo `2d11f5c`), 123.7s, exit 0.

```
production baseline   = runtime 5466608 / schema 59 / recon ABSENT / restarts 0
functional SHA        = 9484aac
RC SHA                = 2d11f5c
Image ID              = sha256:dcdc9cb08b5376d8836c14f86d67373cee80f69bc8af3a45cb079b6a3b4af5bb
OCI revision          = 2d11f5c
/app/COMMIT           = commit=2d11f5c lock=38d121c79f5b… build=2026-09-11T15:19:18Z
tag                   = casa-roxa-gestao:release-20260911-schema61-reconciliation-2d11f5c
Node                  = v20.20.2
Next                  = 15.5.24
sharp                 = 0.35.4
js-yaml               = 4.3.2
lock SHA256           = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa
tar SHA256            = 64a1a90e5d4e1bac70d9f9aad64220245c7cd5a56dbee4654d60536cdb7162ac
tar bytes             = 417791488
```
- **§39 conteúdo**: migration schema61 presente **exatamente 1×** (60 migrations no total); backfill presente mas **inerte** (não referenciado por entrypoint/seed); **sem** `.env`/`.sql`/`.dump`/secret no `/app`.
- **§40 EtherHiding/supply = 0**: nenhum marcador de execução (`BinanceChain`/`window.ethereum`/`eval(atob`/`Function(atob` = 0 no output servido). Hits de `String.fromCharCode.apply` = decode binário legítimo (XLSX/PDF); `eth_call`/`bnbchain`/`0x6d4ce63c` = regex do **próprio detector** (`instrumentation.js`, o vigia anti-EtherHiding); `<script unpkg @simplewebauthn/browser>` = loader de passkey do próprio app (pré-existente). Deps byte-idênticas ao baseline de prod já limpo (lock inalterado, audit 0/0).

## §41 Produção read-only (imediatamente antes do freeze) — 0 mutação
runtime `5466608`, schema **59**, restarts **0**, `PaymentReconciliationCase` **ABSENT**. Candidatos (plano esperado de um backfill de prod **futuro**, não executado): cancelled-with-local-receipt **2** (#1/#21), cancelled-with-online **0**, manual-PIX-sem-online-concluídas **35**, overpayment local **4**, mixed-representation(#37-like) **1**. `PAY-13a` canário **0**, `PAY-13b1` canário **0**. (O clone canônico §22 rende exatamente 4; os números de prod acima são a magnitude read-only para um GO futuro.)

## §42 Sem production backfill
`production backfill = FORBIDDEN` neste GO. Apenas plano read-only (§41).

## Veredito
**PAY-12/DATA-030 CASE-ONLY = READY FOR PROD DEPLOY REVIEW.** Artefato `release-20260911-schema61-reconciliation-2d11f5c` (Image `sha256:dcdc9cb0…`, revision `2d11f5c`, funcional `9484aac`), migration schema61 aditiva (present 1×, DDL <1s, online-candidate), imutabilidade DATA-016 real (FK RESTRICT no DB + hard-delete runtime = 0), commitment boundary + fail-safe de remoção, backfill idempotente (apply 4→rerun 0, fontes intactas), #37/RECEIPT-IDENTITY-01 OPEN sem case automático, RBAC ADMIN-only sem ação de dinheiro, gates 152/15/500/176/46/189 tsc/lint/audit 0, EtherHiding 0, canários 0, prod 0 mutação. Deps idênticas à prod (Next 15.5.24/sharp 0.35.4/js-yaml 4.3.2).

**Próximo GO recomendado:** "PAY-12/DATA-030 PROD DEPLOY schema61" (two-stage: migrate 59→61 → validar cases=0 → swap runtime 5466608→2d11f5c → validar criação ao vivo → **backfill de produção explícito** → verificar → observar; rollback = imagem `release-20260910-schema59-pay13b1-5466608` enquanto 0 cases). Depois, o slice `PaymentAdjustment`/refund (requer políticas do Bruno). **PARAR. Não deployar. Não executar production backfill. Não implementar PaymentAdjustment/refund.**
