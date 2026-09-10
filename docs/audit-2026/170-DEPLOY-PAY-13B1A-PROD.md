# 170 — Deploy em produção: PAY-13b1a (bloquear exposição de cobrança OVERDUE obsoleta)

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Antes:** runtime `adafcc5`, schema 58 · **Depois:** runtime **`e4ed398`**, schema **58** (inalterado) · **Artefato:** `casa-roxa-gestao:release-20260910-pay13b1a-e4ed398` (doc 169) · **Runtime-only, sem migration, sem blackout.**

## 1. Identidade do artefato (hard gate) — MATCH local = host

| Campo | Valor |
|---|---|
| tar | `/opt/casaroxa/releases/casa-roxa-gestao_release-pay13b1a-e4ed398.tar` — SHA-256 `56d6a366ec51ecda63de1c5b727bb37feb38edc5ab56833e882d009d8d6d5dc2` — 417 306 112 bytes (`TAR_MATCH=YES`) |
| Image ID | `sha256:3c5ca278ceacb7f4526ac441a3e4de068cb7d5aafe47d01c210d52c1e1f50eb0` (`IMAGE_ID_MATCH=YES`, idêntico rodando) |
| OCI revision / created | `e4ed398` / `2026-09-10T15:26:29Z` (`REVISION_MATCH=YES`) |
| `/app/COMMIT` | `commit=e4ed398 lock_sha256=38d121c7… build_date=2026-09-10T15:26:29Z` |
| Node / next / sharp / js-yaml | v20.20.2 / 15.5.24 / 0.35.4 / 4.3.2 (4.3.1: 0) |
| lock SHA (label = COMMIT) | `38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa` (`LOCK_LABEL_MATCH=YES`) |
| marcadores in-image | `STALE_CHARGE` 2 · PAY-13a `INITIATION_DISABLED`/`RECONCILE_REQUIRED` 2/2 · PAY-12a `pay12-reconcile-badge` 1 · EtherHiding non-FAXINEIRO 0 |

Nenhum rebuild; nenhuma alteração de código.

## 2. Canário precheck (§1) e prova de schema (§5)

`OnlinePayment.createdAt >= CANARY_ENABLE_AT (2026-09-09T17:35:52Z)` = **0** (total 3) → PAY-13a DEPLOYED / CANARY PENDING, prosseguir. `prisma migrate status` com a imagem nova contra o DB de prod = **"Database schema is up to date!"** → 0 migration a aplicar.

## 3. Preflight (15:53Z)

runtime `adafcc5` (Image `b59b3346…`, restarts 0), schema **58**, pending 0, `asaasEnabled=true`, health 200/307. **stale candidates (Sale não-CANCELADA): active_pending_stale 0, active_overdue_stale 0, matched 0/0.** #80 OVERDUE/CANCELADA. PAY-13a: op 3 ACTIVE, claimed/reconcile/null 0. PAY-12a: linked_active_divergence 0, cancelled-with-receipt 2. outbox SENT 13 / SKIPPED 6. Fingerprint OnlinePayment `de29118245a8f1739e151e5019047c55`. Totais: sales 167, payments 160, op 3.

## 4. Recovery (§4)

`recovery/docker-compose.predeploy-pay13b1a-20260910-155400Z.yml` (image `adafcc5`, sha `995b57b1…`); imagem de rollback `release-20260910-pay12a-adafcc5` presente. **Sem migration → DB rollback não esperado (schema permanece 58).**

## 5. Swap (§6) — runtime-only, sem blackout

Schema inalterado, fluxo de criação/claim do provedor inalterado → swap simples por compose.

| | |
|---|---|
| SWAP_UTC | **2026-09-10T15:55:35Z** (12:55:35 BRT) |
| swap → ready | **5 s** (boot "No pending migrations", Ready in 303 ms) |
| restarts | 0 |

## 6. Identidade rodando (§7) e health (§8)

`RUNNING_IMAGE_ID_MATCH=YES` (`3c5ca278…`), commit `e4ed398`, Node v20.20.2, **schema 58, applied_after_swap 0, pending 0**. Health: `/` `/cardapio` `/login` `/emporio` 200, admin 307→login, status de id inexistente **404**, webhook sem token **401**. Público `/` 200 (0,13 s), gestão 200/307. EtherHiding público 0; FAXINEIRO 1. Segurança no container: next 15.5.24 · sharp 0.35.4 · js-yaml 4.3.2.

## 7. Contrato stale por identidade do artefato (§9–§11)

`isStalePayableCharge` (`ACTIVE ∧ providerStatus ∈ {PENDING, OVERDUE} ∧ value ≠ currentPayable`, Decimal exato) presente no bundle (`STALE_CHARGE` ×2), fonte única do `initiate` (bloqueio, 0 QR/link) e da rota de status (`stale`). **public initiate contract:** PENDING/OVERDUE stale → `STALE_CHARGE` 409, sem QR/payment link. **public status contract:** `stale=true` para stale; a rota **não** passou a devolver QR/pixPayload (verificado: id inexistente → 404, sem vazamento). **PaymentClient contract:** `STALE_CHARGE`/`stale` → tela "Cobrança desatualizada", QR removido. Nenhuma cobrança sintética fabricada em produção — contrato validado por identidade do artefato + testes do RC (doc 169).

## 8. Imutabilidade e fronteiras (§12–§17, §20)

- **Fingerprint OnlinePayment pré = pós:** `de29118245a8f1739e151e5019047c55` (OP_FP_MATCH=YES). **PAY-13a (§15):** op 3 ACTIVE, CLAIMED 0, RECONCILE_REQUIRED 0, `asaasPaymentId` NULL 0, `asaasEnabled=true`, since_enable 0 — criação/claim/recovery/kill switch byte-idênticos (delta 0). **RECEIVED/CONFIRMED (§13):** contrato `UNDER_REVIEW`/PAY-13 preservado. **#80 (§14):** OVERDUE + Sale CANCELADA → excluída dos candidatos; não alterada. **PAY-12a (§17):** linked_active_divergence 0, cancelled-with-receipt 2 → FIXED / PROD VALIDATED preservado. **matched (§12):** sem casos produtivos → **NOT EXERCISED IN PROD** (não fabricado).

## 9. Projeção PAY-13b1a (§18) — behavioral path

stale candidates pós-swap: active_pending_stale **0**, active_overdue_stale **0**, matched 0/0. **stale eligible = 0 → behavioral prod path = NOT EXERCISED** (não é falha de deploy; o fix é preventivo).

## 10. Admin UX debt (§19)

Nenhum botão "Atualizar cobrança" nem estado falso de sync criado. **stale admin banner = DEFERRED / PAY-13b1 UX.**

## 11. Outbox / mutação (§20–§21) e logs (§22)

outbox SENT 13 / SKIPPED 6, **created_since_swap 0**, stuck/failed/needs_review 0. Mutação desde o preflight (15:53Z): sales/payments/items/ors/op/stock/loyalty/settings **0**; **`users_upd = 1`** = upsert do admin pelo seed boot-critical (mutação técnica de todo boot; não é efeito PAY-13b1a). Totais inalterados (sales 167, payments 160, op 3). `deadlock_lock_errors_since_swap = 0`.

## 12. Segurança (§23)

next 15.5.24 · sharp 0.35.4 · js-yaml 4.3.2 · EtherHiding público 0.

## 13. Observações (§24–§25)

**#1 (15:56Z, ~1 min):** runtime `e4ed398`, restarts 0 · 5xx 0 · Prisma 0 · deadlock/lock 0 · Server Actions 0 · payment errors 0 · webhook 0 · hydration 0 · generic 0 · waiting_locks 0 · outbox created_since_swap 0 · PAY-13a op 3 ACTIVE (claimed/reconcile 0, since_enable 0) · stale_candidates 0/0 · PAY-12a linked_div 0 · mutations_since_swap 0 · health público 200/307. **#2 (16:01Z, ~6 min):** idêntico — todos os sinais 0, restarts 0, stale_candidates 0, PAY-13a/PAY-12a estáveis, mutations 0. Nenhuma regressão.

## 14. Rollback (§26)

Não acionado. Condição: mismatch de artefato, 5xx generalizado, regressão de iniciação/status de pagamento, regressão PAY-13a, regressão Prisma/runtime, mutação de negócio inesperada, quebra de UI. Procedimento: APP → `release-20260910-pay12a-adafcc5` (compose backup), DB permanece 58 (sem migration a reverter). Sem hotfix direto.

## 15. Veredito

**PAY-13b1a = FIXED / PROD DEPLOYED — BEHAVIORAL PROD PATH NOT YET EXERCISED.** Produção: runtime `e4ed398`, schema 58. Swap runtime-only de 5 s sem migration; identidade MATCH (Image ID/tar/lock/revision); schema 58 com 0 migration aplicada; fingerprint OnlinePayment pré = pós; contrato stale (PENDING/OVERDUE → STALE_CHARGE, QR não exposto; status `stale`; PaymentClient retira QR) por identidade do artefato + testes do RC; RECEIVED/CONFIRMED e #80 intactos; PAY-13a criação/claim/recovery byte-idêntico (op 3 ACTIVE, asaasEnabled=true); PAY-12a preservado (divergence 0, cancelled-with-receipt 2); zero mutação de negócio (só `users_upd=1` do seed de boot); outbox 0; observações #1/#2 limpas; rollback não acionado. **stale eligible = 0 → behavioral prod path NOT EXERCISED** (não é falha; o fix é preventivo) — **não** declarado "PROD BEHAVIOR VALIDATED".

**PAY-13b1** = SCHEMA59 REQUIRED. **PAY-13b2** = OPEN. **PAY-13a** = DEPLOYED / CANARY PENDING — se surgir cobrança natural, o canário PAY-13a tem prioridade.

**Próximo GO recomendado:** aguardar o primeiro pagamento online natural para adjudicar o canário PAY-13a; em paralelo, "PAY-13b1 DESIGN — schema59" (sincronização in-place). **PARAR.**
