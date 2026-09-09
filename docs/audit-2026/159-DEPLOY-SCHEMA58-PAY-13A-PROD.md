# 159 — Deploy em produção: schema58 + PAY-13a (cutover controlado + canário = primeiro pagamento natural)

**Data:** 2026-09-09 · **Branch:** `fix/data-034-033` · **Antes:** runtime `1b0081f`, schema 57 · **Depois:** runtime **`a69814d`**, schema **58** · **Artefato:** `casa-roxa-gestao:release-20260909-schema58-pay13a-a69814d` (doc 158) · **Sandbox:** NOT VALIDATED / ACCEPTED RESIDUAL RISK · **Produção sintética:** FORBIDDEN (nenhuma cobrança fabricada; 0 chamadas diretas ao Asaas nesta sessão).

## 1. Identidade do artefato (hard stop) — MATCH local = host

| Campo | Valor |
|---|---|
| tar | `/opt/casaroxa/releases/casa-roxa-gestao_release-schema58-pay13a-a69814d.tar` — SHA-256 `3b0aafb7797aa5cb3476517438cd07e779b3f005b01ff5fb05d08e2e108c47b9` — 417 239 040 bytes (`TAR_MATCH=YES`) |
| Image ID | `sha256:8a14e8e600510a1ae925424c52955b651e1d84acbd4fb40d8edcc6af797207ac` (`IMAGE_ID_MATCH=YES`, idêntico no gate container e no container final) |
| OCI revision / created | `a69814d` / `2026-09-09T16:44:08Z` |
| `/app/COMMIT` | `commit=a69814d lock_sha256=38d121c7… build_date=2026-09-09T16:44:08Z` |
| Node / next / sharp / react / js-yaml | v20.20.2 / 15.5.24 / 0.35.4 / 19.0.0 / 4.3.2 (js-yaml 4.3.1: 0 cópias) |
| lock SHA | `38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa` (label = COMMIT) |
| migrations na imagem | 58; última `20260909150000_schema58_pay13a_initiation_claim` (SQL sha `efc7e616…`) |
| marcadores | PAY-13a: CHARGE_CREATING 2, INITIATION_DISABLED 2, DEFINITE_NO_CREATE 3, RECONCILE_REQUIRED 2, lookup externalReference 4, ABSENT_CONFIRM 0 · PAY-13: STALE_CHARGE 2, PROVIDER_AMOUNT_MISMATCH 1, PAY-10 2 · EtherHiding 0 · libs cripto 0 |

Nenhum rebuild; nenhuma alteração de código.

## 2. Preflight (17:28Z, imediatamente antes)

runtime `1b0081f` (Image `b9dca901…`, restarts 0, up desde 14:07Z) · schema 57, pending 0 · health interno 200/307 em todas as rotas · público 200 · watchdog cron 1, FAXINEIRO 1, EtherHiding público 0 · outbox SENT 12 / SKIPPED 6 / stuck 0 / needs_review 0 / failed 0 · erros 24 h: 2× "Server Reference ID did not match" (scanner, conhecido).

**OnlinePayment (read-only):** total 3 · PENDING 0 · RECEIVED 2 · OVERDUE 1 · `asaasPaymentId` NULL 0 · todas `saleId` · stale 0 · provider_mismatch 0 · received_open 0. `#37` RECEIVED PIX 98,50 MATCH (venda CONCLUIDA) · `#80` OVERDUE cartão 56,90 MATCH (venda CANCELADA) · `#104` RECEIVED PIX 9,90 MATCH (CONCLUIDA). **Nenhuma situação financeira nova.** Settings: `asaasEnabled=true`, TTL 1 h.

## 3. Recovery (`/opt/casaroxa/recovery/`, ts `20260909-172858Z`)

| Artefato | SHA-256 |
|---|---|
| `predeploy-schema58-20260909-172858Z.sql.gz` (312 098 B, 71 tabelas) | `681113b3e74110ab5e047adfbda797965c02b059b05add6900fc245422c3b643` |
| `docker-compose.predeploy-schema58-…yml` (image pay13secdep-1b0081f) | `d51b459d82b36891cbbfe05ec24c5a34db7d0b375dd3d13a7a0eb3f7cb33fff0` |
| `app.env.predeploy-schema58-…` (0600) | `ed58e4d30200b04c348ef0743d8a925373bc022c68f2f943b9ef8f07cea5c478` |
| `op-predeploy-schema58-…csv` (3 linhas, 0600) | `5e7f5c953753b9046ba6219a7b5e107e02c64e29597db7a54e3e1805903811ec` |
| `migr-predeploy-schema58-…csv` (57 linhas) | `c3a7119730c6e83129960ea74d8cbd3184148d3b55afc58cbdc473c03954d363` |
| `schema58-rollback.sql` (inverso com guarda) | `f316a6cba64d824a14f0d67945c2d423a39757aac61f924fe4b87d51bb481d4e` |

Fingerprints pré: Settings snapshot `cd37b298…`, invariante (sem `asaasEnabled`/`updatedAt`) `7766c1dd…`; `_prisma_migrations` `ce277168…`; **OnlinePayment financeiro** (id, saleId, orderRequestId, raffleId, asaasPaymentId, status, value, paidAt, lastEventRaw, createdAt, customer, billingType, invoiceUrl, pixPayload, dueDate) **`cc1cbcc144c157b1a2aaf425eab69e77`**. Imagem/tar de rollback `release-20260909-pay13secdep-1b0081f` presentes.

## 4. Correção do cutover / blackout de iniciação

O runtime `1b0081f` não tem enforcement server-side de `asaasEnabled` (o flag só oculta o checkout). Não existe bloqueio externo específico já comprovado → **`docker compose stop app`** durante migration + swap (a única forma garantida de zero iniciações pelo runtime antigo).

| | |
|---|---|
| blackout start | **2026-09-09T17:29:54Z** (14:29:54 BRT) — app `exited`, público `000` |
| blackout end | **2026-09-09T17:30:21Z** (14:30:21 BRT) — novo runtime `Ready` no compose |
| duração | **27 s** (inclui gate container interno de validação) |

Vigias: `watchdog-injection.sh` só reinicia sob detecção (não reiniciou); `health-check.sh` (cron 15 min) não coincidiu com a janela.

## 5. `Settings.asaasEnabled` true → false (durante o blackout)

`UPDATE "Settings" SET "asaasEnabled"=false WHERE id=1 AND "asaasEnabled"=true` → 1 linha. Before `true`, after `false`; `updatedAt` inalterado (SQL direto); invariante dos demais campos `7766c1dd…` = pré. **Nenhuma outra mutação de Settings.**

## 6. Migration58 (17:30Z, `prisma migrate deploy` em container efêmero da imagem aprovada, rede interna)

`MIGRATE_EXIT=0` · aplicada exatamente **1**: `20260909150000_schema58_pay13a_initiation_claim` · 57 → **58** · pending/failed 0. Boot posterior do gate e do compose: "No pending migrations to apply" (`applied_after_swap=0`).

## 7. Backfill (hard gate) — 3/3

| OP | state | provider id | status | value | claimedAt=createdAt | providerBoundAt=createdAt | externalReference=saleId | Sale |
|---|---|---|---|---|---|---|---|---|
| #37 | ACTIVE | preservado | RECEIVED | 98,50 | ✓ | ✓ | ✓ | CONCLUIDA |
| #80 | ACTIVE | preservado | OVERDUE | 56,90 | ✓ | ✓ | ✓ | CANCELADA |
| #104 | ACTIVE | preservado | RECEIVED | 9,90 | ✓ | ✓ | ✓ | CONCLUIDA |

`initiationError` NULL ×3 · CLAIMED/FAILED_BEFORE_CREATE/RECONCILE_REQUIRED 0 · `asaasPaymentId` NULL 0 · **fingerprint financeiro pós = `cc1cbcc144c157b1a2aaf425eab69e77` = pré** (também idêntico após o swap) · fingerprint legado (com `updatedAt`) `71de8ef4…` inalterado.

## 8. Constraints (DB)

Índices únicos: `OnlinePayment_saleId_key`, `OnlinePayment_orderRequestId_key`, `OnlinePayment_asaasPaymentId_key` (+ pkey) · `asaasPaymentId` nullable=YES · `initiationState` NOT NULL default `'ACTIVE'` · `claimedAt` NOT NULL default `CURRENT_TIMESTAMP` · CHECK `OnlinePayment_active_has_provider_id` = `("initiationState" <> 'ACTIVE') OR ("asaasPaymentId" IS NOT NULL)` · enum `CLAIMED, ACTIVE, FAILED_BEFORE_CREATE, RECONCILE_REQUIRED` · índice `(initiationState, claimedAt)` presente.

## 9. Novo runtime, health antes do fim do blackout, kill switch

**Gate container** (`casaroxa-s58-gate`, só rede interna, sem traefik, mesma `app.env`): Ready em 5 s, Image ID MATCH, `/app/COMMIT` a69814d, migrations "No pending", seed boot-critical/conteúdo OK, FAXINEIRO ativo. Health interno: `/` 200, `/cardapio` 200, `/login` 200, `/hoje` `/pedidos` `/agenda` `/cozinha` `/vendas` `/api/admin/kds` 307→login, `/emporio` 200, `/robots.txt` 200, status público de id inexistente **404**, webhook sem token **401**. 5xx 0 · Prisma errors 0 · migration errors 0 · generic 0.

**Kill switch (§12, por identidade + estado, sem fabricar cobrança):** bundle com `INITIATION_DISABLED` (2 chunks) e rotas webhook/status presentes; DB `asaasEnabled=false`; contrato testado no RC (doc 158 §7): venda/rifa/sinal negados server-side; webhook, status, recovery e leitura de ACTIVE seguem. (O grep da mensagem em texto plano deu 0 por escape de acentos no bundle; o código `INITIATION_DISABLED` está presente.)

Gate container removido; compose editado `pay13secdep-1b0081f → schema58-pay13a-a69814d`; `docker compose up -d --no-build app` → Ready em 5 s; identidade final MATCH (Image ID, COMMIT, Node); público `/` 200 (0,13 s), `/cardapio` 200, `gestao/login` 200, `gestao/vendas` 307, webhook sem token 401; EtherHiding público 0; FAXINEIRO 1; watchdog cron 1.

## 10. Segurança no container rodando

next 15.5.24 · sharp 0.35.4 · js-yaml 4.3.2 (4.3.1 ausente) · EtherHiding non-FAXINEIRO 0 · público 0.

## 11. Zero-unintended-mutation (desde blackout start)

Mutações autorizadas: migration58 (+backfill das 3 linhas, sem alterar campos financeiros), `Settings.asaasEnabled` false (e depois true, §13). Observado: sales/payments/items/ors/stock/loyalty/products/combos/op novos ou atualizados **0**; outbox criados 0 (SENT 12 / SKIPPED 6 / stuck 0 / needs_review 0 / failed 0); `users_upd=1` = upsert do admin pelo seed boot-critical (efeito conhecido de todo boot, idêntico ao deploy anterior às 14:07Z; não é dado de negócio). Baselines DATA-033/034: sales 167, overpaid 4, exact 129, under 34; DATA-031 0; classe A (DATA-032-R) 9 com fingerprint `4335aa87…` = pré; progress fingerprint `19206281…` = pré; FP #6/#16/#127/#186 = pré; KDS 24 h 0 (loja fechada).

## 12. Observação com iniciação desligada (§14)

Duas observações read-only com `asaasEnabled=false` (17:30:52Z e 17:35:39Z, ~5 min após o swap): runtime `a69814d`, restarts 0 · 5xx 0 · Prisma 0 · deadlock/lock 0 · Server Actions 0 · webhooks 0 · outbox 0 criados (SENT 12 / SKIPPED 6 / stuck 0 / needs_review 0 / failed 0) · KDS 0 · hydration 0 · watchdog cron 1 (log 0 hoje) · FAXINEIRO ativo · EtherHiding público 0 · público `/` 200 (0,13 s), `/cardapio` 200, gestão 200/307 · mutações 0 · **new CLAIMED = 0 · new RECONCILE_REQUIRED = 0** · OnlinePayment 3 ACTIVE, `asaasPaymentId` NULL 0.

## 13. Habilitação (§16)

Gates antes de habilitar: runtime a69814d = YES, schema 58 = YES, claims/reconcile/NULL 0. `UPDATE "Settings" SET "asaasEnabled"=true WHERE id=1 AND "asaasEnabled"=false` → 1 linha; before `false`, after `true`; demais campos inalterados (`7766c1dd…`). **`CANARY_ENABLE_AT = 2026-09-09T17:35:52Z` (14:35:52 BRT).** Alteração de configuração deliberada e autorizada pelo GO §16.

## 14. Canário — primeiro pagamento natural (§17–§20, §30)

Nenhuma cobrança artificial criada; nenhuma chamada direta ao Asaas. Janela observada: **17:35:52Z → 17:57:45Z (≈22 min)**, polling read-only a cada 30 s (`OnlinePayment.createdAt >= CANARY_ENABLE_AT`) + logs do app (`POST /api/public/payments/initiate`).

| Métrica | Valor |
|---|---|
| OnlinePayment novas desde enable | **0** |
| `POST /api/public/payments/initiate` (200/409/5xx) | 0 / 0 / 0 |
| CLAIMED / RECONCILE_REQUIRED / FAILED_BEFORE_CREATE | 0 / 0 / 0 |
| linhas `[PAY-13a]` / erros de provedor | 0 / 0 |

**natural canary occurred = NO → canary status = PENDING.** Não é falha: quarta-feira à tarde, loja sem tráfego de checkout (KDS 24 h = 0). O canário será adjudicado na primeira `OnlinePayment` natural, com a captura do §9 do doc 158 (esperado CLAIMED → 1 POST → ACTIVE; `externalReference = id`; `asaasPaymentId` e `providerBoundAt` não nulos; `initiationError` nulo; QR persistido se PIX). Consulta pronta em `s58-observe.sh <SINCE> <CANARY_ENABLE_AT>`. Falha do canário (§20): `asaasEnabled=false` imediato, sem 2º POST, sem retry cego, sem rollback para 57, preservar evidência, reconciliar → forward-fix → STOP para adjudicação.


**Tentativa de adjudicação do canário — 2026-09-09T18:22Z (15:22 BRT), a pedido (read-only, `s58-observe.sh` + `s58-canary-check.sh`):** `OnlinePayment` total **3** (as 3 históricas backfilled, `max(createdAt)` 2026-08-25), criadas/atualizadas desde `CANARY_ENABLE_AT` **0**; `Sale`/`OrderRequest`/`RaffleEntry`/`Customer`/`SalePayment` criados desde o enable **0**; app log desde o enable = 2 linhas (1 scanner "Server Reference ID"), nenhuma request a `/api/public/payments/*`, `pay-card`, `webhook` ou `/api/public/order` hoje; outbox inalterado (último item 06/09). Runtime `a69814d`, restarts 0, 5xx 0, Prisma 0, CLAIMED/RECONCILE_REQUIRED 0, `asaasEnabled=true`. **Conclusão: nenhum pagamento natural ocorreu — o canário NÃO pode ser adjudicado; PAY-13a permanece DEPLOYED / CANARY PENDING. Nenhum gate falhou (não houve tentativa), portanto `asaasEnabled` permanece `true`; nenhuma cobrança fabricada.**

## 15. Observações #1 / #2 após habilitar (§28–§29)

**#1 (17:36:13Z, imediato):** 5xx 0 · Prisma 0 · locks 0 · Server Actions 0 · provider errors 0 · webhooks 0 · outbox 0 criados · KDS 0 · hydration 0 · health público 200 · mutações 0 · op novas 0. **#2 (17:42:04Z, +6 min):** idem; 1 linha `Server Reference ID did not match … "y"` = scanner externo conhecido (mesmo padrão dos 24 h pré-deploy; não é Server Action real). **#3 (17:57:45Z, fim da janela):** idem, restarts 0, mem livre ≈3 GB, disco 84 GB; DATA-031 0, classe A 9, overpaid 4 — inalterados.

## 16. Fronteiras e status

- **PAY-10** = PROD VALIDATED (preservado; webhook 401 sem token; `[PAY-10]` no bundle). **PAY-13** = PROD VALIDATED (preservado; os 3 históricos MATCH, stale 0).
- **PAY-13a** = **DEPLOYED / CANARY PENDING** (FIXED em RC; em produção com schema 58 e kill switch server-side; validação natural pendente — não declarado PROD VALIDATED).
- **PAY-13b** = OPEN / DESIGNED / NOT IMPLEMENTED (nenhum PUT/DELETE/reissue; `#80` OVERDUE/venda cancelada intacta).
- **Rollback boundary (§21):** enquanto não existir linha com `asaasPaymentId IS NULL`, rollback = `asaasEnabled=false` + `recovery/schema58-rollback.sql` (guarda) + imagem `release-20260909-pay13secdep-1b0081f` (compose backup). Após a primeira CLAIMED/RECONCILE_REQUIRED sem provider id: `1b0081f` **não** é fallback seguro → kill switch + preservar schema58 + reconciliar + forward-fix.
- **Contrato do provedor:** contrato normal de create (round-trip de `externalReference`, persistência do provider id, QR) **ainda não observado em produção** (0 cobranças naturais na janela). **Sandbox recovery contract not validated; fail-closed remains protection.**
- Scripts: `/opt/casaroxa/s58-pre.sh`, `s58-cutover.sh`, `s58-observe.sh`, `s58-enable.sh`; logs em `scratchpad/s58-*.log`.

## 17. Veredito

**DEPLOY SUCCESS — production runtime = `a69814d`, production schema = 58. PAY-13a = DEPLOYED / CANARY PENDING.** Blackout 27 s; migration58 aplicada uma vez pela imagem aprovada; backfill 3/3 com fingerprint financeiro idêntico; constraints exatas; kill switch server-side ativo e agora `asaasEnabled=true` desde 17:35:52Z; zero mutação não autorizada; segurança e EtherHiding limpos; PAY-10/PAY-13 preservados; PAY-13b intocado. Rollback boundary: ainda **pré-claim** (0 linhas com `asaasPaymentId NULL`) — rollback pelo runbook segue possível, mas a preferência permanece kill switch + forward-fix. Sandbox recovery contract not validated; fail-closed remains protection. **PARAR.** Retomar o canário quando ocorrer a primeira cobrança natural.
