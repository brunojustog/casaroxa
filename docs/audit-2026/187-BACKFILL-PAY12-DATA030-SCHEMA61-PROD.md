# 187 — HISTORICAL BACKFILL · PAY-12 / DATA-030 · schema61 — 41 cases APPLIED em PROD (complemento do doc 186)

**Data:** 2026-09-11 · **Host:** srv-apps (178.105.191.35) · **Runner:** worktree detached `2d11f5c` (funcional `9484aac`) · **Base:** doc [186](186-DEPLOY-PAY12-DATA030-SCHEMA61-PROD.md).

## Resumo
A adjudicação do doc 186 (dry-run 41 ≠ 4 esperados) foi resolvida: **os 41 são a população DATA-030 completa e semanticamente válida de produção**. Backfill **APLICADO** a partir de um checkout limpo do commit exato, byte-idêntico ao funcional. **PROD agora: 41 cases (BACKFILL 41 / LIVE 0), fontes financeiras intocadas.**

- **expectativa original (GO deploy) = 4** · **população descoberta/aplicada = 41** (2 CANCELLED + 4 OVERPAYMENT + 35 MANUAL; #37 skip).

## §1 Natural canary precheck — PASS
recon total **0**, LIVE **0**, PAY-13a **0**, PAY-13b1 **0** (runtime 2d11f5c/schema61/restarts 0).

## §2 Freeze source facts
Fingerprints (Sale 1e9a031f/167, SalePayment c838937a/160, OnlinePayment 85728d65/3, CashMovement 4b21bd9b/14, LoyaltyTransaction afca6979/51) — idênticos ao baseline do doc 186.

## §3 Exact runner provenance
Worktree **detached** em `2d11f5c`, `git status` limpo. Arquivos de negócio importados pelo script **byte-idênticos a `9484aac`** (diff vazio). SHA256:
```
scripts/backfill-reconciliation.ts          = 13666512e35ccd1530d6b954fff7f6fbca06bdf829d5d6db3830df1538b36ac7
src/lib/prisma.ts                           = 5d1acb6a959be1daa23a6d67f924eae626eac3a7d469b3f00d8cef48e094f084
src/domain/payable.ts                       = 8da9303d2dcdbd1a09f4fd06e9b804a4504b7d43efe29398bb49a87b7a0fc6d5
src/domain/payment-reconciliation.ts        = e4c2e474f21037a78a5853aa1f9e7fe46c403246df365e4fb7fc81df0e784dc1
src/server/services/payment-reconciliation.service.ts = e3f7c58a7aa30c5827df31396e5faced7a0fdad7c85741fdf3bb19b08d64cc6e
prisma/schema.prisma                        = d3a834638c9a7c2988bc79e48fe355707ea0769b32ffe79e392d7cacdba716d1
tsconfig.json                               = 6167f7c6ff2bb5e0078087e6dcbf7bbb7b3ed4ec94b4f7218e23f1aa129f8764
package-lock.json (lock SHA)                = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa (== aprovado)
```

## §4 Dependency reproduction
`npm ci` + `prisma generate` no worktree limpo (lock aprovado). App **não** iniciado; **sem** `.env` de dev/staging.

## §5 Production connection + external calls
Túnel SSH control-master `127.0.0.1:15544 → pg 172.20.0.2:5432`; `DATABASE_URL` explícito (usuário app `casaroxa_app`), mantido só no processo (não impresso). Env mínimo — **sem** ASAAS_API_KEY/AUTH/webhook secrets. Backfill importa apenas `@/lib/prisma` + `@/domain/*` + recon service ⇒ **external HTTP calls = 0** por construção.

## §6 Dry-run do runner exato
**42 linhas de plano = 41 creates + 1 skip (#37)**. Coincide com a adjudicação.

## §7 MANUAL 35 — adjudicado
| métrica | valor |
|---|---|
| manual total | **35** |
| CONCLUIDA (committed) | **35** |
| ABERTA (draft) | **0** |
| distinct anchor (SalePayment) | **35** |
| ownership mismatch (anchor.saleId ≠ subject) | **0** |
| excluded mixed representation (#37-like) | **1** (fora da população) |
| malformed / duplicate anchor | **0** |
Todos os 35 cruzaram a fronteira de compromisso (Sale CONCLUIDA), método PIX, sem OnlinePayment RECEIVED. Significado do case = **prova externa não representada no sistema** (não "pagamento inválido/fraude/não recebido").

## §8 #37 — exclusão dura
`#37` (SalePayment PIX 98.50 + OnlinePayment RECEIVED 98.50, sem link estrutural) → **0 cases automáticos**. **RECEIPT-IDENTITY-01 = OPEN.** Não chamado de double receipt.

## §9 OVERPAYMENT 4 — adjudicado (delta via `amount`, sem soma mixed-channel)
| sale | base | agg local | delta | status | online |
|---|---|---|---|---|---|
| #6 | 47.95 | 48.00 | **+0.05** | CONCLUIDA | none |
| #16 | 54.90 | 55.00 | **+0.10** | CONCLUIDA | none |
| #127 | 106.90 | 109.90 | **+3.00** | CONCLUIDA | none |
| #186 | 62.90 | 63.00 | **+0.10** | CONCLUIDA | none |
Todos delta ≥ R$0,01; nenhuma venda de overpayment tem OnlinePayment (0 soma mixed-channel).

## §10 CANCELLED 2 — adjudicado
`#1` CANCELADA, recibo local 79.90 (base 79.90), CANCELLATION_SNAPSHOT · `#21` CANCELADA, recibo local 29.90 (base 29.90). origin BACKFILL, requiredAction DECIDE_DISPOSITION. Nenhuma evidência de refund inventada.

## §11/§12 Plano final + fingerprint
CANCELLED 2 + OVERPAYMENT 4 + MANUAL 35 = **41** (Modelo A: #127 tem OVERPAYMENT + MANUAL na mesma SalePayment — não deduplicar). **plan SHA256 = `57e17417731efe0cf0bd64782266d21eededf107d0fa2b6056cfcc7ee4d10eaf`** (sobre linhas de plano ordenadas). candidate count = 41.

## §13 Last pre-apply check
recon total **0**, LIVE **0** imediatamente antes do apply.

## §14 APPLY (cross Risk Boundary 2)
Execução única, `16:19:20Z`: **`created=41 skipped=0`**. Única tabela alterada = `PaymentReconciliationCase`.

## §16 Post-apply counts
```
total = 41 · BACKFILL = 41 · LIVE = 0
CANCELLED_SALE_WITH_RECEIPT = 2
OVERPAYMENT                 = 4
MANUAL_RECEIPT_UNVERIFIED   = 35
PROVIDER_AMOUNT_MISMATCH    = 0 (historical)
status: OPEN = 41
requiredAction: VERIFY_EVIDENCE = 35 · DECIDE_DISPOSITION = 6
```
#1/#21 = CANCELLED/CANCELLATION_SNAPSHOT/BACKFILL/OPEN/DECIDE_DISPOSITION. #127 = MANUAL (obs 109.90) + OVERPAYMENT (obs 109.90 / exp 106.90). #37 = 0 cases.

## §17 Rerun
`--apply` ×2 adicionais → **created=0** ambas (skipped=41). Idempotente.

## §18 Source fact immutability (pré == pós)
`fp_Sale 1e9a031f/167` · `fp_SalePayment c838937a/160` · `fp_OnlinePayment 85728d65/3` · `fp_CashMovement 4b21bd9b/14` · `fp_LoyaltyTransaction afca6979/51` — **todas idênticas ao baseline**. Backfill criou apenas cases; **0 mutação de fato financeiro fonte**.

## §19 UI wording (finding check)
`/financeiro/conciliacao` (RSC): labels — CANCELLED "Venda cancelada com recibo", MISMATCH "Valor divergente do provedor", MANUAL "Recibo manual sem comprovação", OVERPAYMENT "Pagamento acima do devido". Header: "um recebimento **existe** mas não é uma liquidação normal… registrar aqui NÃO devolve dinheiro nem aceita pagamento — apenas acompanha a pendência." → comunica *prova externa não representada*, **não** insinua inválido/fraude/dinheiro-não-recebido. **Nenhum finding.** (Runtime não alterado neste GO.)

## §20 Rollback boundary — MUDOU
Com **41 cases** existentes: **`5466608` = NOT EQUIVALENT BLIND ROLLBACK.** Estratégia: preservar schema61 + 41 cases + runtime capaz + forward-fix. **Não** apagar cases / drop table / enfraquecer FK. (Recovery lógico predeploy-schema61-20260911-154510Z.sql.gz permanece p/ desastre.)

## §21 Observação (~10 min pós-apply)
app running, restarts **0**, home 200, gestao 200, **5xx 0**, **Prisma 0**, recon total **41** (BACKFILL 41 / LIVE 0), PAY-13a 0, PAY-13b1 0, outbox SKIPPED:6 SENT:13 (sem notificação gerada pelo backfill). **§31 EtherHiding = 0** (imagem byte-idêntica ao scan do RC; Next 15.5.24/sharp 0.35.4/js-yaml 4.3.2).

## §22 Classificação final
**PAY-12/DATA-030 CASE-ONLY = PROD DEPLOYED / HISTORICAL BACKFILL VALIDATED / LIVE DETECTION CANARY PENDING.** Os writers live (concludeSaleCore MANUAL / cancelSaleCore CANCELLED / webhook PAY-10/13) **ainda não** foram exercitados por tráfego natural ⇒ **não** "fully PROD VALIDATED". A 1ª ocorrência `origin=LIVE` será um canário natural a reportar (não misturar com backfill; não resolver/alterar).

**PARAR. Não implementar PaymentAdjustment/refund. Não iniciar PAY-13b2. Não rebuildar aplicação.**
