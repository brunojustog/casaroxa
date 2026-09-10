# 175 — RC PAY-13b1 · schema59 — Journal durável UPDATE_VALUE — artefato congelado

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` (rc `rc/data-034-033`) · **Produção:** runtime `e4ed398`, schema **58** · **RC:** commit **`5466608`** (functional = HEAD) · **Schema:** 58 → **59** (migration aditiva na imagem) · **Sem deploy.**

> RC **com migration schema59** (não runtime-only): adiciona o journal `OnlinePaymentOperation` e o fluxo UPDATE_VALUE. **`PAYMENT_UPDATE_VALUE_ENABLED` default false** — o binário executa a feature mas o rollout inicia inerte.

## 1. Canary precheck (§1) — HARD GATE

`OnlinePayment.createdAt >= 2026-09-09T17:35:52Z` = **0** (op_total 3). PAY-13a = DEPLOYED / CANARY PENDING → prosseguir.

## 2. Lineage e SHA funcional (§2)

```
e4ed398 (prod, PAY-13b1a)  →  324e980 (schema59 impl, doc 173)  →  5466608 (hardening, doc 174) = HEAD
```
- `git merge-base --is-ancestor`: e4ed398 → 324e980 → 5466608 **OK**.
- **RC SHA = functional SHA = HEAD = `5466608`** — HEAD é o commit funcional (não há commit docs-only posterior); byte-identidade trivial (mesmo commit). `full = 5466608e4a1d72139dff8853dbca0b07aefcd588`.

## 3. Runtime manifest (§3) — delta e4ed398 → HEAD, categorizado

| Categoria | Qtd | Arquivos |
|---|---|---|
| runtime | 11 | payable.ts, payment-operation.ts, payment-operation.service.ts, payment.service.ts, payment-operations.ts (action), asaas.service.ts, page.tsx (venda), ChargeSyncPanel.tsx, status/route.ts, PaymentClient.tsx, **schema.prisma** |
| migration | 1 | `20260910171744_schema59_online_payment_operation` |
| tests | 2 | payment-operation.test.ts, pay-13b1-update-value.test.ts |
| harness (dev-only) | 2 | scripts/dev-staging.mjs, .claude/launch.json |
| docs | 4 | 171–174 |

**Harness no runtime (§3/§36):** `.claude/launch.json` **não** é copiado para a imagem (`.dockerignore`/Dockerfile). `scripts/dev-staging.mjs` **é** copiado (o Dockerfile copia `scripts/`, junto dos já-existentes backup.sh/restore.sh/set-admin-password.ts/check-admin.mjs) mas é **INERTE**: (a) não é importado por `src/`; (b) não é o ENTRYPOINT (`docker-entrypoint.sh`); (c) lê `.env.staging`, que é **dockerignored** (ausente na imagem) → lança antes de qualquer set de flag se invocado manualmente. **O binário (Next runtime) NÃO hardcoda o flag** — em `src/` o `PAYMENT_UPDATE_VALUE_ENABLED` aparece **só** como comparação `=== "true"` (payment-operation.ts:39), zero atribuição; atribuições existem apenas no teste (não empacotado) e no harness inerte. Consistente com o padrão de RCs anteriores (scripts/ops já embarcados).

## 4. schema59 migration (§4) — HARD GATE

Migration única: `20260910171744_schema59_online_payment_operation`. Escopo **aditivo**:
```
CREATE TYPE OnlinePaymentOperationType (UPDATE_VALUE)
CREATE TYPE OnlinePaymentOperationState (CLAIMED, PROVIDER_CALL_AUTHORIZED, FINALIZATION_PENDING, RECONCILE_REQUIRED, COMPLETED, FAILED_DEFINITE)
CREATE TABLE OnlinePaymentOperation (…)
CREATE INDEX (onlinePaymentId,state) · (state) · (createdAt)
FK onlinePaymentId → OnlinePayment ON DELETE RESTRICT · FK createdById → User ON DELETE SET NULL
CREATE UNIQUE INDEX one_active_per_payment (onlinePaymentId) WHERE state IN (4 não-terminais)  -- SQL cru
```
**OnlinePayment colunas inalteradas · Sale inalterada · backfill histórico 0.** Nenhuma segunda migration (migrations_dirs=**59**, last=schema59).

## 5. Partial unique — SQL verificado (§5)

Índice parcial presente no SQL (linha 53–55, `WHERE state IN (CLAIMED, PROVIDER_CALL_AUTHORIZED, FINALIZATION_PENDING, RECONCILE_REQUIRED)`). **Revalidado no PostgreSQL** (rolled back): #1 CLAIMED aceito → #2 (2ª não-terminal, FINALIZATION_PENDING) **rejeitado** (unique violation) → terminaliza #1 (COMPLETED) → #3 nova CLAIMED **aceita**.

## 6. Migração em cópia prod-like (§6) — 58 → 59

Cópia descartável do schema58 (estrutura clonada de staging menos os objetos schema59). Aplicação da `migration.sql`: **duração total ≈ 135 ms** (9 statements: 5–39 ms cada), **pending após = 0**, **operation rows após = 0**, tabela + índice parcial presentes. OnlinePayments históricas: **fingerprint inalterado** (a migration só CREATE de objetos novos — não toca a tabela; staging tinha 0 OnlinePayments, inalterabilidade estrutural). Throwaway removido.

## 7. No PAY-13a backfill (§7)

`OnlinePaymentOperation` histórico = **0** linhas; OnlinePayments existentes inalteradas. **Nenhum journal retroativo** de CREATE. PAY-13a segue dono exclusivo do ciclo de criação.

## 8. Feature flag default (§8) — HARD GATE

`isUpdateValueFeatureEnabled()` = `process.env.PAYMENT_UPDATE_VALUE_ENABLED === "true"`. Testado (unit): `undefined`, `""`, `"false"`, `"FALSE"`, `"1"`, `"TRUE"`, `" true "` → **todos disabled**; só `"true"` → enabled. **Estado inicial de rollout = false.**

## 9. PAY-13a create independence (§9)

`PAYMENT_UPDATE_VALUE_ENABLED` **não é referenciado** em `payment.service.ts` (o caminho de CREATE/initiate) — 0 ocorrências. Com `asaasEnabled=true ∧ flag=false`, o checkout PAY-13a normal permanece habilitado (suíte pay-13 roda com o flag ausente = false e passa).

## 10. Global switch (§10)

Gate composto `isUpdateValueMutationAllowed = asaasEnabled===true ∧ flag==="true"`. `asaasEnabled=false ∧ flag=true` → CREATE e UPDATE_VALUE **bloqueados** (o CREATE por `assertInitiationEnabled`, o UPDATE pelo composto). Recovery GET-only de operação existente segue permitido (§11).

## 11–20. Semântica revalidada (36 targeted, Asaas mockado)

- **Recovery com flag/global OFF (§11):** AUTHORIZED/RECONCILE_REQUIRED/FINALIZATION_PENDING → provider PUT **0**, GET reconciliation/QR-quando-seguro/finalize permitidos. Gate só em 3 call-sites (claim + pré-autorização + pré-PUT); **nenhum** em rota GET-only.
- **FINALIZATION_PENDING (§12):** re-GET fresco → reconciliação monotônica → value==target ∧ provedor pagável → QR fresco → finalize. **Nunca** QR-only sobre status armazenado.
- **Settled/terminal durante recovery (§13):** provedor RECEIVED/REFUNDED/CANCELLED/FAILED → RECONCILE_REQUIRED, **PUT 0, QR fetch 0, QR antigo não exposto**, fato preservado (nunca rebaixa).
- **Alvo divergiu (§14):** GET value ≠ target → RECONCILE_REQUIRED, PUT 0, QR 0.
- **At-most-one PUT (§15):** 1 PUT só na transição CLAIMED→AUTHORIZED; recovery nunca emite PUT (contadores de mock).
- **Flag flip window (§16):** re-check pós-AUTHORIZED, pré-PUT → PUT 0, estado permanece AUTHORIZED (nunca CLAIMED/FAILED_DEFINITE).
- **Open-operation exposure (§17):** qualquer operação não-terminal → QR/link indisponível, mesmo com `value == currentPayable`.
- **Return-to-old-value race (§18):** operação não-terminal bloqueia o QR independentemente de value==value.
- **Monotonicidade (§19):** PENDING/OVERDUE→RECEIVED permitido; RECEIVED+GET stale PENDING → RECEIVED preservado; REFUNDED+GET stale OPEN → REFUNDED preservado. Sem ordem total artificial.
- **Webhook × finalize/recovery (§20):** deadlocks 0, PUT em recovery 0, RECEIVED preservado, sem downgrade, conclusão em valor errado impossível (PAY-13 é a última barreira).

## 21. Lock order (§21)

Confirmado no código final: PAY-13b1 = **OnlinePayment → Sale → OnlinePaymentOperation** (operation sempre por último). Nenhuma inversão nova. **PAY-13a byte-identical** (create/recovery inalterados).

## 22–25. RBAC / UX / público / sanitização

- **RBAC (§22):** actions `requireRole("ADMIN")` no servidor; OPERADOR não executa mutação externa; recovery admin é GET-only.
- **UX (§23):** com flag false não há ação mutativa efetiva (o gate nega no servidor; a UI mostra estado). Com flag true: stale → "Atualizar cobrança"; CLAIMED/AUTHORIZED → "Atualizando cobrança…"; RECONCILE/FINALIZATION → "Verificar estado"; COMPLETED → sem aviso.
- **Público (§24):** `stale-by-value` OU operação aberta → QR nunca utilizável; a resposta pública devolve só `status/underReview/stale/updating/…` (booleans) — **nunca** operation id, errorDetail, resposta do provedor ou internals.
- **Sanitização (§25):** `errorDetail` é `provider.error.slice(0,200)` (mensagem já extraída = `errors[].description`/`message`/`"HTTP N"`), bounded 200 chars, **sem** Authorization header / access_token / secret cru.

## 26. FK RESTRICT / DATA-016 (§26)

`OnlinePaymentOperation.onlinePaymentId` = **RESTRICT** → OnlinePayment com operação **não** pode ser apagada em cascata silenciosamente (provado: `DELETE OnlinePayment` com operação → FK violation). Nenhum writer existente apaga OnlinePayment com operação. RESTRICT **não** enfraquecido.

## 27–30. Rollback (§27–§30)

- **A — schema59 + 0 operações:** old runtime `e4ed398` estruturalmente compatível: entrypoint roda `prisma migrate deploy` = forward-only (tolera a migration 59 extra no DB, sem erro/reset); o client schema58 **ignora** a tabela nova (aditiva); PAY-13a create path usa OnlinePayment (inalterada). App boota, rotas normais funcionam. (Reverse-DDL limpo já provado no doc 173.)
- **B — só operações terminais (COMPLETED/FAILED_DEFINITE):** compatível **com cuidado** — não declarar rollback antigo seguro só porque nonterminal=0; exigir provedor/local reconciliado. A tabela **permanece** no DB (auditoria). Não testado apagando journal real.
- **C — qualquer não-terminal:** `e4ed398` = **UNSAFE BLIND FALLBACK** (não conhece o journal → exporia por value só). Recovery: `PAYMENT_UPDATE_VALUE_ENABLED=false` + preservar schema59 + runtime capaz + GET-only reconciliation + forward-fix.
- **Reverse migration boundary (§30):** reverse-DDL só admissível com `OnlinePaymentOperation count = 0`; **após qualquer operação (mesmo terminal) NÃO dropar o journal** (auditoria financeira preservada).

## 31. Migration lock analysis (§31) — blackout?

DDL medido: CREATE TYPE/TABLE/INDEX no objeto **novo/vazio** = locks de catálogo/tabela nova, instantâneos. `ALTER TABLE OnlinePaymentOperation ADD CONSTRAINT FK → OnlinePayment` adquire **`ShareRowExclusiveLock` na OnlinePayment** (e idem User) — medido **~60 ms** (tabela filha vazia → sem scan de validação). Esse lock **bloqueia writes** (INSERT/UPDATE/DELETE) em OnlinePayment/User pela duração, mas **não bloqueia SELECT nem SELECT FOR UPDATE**. Duração total da migration ≈ **135 ms**.

**online migration safe candidate = SIM, com ressalva:** aditiva, sem alterar colunas existentes; o único lock sobre tabela existente é o FK-add (ShareRowExclusiveLock ~tens de ms em OnlinePayment/User). Um webhook/initiate escrevendo OnlinePayment na janela espera ~dezenas de ms. **Blackout total NÃO é estritamente necessário**; recomenda-se janela curta/off-peak. **Decisão final no GO de deploy.**

## 32. Produção read-only (§32)

runtime `e4ed398`, schema **58**, restarts **0**. canário **0** (op_total 3). eligible_stale_pending **0**, eligible_stale_overdue **0**, received_mismatch **0**. #80 = OVERDUE/CANCELADA (excluída). **Zero mutations.**

## 33–34. Gates (§33/§34)

| Gate | Resultado |
|---|---|
| targeted PAY-13b1 | **36 / 36** |
| full integration | **485 / 485** (57 arquivos) |
| unit | **170 / 170** (15) |
| components | **46 / 46** |
| security | **189 / 189** |
| expected fails / waiver | 0 / 0 |
| tsc / lint | **0 / 0** |
| npm audit (all / omit dev) | **0 / 0** |
| next / sharp / js-yaml | 15.5.24 / 0.35.4 / 4.3.2 |

## 35–38. Artefato (§35–§38)

Build único, clean-room (worktree descartável `/f/tmp/rcx-rc175-build` detached em `5466608`, árvore limpa, `docker build --no-cache`, Node 20 `npm ci` + `npm run build` dentro da imagem), 2026-09-10T18:31:26Z (concluído 18:49:06Z); BUILD_EXIT 0, SAVE_EXIT 0; nenhum rebuild posterior. Log: `rcx-kds-artifacts/build-release-20260910-schema59-pay13b1-5466608.log`.

| Campo | Valor |
|---|---|
| Tag | `casa-roxa-gestao:release-20260910-schema59-pay13b1-5466608` |
| RC SHA / functional SHA | `5466608` / `5466608` (idênticos — HEAD é o commit funcional) |
| Image ID | `sha256:45a6f7f8e93429d8d1a92f1f25a58147259c156e366e1f1f88393e4343e56ae3` (idêntico após `docker save`) |
| OCI revision / created | `5466608` / `2026-09-10T18:31:26Z` |
| `/app/COMMIT` | `commit=5466608 lock_sha256=38d121c7… build_date=2026-09-10T18:31:26Z` |
| Node / next / sharp / react / js-yaml | v20.20.2 / 15.5.24 / 0.35.4 / 19.0.0 / 4.3.2 (4.3.1: 0) · sharp native OK, vips 8.18.6 |
| lock SHA-256 (fonte = label = COMMIT) | `38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa` |
| Tar | `F:/tmp/rcx-kds-artifacts/casa-roxa-gestao-release-20260910-schema59-pay13b1-5466608.tar` — SHA-256 `037df88793ddba239457c07afeadd618c69c42fe39c974d4c3425c4061fda5c8` — **417 411 584 bytes** — integridade OK, `.env` no tar 0 |
| Migrations na imagem | **59** (last = schema59; `schema59_migration_in_image=1`, `partial_unique_in_migration=1`) |
| Marcadores schema59 | `UPDATE_VALUE` 1 · `PROVIDER_CALL_AUTHORIZED` 4 · `FINALIZATION_PENDING` 4 · `PAYMENT_UPDATE_DISABLED` 1 · `CHARGE_UPDATING` 2. PAY-13a intacto (`INITIATION_DISABLED` 2, `DEFINITE_NO_CREATE` 3, `CHARGE_CREATING` 2); PAY-13b1a `STALE_CHARGE` 2; PAY-12a `pay12-reconcile-badge` 1 |
| Harness na imagem | `dev-staging.mjs` presente (1) mas **INERTE**; **`.env.staging` ausente (0)** → não pode nem ler o flag; `flag literal true no bundle runtime` = **0** (lido de `process.env`, não hardcoded) |
| build count | 1 |

**§38 EtherHiding:** **0 indicadores** non-FAXINEIRO em todos os 10 padrões; `crypto_libs` 0.

## 39. Veredito

**PAY-13b1 READY FOR DEPLOY REVIEW** — RC `5466608` (functional = HEAD) com **migration schema59** (aditiva: journal `OnlinePaymentOperation` + 2 enums + índice parcial SQL cru; OnlinePayment/Sale inalteradas; backfill 0) e o runtime UPDATE_VALUE (claim/GET-first/authorize/1-PUT/verify/QR/finalize; recovery fresco por estado; FINALIZATION_PENDING re-consulta o provedor; monotonicidade; exposição bloqueada por operação aberta). **`PAYMENT_UPDATE_VALUE_ENABLED` default false** — o binário não hardcoda `true` (só compara `process.env`); harness `dev-staging.mjs` inerte (`.env.staging` ausente na imagem). Gate composto isola CREATE (PAY-13a) do UPDATE; kill switch (flag/global) bloqueia só mutação nova, nunca recovery GET-only. Gates verdes (36 targeted, 485 integration, 170 unit, 46 comp, 189 sec, tsc/lint/audit 0), artefato único congelado (Image ID/tar/lock/revision), EtherHiding 0. PAY-13a byte-identical; PAY-13/13b1a/12a preservados; #80 excluída. Produção read-only (canário 0, 0 eligible stale, sem tabela journal em prod). Migration ≈ 135 ms, online-safe com FK-add ~tens de ms em OnlinePayment/User (blackout curto/off-peak, não obrigatório). Rollback: A seguro (0 ops), C = `e4ed398` unsafe blind fallback (flag off + reconciliar). **Sem deploy.**

**Provider sandbox validation:** NÃO (chave placeholder; Asaas 100% mockado) → classificadores HTTP conservadores.

**Próximo GO recomendado:** "PAY-13b1 PROD DEPLOY (schema59)" — carregar o artefato (identidade TAR/IMAGE_ID/LOCK/REVISION), blackout curto conforme análise §31 (FK-add ~tens de ms em OnlinePayment/User) ou janela off-peak, `prisma migrate deploy` (58→59), swap com `PAYMENT_UPDATE_VALUE_ENABLED` **ausente/false**, validar (migrations, criação PAY-13a normal, journal vazio, guards/recovery), e só depois **flip** do flag para `true` num segundo passo. Rollback = imagem `release-20260910-pay13b1a-e4ed398` (schema permanece 59 se já aplicado — ver rollback boundary §30). Antes, se surgir cobrança natural, adjudicar o canário PAY-13a. **PARAR. Não deployar produção.**
