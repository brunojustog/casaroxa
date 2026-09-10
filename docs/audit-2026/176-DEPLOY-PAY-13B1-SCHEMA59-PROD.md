# 176 — Deploy em produção: PAY-13b1 schema59 (journal durável UPDATE_VALUE) — rollout duas fases

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Antes:** runtime `e4ed398`, schema **58** · **Depois:** runtime **`5466608`**, schema **59** · **Artefato:** `casa-roxa-gestao:release-20260910-schema59-pay13b1-5466608` (doc 175) · **Rollout: FLAG OFF → migração+swap → validar → FLAG ON.**

## 1. Identidade do artefato (§2) — HARD GATE, tudo MATCH

| Campo | Valor |
|---|---|
| tar | `/opt/casaroxa/releases/casa-roxa-gestao_release-schema59-pay13b1-5466608.tar` — SHA-256 `037df88793ddba239457c07afeadd618c69c42fe39c974d4c3425c4061fda5c8` — **417 411 584 bytes** (`TAR_MATCH=YES`) |
| Image ID | `sha256:45a6f7f8e93429d8d1a92f1f25a58147259c156e366e1f1f88393e4343e56ae3` (`IMAGE_ID_MATCH=YES`, idêntico rodando) |
| OCI revision / lock | `5466608` / `38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa` (`REVISION_MATCH=YES`, `LOCK_MATCH=YES`) |
| `/app/COMMIT` | `commit=5466608 lock_sha256=38d121c7… build_date=2026-09-10T18:31:26Z` |
| Node | v20.20.2 |

Nenhum rebuild. Tar transferido (scp) e `docker load` no host.

## 2. Canary precheck (§1/§20/§29) — HARD GATES

`OnlinePayment.createdAt >= 2026-09-09T17:35:52Z` = **0** (op_total 3) em **três** verificações: antes da migration (§1), antes do enable (§20) e pós-enable (§29). PAY-13a = DEPLOYED / CANARY PENDING — nenhum pagamento natural.

## 3. Baseline (§3) e §5

runtime `e4ed398` (Image `3c5ca278…`, restarts 0, running), schema **58**, `OnlinePaymentOperation` **ABSENT**. `asaasEnabled=true`. Candidatos stale: **pending 0, overdue 0, received_mismatch 0**. #80 OVERDUE/CANCELADA. Fingerprint OnlinePayment pré `559a7861ef745c93230d0424279708be`, op_count 3. Totais: sales 167, payments 160, op 3. disk 73G.

## 4. Prep flag=false (§4) e recovery

`app.env` recebeu **`PAYMENT_UPDATE_VALUE_ENABLED=false`** explícito (antes era ausente = já disabled; agora explícito). Backups: `recovery/app.env.predeploy-schema59`, `recovery/predeploy-schema59-20260910-190104Z.yml` (compose, image e4ed398), `recovery/predeploy-schema59-20260910-190122Z.sql.gz` (dump completo 313 559 B).

## 5. Migration lock preflight (§6) — online autorizada

read-only imediatamente antes: `long_running_txns_gt_30s` **0**, `blocking_locks_on_targets (OnlinePayment/User)` **0**, `active_ddl` **0** → **migração online autorizada** (sem contenção; sem blackout).

## 6. Migration 58 → 59 (§7/§8) — online, e4ed398 servindo

`docker run --rm <5466608> npx prisma migrate deploy` (e4ed398 continuou atendendo). **Só** `20260910171744_schema59_online_payment_operation` aplicada. `migrate_started=2026-09-10T19:01:46Z`, **duração ~2 s** (DDL ~135 ms; resto = startup do container efêmero). Pós: **schema 59, pending 0, op_rows 0**, 5 índices, 2 FKs, **partial unique** cobrindo exatamente `CLAIMED/PROVIDER_CALL_AUTHORIZED/FINALIZATION_PENDING/RECONCILE_REQUIRED`. **Blackout usado = NÃO.**

## 7. Fingerprint (§9) e no-backfill

`op_fp_post = 559a7861ef745c93230d0424279708be` = **pré** (OP_FP_MATCH=YES). op_count 3, totais inalterados (sales 167, payments 160, op 3). **journal rows 0 · zero PAY-13a backfill.**

## 8. Old runtime × schema59 (§10) — rollback A confirmado EM PRODUÇÃO

Com `e4ed398` ainda servindo sobre schema59: restarts 0, público `/` `/cardapio` 200, gestão/login 200, status de id inexistente 404. **Rollback A validado em prod: schema59 + 0 operações → old runtime estruturalmente compatível.**

## 9. Swap (§11/§12) — flag false, runtime-only

| | |
|---|---|
| SWAP_UTC | **2026-09-10T19:02:44Z** (16:02:44 BRT) |
| swap → ready | **5 s** ("No pending migrations", Ready in 344 ms) |
| restarts | 0 |
| running identity | `RUNNING_IMAGE_ID_MATCH=YES` (`45a6f7f8…`), `/app/COMMIT` `5466608`, schema **59** |
| flag resolvido | **false** |

## 10. Fase 1 — flag false (§13–§19)

Health: `/` `/cardapio` `/login` 200; `/vendas` `/pedidos` `/agenda` 307→login; status 404; público 200, gestão 200. **journal 0, nonterminal 0** (§14). flag=false (§15) → UPDATE_VALUE claim/PUT impossíveis por config. `asaasEnabled=true` → PAY-13a CREATE disponível (§16). Guard de exposição e recovery GET-only presentes por identidade do artefato + testes do RC (§17/§18 — não fabricado). Observações #1 (~1 min) e #2 (~3 min): restarts 0 · 5xx 0 · Prisma 0 · payment 0 · webhook 0 · deadlock 0 · journal 0 · mutações de negócio 0 (só `users_upd=1` do seed de boot) · outbox SENT 13/SKIPPED 6 · EtherHiding 0.

## 11. Fase 2 — enable flag=true (§21–§29)

`app.env` `PAYMENT_UPDATE_VALUE_ENABLED=true`, **force-recreate** (mesma imagem `5466608`, mesmo schema 59, sem rebuild/migration). `ENABLE_UTC=2026-09-10T19:07:02Z`, recreate→ready **5 s** ("No pending migrations", Ready 304 ms), restarts 0.

- **§22:** runtime `5466608`, `IMAGE_ID_MATCH=YES`, flag resolvido **true**, schema 59, asaasEnabled=true.
- **§23 no automatic operation:** journal **0**, nonterminal **0**, `updateAsaasPaymentValue`/PUT nos logs desde enable **0**, 5xx 0 — habilitar a feature **não** criou operação nem chamou PUT.
- **§24 candidatos:** stale_pending **0**, stale_overdue **0** (nada a fabricar).
- **§26 público:** status route devolve shape seguro (`{ok:false}`) — sem operation id/errorDetail/provider internal/QR.
- **§27 #80:** OVERDUE/CANCELADA → não elegível (flag true não a torna elegível).
- **§28:** PAY-12a linked_divergence **0**; PAY-13/PAY-13b1a preservados por identidade.
- **§29 canary postcheck:** 0 (op_total 3).

## 12. Fingerprints, outbox, segurança (§37–§40)

`op_fp` pós-enable = **`559a7861…`** = pré (imutável). journal 0. totais inalterados. outbox SENT 13/SKIPPED 6, `created_since_enable 0`. next **15.5.24** / sharp **0.35.4** / js-yaml **4.3.2**. EtherHiding público **0**. `dev-staging.mjs` na imagem = 1 mas **INERTE** (`.env.staging` ausente = 0) → **image hygiene debt non-blocking** (não executar).

## 13. Observação fase true (§41/§42)

**Observação flag=true (~5 min):** restarts 0 · 5xx 0 · Prisma 0 · payment 0 · webhook 0 · deadlock 0 · `updateAsaasPaymentValue`/PUT 0 · journal 0 · nonterminal 0 · canário 0 (op_total 3) · mutações desde enable 0 (sales/payments/op) · saúde pública/cardápio/gestão 200. **Nenhuma regressão; journal permanece vazio.**

## 14. Rollback boundaries (§34–§36)

- **Antes de qualquer operação** (journal 0 — estado atual): rollback de app para `e4ed398` **permitido** com schema59 preservado (rollback A confirmado §8). Não reverter DB.
- **Depois da 1ª operação:** `e4ed398` **NÃO** é fallback automático; `nonterminal > 0` = **UNSAFE BLIND FALLBACK** → `PAYMENT_UPDATE_VALUE_ENABLED=false` + preservar schema59/journal/runtime + reconciliar GET-only + forward-fix. Só terminais → rollback antigo só após gate explícito (nonterminal 0, reconciliado, exposure safe).
- **§36 reverse migration:** NÃO reverter schema59 em deploy normal; após a 1ª operação, **NUNCA dropar o journal**.

## 15. Rollback (não acionado)

Condição: mismatch de artefato, 5xx generalizado, regressão de pagamento/PAY-13a, operação automática inesperada, PUT inesperado, mutação de negócio inesperada. Procedimento (antes de qualquer operação): APP → `release-20260910-pay13b1a-e4ed398` (compose backup), schema permanece 59. Não acionado.

## 16. Canary PAY-13b1 (§30) — formalizado

A partir deste deploy: **PAY-13b1 CANARY = primeira `OnlinePaymentOperation` UPDATE_VALUE natural em produção** (nunca fabricada). Quando ocorrer, capturar (sem PII/secrets): operation.id, OnlinePayment.id, targetValue, providerValueBefore/StatusBefore, transições de estado, claimedAt/providerCallAuthorizedAt, PUT authorization count vs observed, providerValueVerified/StatusVerified/verifiedAt, QR refreshed, completedAt, estado final, OnlinePayment.value vs currentPayable. Caminho verde esperado: CLAIMED → GET-first → PROVIDER_CALL_AUTHORIZED → **1 PUT** → GET verify target → QR fresco → COMPLETED (propriedade: at-most-one PUT authorization/op; não "exactly-once distribuído").

## 17. Veredito

**PAY-13b1 = PROD DEPLOYED / FEATURE ENABLED — REAL PROVIDER UPDATE CANARY PENDING.** Produção: runtime **`5466608`**, schema **59**. Rollout em duas fases: migração online 58→59 (~2 s, sem blackout, e4ed398 servindo) → swap runtime-only (5 s, flag false) → validação → enable flag=true (force-recreate 5 s). Identidade MATCH (Image ID `45a6f7f8…` / tar `037df887…` 417 411 584 B / lock / revision); schema 59 com 1 migration aplicada; **fingerprint OnlinePayment pré = pós = pós-enable `559a7861…`** (zero backfill/mutação); rollback A confirmado em prod (e4ed398 sobre schema59 saudável); habilitar a feature **não** criou operação nem PUT (journal 0, no auto-op); PAY-13a criação disponível (asaasEnabled=true); PAY-13/13b1a/12a e #80 preservados; observações fase-false e fase-true limpas; EtherHiding 0; outbox/negócio 0. Provider ainda **não** exercitado (sem cobrança stale natural; sem sandbox) → **NÃO declarado "PAY-13b1 PROD VALIDATED".**

**PAY-13b1a** = FIXED / PROD DEPLOYED. **PAY-13a** = DEPLOYED / CANARY PENDING. **PAY-13b2** = OPEN / não implementado.

**Próximo GO recomendado:** aguardar (a) a primeira cobrança online natural → adjudicar o **canário PAY-13a**; e/ou (b) a primeira `OnlinePaymentOperation` UPDATE_VALUE natural → adjudicar o **canário PAY-13b1** (§16/§30/§31) — nenhum fabricado. Rollback disponível = imagem `release-20260910-pay13b1a-e4ed398` (com as fronteiras §34–§36). **PARAR. Não iniciar PAY-13b2. Não implementar refund.**
