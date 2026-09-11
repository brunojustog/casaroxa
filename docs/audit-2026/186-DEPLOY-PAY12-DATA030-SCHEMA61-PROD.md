# 186 — PROD DEPLOY · PAY-12 / DATA-030 · schema61 — PaymentReconciliationCase (case-only) — RUNTIME+SCHEMA DEPLOYED / HISTORICAL BACKFILL STOP

**Data:** 2026-09-11 · **Host:** srv-apps (178.105.191.35), /opt/casaroxa · **Artefato:** `casa-roxa-gestao:release-20260911-schema61-reconciliation-2d11f5c` (funcional `9484aac`) · **Doc RC:** [185](185-RC-PAY12-DATA030-SCHEMA61-CASEONLY.md).

## Resumo executivo
- **RISK BOUNDARY 1 (schema + runtime): COMPLETO e saudável.** Migração `59→61` online (sem blackout, runtime antigo servindo), swap `5466608→2d11f5c`, identidade running == artefato aprovado, 0 cases, health OK, fontes financeiras intocadas.
- **RISK BOUNDARY 2 (backfill histórico): STOP (§16/§17) — AGUARDANDO ADJUDICAÇÃO.** Dois bloqueadores: (a) o dry-run real produz **41** cases, não os **4** esperados pelo GO; (b) o script de backfill aprovado **não roda a partir do artefato** (imagem runner não embarca `/app/src`). **Nenhum backfill aplicado.**

## §1 Canários (hard gate) — antes de qualquer mutation
`PAY-13a` natural CREATE = **0** · `PAY-13b1` UPDATE_VALUE = **0** → prosseguir.

## §2 Artifact identity (host) — MATCH
`TAR_MATCH=YES` (417791488 bytes, SHA256 `64a1a90e5d4e1bac70d9f9aad64220245c7cd5a56dbee4654d60536cdb7162ac`) · `IMAGE_ID_MATCH=YES` (`sha256:dcdc9cb08b5376d8836c14f86d67373cee80f69bc8af3a45cb079b6a3b4af5bb`) · `REVISION_MATCH=YES` (`2d11f5c`) · `LOCK_MATCH=YES` (`38d121c79f5b…`). `docker load` do tar congelado; sem rebuild.

## §3 Baseline (imediatamente antes)
runtime `5466608`, schema **59**, restarts **0**, status running, `PaymentReconciliationCase` **ABSENT**, health OK. Counts: Sales **167**, SalePayments **160**, OnlinePayments **3**, OnlinePaymentOperations **0**. Fingerprints capturados (§21). Pré-deploy backup lógico: `/opt/casaroxa/recovery/predeploy-schema61-20260911-154510Z.sql.gz` (313 296 bytes, gzip OK).

## §4 Historical source precheck — inalterado vs RC
`#1` CANCELADA/CARTAO 79.90 · `#21` CANCELADA/CARTAO 29.90 · `#127` CONCLUIDA rev 106.90/PIX 109.90 · `#37` CONCLUIDA rev 98.50/PIX 98.50 + OnlinePayment RECEIVED 98.50. Premissas do RC válidas.

## RISK BOUNDARY 1 — schema + runtime

### §5 Migration lock preflight — limpo
long-running txns (>30s) = **0**, blocking locks = **0** → migration online autorizada.

### §6 Migrate 59 → 61 (runtime 5466608 ainda servindo)
One-off container do artefato (`--entrypoint npx … prisma migrate deploy`). Aplicada **somente** `20260910211538_schema61_payment_reconciliation_case` (60 migrations, 1 pendente). START `2026-09-11T15:47:28.211Z` / 12:47:28 BRT · END `15:47:30.646Z` · **duração ~2.4s** · **exit 0**. App `5466608` `running` durante toda a janela. **Blackout usado = NENHUM.**

### §7 Post-migration structure
schema **60** (label schema61), pending **0**, `PaymentReconciliationCase` count **0**. Presentes: tabela, 6 enums, 4 FKs (subject/anchorOnline/anchorSale = **RESTRICT**, reviewedBy = SET NULL), 2 CHECKs (`prc_anchor_kind_shape`, `prc_type_anchor_contract`), 3 uniques de ocorrência (`prc_occ_*`), 9 índices totais. Nenhuma fixture inserida.

### §8 Old-runtime window (5466608 + schema61 + 0 cases) — validado em PROD
Smoke: `casaroxa.com.br/` 200, `/cardapio` 200, `gestao/login` 200, `gestao/` 307. restarts 0, 0 erros. **Confirma em produção: `schema61 + 0 cases → old runtime = rollback candidate`.**

### §9 Swap 5466608 → 2d11f5c
Backup do compose (`docker-compose.yml.bak-preschema61-20260911-154926Z`); `sed` do tag; `docker compose up -d app`. START `15:50:09.959Z` / 12:50:09 BRT · **READY (HTTP 200) ~8s**. Entrypoint: migrate deploy = "No pending migrations" (no-op), seed-critical OK (idempotente), seed-content OK (best-effort), Next.js 15.5.24. restarts **0**.

### §10 Running identity
runtime `2d11f5c`, funcional `9484aac`, Image ID `sha256:dcdc9cb08b5376…` (== aprovado), schema **60**. `/app/COMMIT`: commit=2d11f5c lock=38d121c79f5b… build=2026-09-11T15:19:18Z. Node **v20.20.2**, Next **15.5.24**, sharp **0.35.4**, js-yaml **4.3.2**.

## PHASE 1 — zero historical cases

### §11/§12 Cases + health
`PaymentReconciliationCase` count **0** (LIVE 0). Smoke: `/` 200, `/cardapio` 200, `/login` 200; `/vendas` `/pedidos` `/agenda` `/financeiro/conciliacao` = **307** (redirect a login sem sessão = saudável). `/financeiro/conciliacao` funciona com tabela vazia. **5xx 0 · Prisma 0 · Server Actions 0 · hydration 0.** (As linhas de log com "5432" são a porta do Postgres no startup, não 5xx.)

### §13 Sem teste sintético de criação de case
Não cancelei Sale real, não adicionei PIX artificial, não provoquei PAY-10/13. Evidência dos writers live = identidade do artefato + suítes RC + canário natural futuro.

### §14 Observação pré-backfill (~3–4 min)
`t=15:54:28Z`: recon 0, LIVE 0, PAY-13a 0, PAY-13b1 0, app running restarts 0, home 200, 5xx(5m) 0. Nenhum canário natural.

## RISK BOUNDARY 2 — historical backfill — **STOP**

### §15/§16 Production dry-run (plano real) — DIVERGÊNCIA
O script aprovado **não executa a partir da imagem runner** (`Cannot find module '@/lib/prisma'`: o build standalone **não** embarca `/app/src` nem `tsconfig.json`; os seeds funcionam por usarem imports relativos `./seed`). Plano computado por réplica **read-only** da lógica do backfill contra o banco de produção:

| bucket | qtd |
|---|---|
| CANCELLED / CANCELLATION_SNAPSHOT (local) | **2** (#1, #21) |
| CANCELLED / ONLINE_PAYMENT (provedor) | 0 |
| OVERPAYMENT / SALE_PAYMENT (não-cancelada) | **4** (inclui #127) |
| MANUAL_RECEIPT_UNVERIFIED / SALE_PAYMENT (PIX sem online) | **35** (inclui #127) |
| #37 ambiguidade → **skip** | 1 |
| **total a criar** | **41** |

O GO esperava **total = 4** (#1→1, #21→1, #127→2, #37→0). O real é **41** — a população DATA-030 completa de produção (35 recibos PIX manuais sem prova externa + 4 sobrepagamentos locais + 2 canceladas com recibo), já reportada em doc 185 §41 como "candidatos p/ backfill futuro". **§16 hard gate: volume/escopo inesperado vs o plano autorizado ⇒ NÃO aplicar.**

### §17/§18 Apply — NÃO EXECUTADO
Backfill **não** aplicado. `created` = **0** (nenhuma escrita). Aguardando adjudicação do Bruno sobre: (a) escopo (só os 4 canônicos vs os 41 reais) e (b) meio de execução (o artefato não roda o script; precisa de checkout com `src/` apontando ao banco de prod, ou re-empacotar o script sem alias `@/`).

### §21 Source fingerprints (pré == pós Boundary 1) — INTOCADAS
`Sale` `1e9a031f…` n=167 · `SalePayment` `c838937a…` n=160 · `OnlinePayment` `85728d65…` n=3 · `CashMovement` `4b21bd9b…` n=14 · `LoyaltyTransaction` `afca6979…` n=51 — **todas idênticas ao baseline**. Migração+swap+seed não tocaram fato financeiro. `OnlinePaymentOperation` n=0.

### §22/§34 Rollback boundary — ATUAL
Como **cases = 0**, o boundary permanece: `schema61 + 0 cases → 5466608 é rollback candidate` (validado §8). A partir da 1ª case row (backfill OU tráfego natural), o rollback cego para `5466608` deixa de ser equivalente → forward-fix (preservar schema61 + cases + runtime capaz; nunca apagar cases/enfraquecer FK). **A janela de rollback seguro está ABERTA enquanto 0 cases.**

## Validação de deploy (read-only)

### §23/§24/§25 Admin UI / RBAC / imutabilidade
`/financeiro/conciliacao` responde (307 sem sessão; tabela vazia funciona) — sem os 4 cases históricos (backfill não aplicado). RBAC por artefato/testes: `markCaseUnderReviewAction` requireRole ADMIN (OPERADOR view-only). Imutabilidade por FK RESTRICT (definição confirmada em prod, §7) — não testei DELETE real em produção.

### §26 Reporting
Deploy não alterou revenue/cash/statuses/SalePayment totals/loyalty (fingerprints §21 idênticos). UI de conciliação (quando populada) = pendências, não receita/refund.

### §27 RECEIPT-IDENTITY-01
`#37` = **0** cases automáticos (skip por ambiguidade). **RECEIPT-IDENTITY-01 = OPEN.**

### §28/§29 Canários live / PAY-13
recon LIVE = **0** (nenhum canário natural de conciliação). PAY-13a = **0**, PAY-13b1 = **0**.

### §30 Outbox
`SKIPPED:6 SENT:13`; sem novos `NEEDS_REVIEW`/`FAILED`. Migração/swap **não** geraram notificação.

### §31 Supply / security
Running Next **15.5.24** / sharp **0.35.4** / js-yaml **4.3.2**. **EtherHiding = 0** (artefato escaneado no RC doc 185 §40; imagem running byte-idêntica por Image ID).

### §32 Observação pós-swap (~8 min)
health OK, restarts **0**, 5xx **0**, Prisma **0**, recon total **0** (BACKFILL 0 / LIVE 0), canários 0/0.

## §35 Classificação final
Backfill **não** aplicado ⇒ **não** é possível declarar "HISTORICAL BACKFILL VALIDATED". Classificação honesta:

**PAY-12/DATA-030 CASE-ONLY = RUNTIME+SCHEMA PROD DEPLOYED (2d11f5c / schema61) · 0 HISTORICAL CASES · HISTORICAL BACKFILL BLOCKED — AWAITING ADJUDICATION · LIVE DETECTION CANARY PENDING.** Ainda **não** "fully PROD VALIDATED" para criação de case live PAY-10/12/13.

## Rollback boundary atual (resumo)
`schema61 + 0 cases` → rollback app `2d11f5c → 5466608` seguro (DB permanece schema61); recovery `predeploy-schema61-20260911-154510Z.sql.gz`. Após 1ª case (backfill/natural) → forward-fix, não rollback cego.

## Adjudicação pendente (para o próximo GO)
1. **Escopo do backfill**: aplicar só os 4 canônicos (#1/#21/#127) ou os **41** reais (toda a população DATA-030: 35 MANUAL + 4 OVERPAYMENT + 2 CANCELLED)? Os 35 MANUAL são recibos PIX manuais legítimos sem prova externa — reais, porém volumosos.
2. **Meio de execução**: o artefato não roda o script (`@/` sem `src/`). Opções: (a) checkout do commit `2d11f5c`/`9484aac` com `src/` completo apontando ao banco de prod (via túnel SSH), executando o script aprovado byte-idêntico; (b) re-empacotar o backfill sem alias `@/` (exigiria novo artefato — fora deste escopo).

**PARAR. Backfill não aplicado. Não implementar PaymentAdjustment/refund. Não iniciar PAY-13b2.**
