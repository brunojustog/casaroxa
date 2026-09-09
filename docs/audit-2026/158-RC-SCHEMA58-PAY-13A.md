# 158 — RC schema58 + PAY-13a · Claim durável de iniciação (fail-closed) — artefato congelado

**Data:** 2026-09-09 · **Branch:** `fix/data-034-033` · **Produção:** runtime `1b0081f`, schema 57 (intocada) · **RC:** commit `a69814d` (runtime funcional **`9f27bd3`** — `src/`, `prisma/`, `package*` e `Dockerfile` byte-idênticos; os commits posteriores são só testes e docs) · **Schema:** 58 · **Sem deploy.**

> ### ⚠ SANDBOX NOT VALIDATED — ACCEPTED RESIDUAL RISK — PRODUCTION SYNTHETIC TESTS FORBIDDEN — FIRST NATURAL PAYMENT = CANARY
> **Asaas Sandbox contract validation: NOT PERFORMED.** Motivo: nenhuma credencial de sandbox válida disponível (doc 157 §2/§20; PO decidiu não fornecer agora). **Production synthetic testing: FORBIDDEN** (nenhuma cobrança fabricada em produção; chave de produção não usada em testes). Este RC **não** declara "PROVIDER CONTRACT VALIDATED". O risco é aceito porque o runtime falha fechado (§5) e existe kill switch server-side (§7). O **primeiro pagamento online natural** após a habilitação é o canário (§9–§10).

## 1. Lineage

```
1b0081f (prod)  →  d81b2c2 schema58+claim  →  e4c7bb2 testes  →  2b3b4a1 pré-validação  →  d2273bf doc155
→  9f27bd3 hardening fail-closed (RUNTIME FUNCIONAL)  →  543eaa3 testes  →  15236f6 teste RC  →  6bee28b doc156
→  428d109/0ffc9e6/a69814d doc157  (= commit do artefato)
```
`git merge-base --is-ancestor`: 1b0081f → 9f27bd3 → a69814d OK; merge-base(prod, RC) = `1b0081f`. `git diff 9f27bd3 a69814d -- src prisma package.json package-lock.json Dockerfile ':(exclude)*.test.ts'` = **vazio**. Delta de runtime desde produção: 8 arquivos (+530/−79): `prisma/schema.prisma`, migration SQL, `asaas.service.ts`, `payment.service.ts`, `payments/initiate/route.ts`, `PaymentClient.tsx`, `vendas/[id]/page.tsx`, `sorteio/…/comprovante/[paymentId]/page.tsx`.

## 2. Risco residual (não comprovado em provedor real)

| Contrato | Estado | Cobertura pelo fail-closed |
|---|---|---|
| round-trip de `externalReference` (envio = id da tentativa; retorno igual) | não comprovado | se o provedor alterar/truncar, o recovery devolve 0 → RECONCILE_REQUIRED (bloqueia; não duplica); admin reconcilia pelo painel |
| lookup `GET /v3/payments?externalReference=` | não comprovado | 0 → bloqueio; >1 → exceção; falha do GET → nada muda |
| recuperação de QR a partir do id recuperado (`GET /pixQrCode`) | não comprovado | bind tardio não depende do QR (refetch no reuso ACTIVE) |
| contrato estruturado de erro de validação além do 401 conhecido | não comprovado | só 400/401 com `errors[]` liberam retry; qualquer outro formato → RECONCILE_REQUIRED |

Evidência real disponível: `401 {"errors":[{"code":"invalid_access_token",…}]}` (doc 156 §4). Aceito para o RC porque nenhum desfecho desconhecido libera um segundo POST.

## 3. schema58

Migration **`20260909150000_schema58_pay13a_initiation_claim`** (única nova; 57 → 58): `asaasPaymentId` **nullable `@unique`** (índice único nativo, NULLs não colidem); enum `OnlinePaymentInitiationState { CLAIMED, ACTIVE, FAILED_BEFORE_CREATE, RECONCILE_REQUIRED }`; `initiationState` NOT NULL default ACTIVE; `claimedAt` NOT NULL default now; `providerBoundAt`, `externalReference`, `initiationError` nullable; **CHECK `OnlinePayment_active_has_provider_id`: `initiationState <> 'ACTIVE' OR asaasPaymentId IS NOT NULL`**; índice `(initiationState, claimedAt)`. **`saleId @unique` preservado · `orderRequestId @unique` preservado** (1:1; sem 1:N, sem SUPERSEDED/LEGACY).

## 4. Backfill (reensaiado hoje em cópia descartável do staging, 57 → 58 → 57)

3 fixtures equivalentes às linhas de prod (`#37` RECEIVED PIX, `#80` OVERDUE cartão/venda cancelada, `#104` RECEIVED PIX): forward 437 ms; `initiationState=ACTIVE` ×3, `claimedAt=providerBoundAt=createdAt`, `externalReference=saleId`; **fingerprint financeiro (id, asaasPaymentId, status, value, paidAt, lastEventRaw) idêntico antes/depois/após rollback: `4d8370b9fe93ff745215c61262747d0e`**; CHECK e 3 índices únicos presentes; invariantes (CLAIMED sem id aceito; ACTIVE sem id rejeitado; NULLs coexistem; 2ª linha por venda rejeitada); rollback pré-claim 541 ms (inverso exato); rollback pós-claim **bloqueado pela guarda**.

## 5. PAY-13a — hard gates (suítes deste RC)

| Gate | Resultado |
|---|---|
| initiate ×20 (2 concorrentes) e ×10 (3 concorrentes) | claims 1 · POST (mock) 1 por venda |
| timeout · connection reset · 5xx · 429/403/409/422 · corpo desconhecido | RECONCILE_REQUIRED · retry POST 0 (initiate repetido nunca POSTa) |
| recovery lookup 0 | permanece bloqueado (claim envelhecida 1 h…5 h e 24 h: POST 0) |
| recovery lookup 1 | bind tardio → ACTIVE (POST 0) |
| recovery lookup >1 | RECONCILE_REQUIRED + exceção admin · POST 0 |
| sucesso no provedor + falha da TX2 (estado equivalente) | bind tardio sem POST |
| **fail-closed / classificador** | allow-list `DEFINITE_NO_CREATE` = request não enviado, 400 ou 401 **com `errors[]` estruturado**; todo o resto AMBIGUOUS → RECONCILE_REQUIRED (matriz unit + integração) |
| PAY-10 · PAY-13 · DATA-006 | GREEN, semântica inalterada (webhook roteia por `asaasPaymentId`; CLAIMED nunca é encontrada) |

## 6. Falha definitiva

Só `DEFINITE_NO_CREATE` (§5) gera `FAILED_BEFORE_CREATE` e permite re-claim na mesma linha/referência. Desconhecido/ambíguo → `RECONCILE_REQUIRED`, POST negado; nenhuma quantidade de tempo libera (`ABSENT_CONFIRM_MS` não existe).

## 7. Kill switch (hard gate do deploy)

`Settings.asaasEnabled=false` bloqueia **server-side** novas iniciações de **venda, rifa e sinal de encomenda** (`INITIATION_DISABLED` 409; Settings ausente ⇒ negado). **Não** bloqueia: webhooks, status público de pagamento, recovery/bind tardio (leitura + GET), reuso/leitura de cobrança ACTIVE existente. Testado na suíte (`§KILL SWITCH`). Toggle em `/configuracoes` → "Pagamento online (Asaas)".

## 8. Runbook do deploy (documental — nenhuma fase executada neste GO)

| Fase | Ação | Gate |
|---|---|---|
| **A** | `asaasEnabled=false` em produção (UI) **antes** do swap — com o runtime `1b0081f` o flag só oculta o checkout; após o swap passa a bloquear server-side | checkout público sem opção online; webhook/status seguem |
| **B** | recovery (dump + compose), scp do tar, `docker load`, identidade (§12), `prisma migrate status` = 1 pendente (`20260909150000…`), swap `1b0081f → RC` — **migration e runtime na mesma release** (entrypoint aplica a migration no boot) | `applied_after_swap = 1`, backfill: 3 linhas ACTIVE, fingerprint idêntico ao preflight |
| **C** | validar: schema 58 no banco (colunas/CHECK/índices), health, webhooks (401 sem token), status público, `/vendas/[id]` das 3 vendas com cobrança, reuso/leitura ACTIVE, zero mutação, kill switch efetivo (initiate → 409 `INITIATION_DISABLED`) | 0 erros, 0 mutações, `OnlinePayment` fingerprint idêntico |
| **D** | `asaasEnabled=true` | iniciação liberada; observação contínua |
| **E** | **primeiro pagamento natural = canário** (§9) | CLAIMED → 1 POST → ACTIVE |

## 9. Canário — primeiro pagamento natural (captura sem PII)

Após a fase D, no primeiro `OnlinePayment` criado naturalmente: `id` (claim), `claimedAt`, contagem de POST ao provedor (log `[payment]`/Asaas: esperado 1), `externalReference` enviada (= id), `asaasPaymentId` persistido, `providerBoundAt`, `initiationState` (esperado ACTIVE), disponibilidade de QR (`pixPayload` não nulo para PIX), `saleId`, `value` = payable da venda, `initiationError` nulo. Consulta read-only sugerida: `select id, "initiationState", "claimedAt", "providerBoundAt", "asaasPaymentId" is not null as bound, "externalReference" = id as ref_ok, "pixPayload" is not null as qr, value, "initiationError" from "OnlinePayment" order by "claimedAt" desc limit 3;`. Sequência esperada: **CLAIMED → um POST → ACTIVE**.

## 10. Falha do canário

Se o primeiro pagamento natural resultar em `RECONCILE_REQUIRED`, incompatibilidade de `externalReference` (recovery 0/>1 com cobrança visível no painel), incompatibilidade de QR, resposta inesperada do provedor ou qualquer indício de POST duplicado: **imediatamente `asaasEnabled=false`**; preservar schema58, runtime novo, webhooks e reconciliação; **NO rollback cego; NO segundo POST**; reconciliar a tentativa pelo painel do Asaas (referência = id da tentativa) e decidir forward-fix.

## 11. Rollback

- **Antes da primeira linha com `asaasPaymentId NULL`** (nenhuma CLAIMED/FAILED_BEFORE_CREATE/RECONCILE_REQUIRED): rollback possível — `asaasEnabled=false`, `schema58-rollback.sql` (inverso exato com guarda; ensaiado) + imagem `release-20260909-pay13secdep-1b0081f`.
- **Depois da primeira claim**: `1b0081f` **não é fallback automaticamente seguro** (não entende linhas sem id). Preferência: desligar iniciação → reconciliar → forward-fix.

## 12. Artefato

Build único, clean-room (worktree descartável `/f/tmp/rcx-rc158-build` detached em `a69814d`, árvore limpa, `docker build --no-cache`, Node 20 `npm ci` + `npm run build` dentro da imagem), 2026-09-09 16:44Z; nenhum rebuild posterior. Log: `rcx-kds-artifacts/build-release-20260909-schema58-pay13a-a69814d.log`.

| Campo | Valor |
|---|---|
| Tag | `casa-roxa-gestao:release-20260909-schema58-pay13a-a69814d` |
| Image ID | `sha256:8a14e8e600510a1ae925424c52955b651e1d84acbd4fb40d8edcc6af797207ac` (idêntico após `docker save`) |
| OCI revision / created | `a69814d` / `2026-09-09T16:44:08Z` |
| `/app/COMMIT` | `commit=a69814d lock_sha256=38d121c7… build_date=2026-09-09T16:44:08Z` |
| Node / next / sharp / libvips / react | v20.20.2 / 15.5.24 / 0.35.4 / 1.3.3 (vips 8.18.6, native load OK) / 19.0.0 |
| package-lock SHA-256 (fonte = label = COMMIT) | `38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa` |
| Tar | `F:\tmp\rcx-kds-artifacts\casa-roxa-gestao-release-20260909-schema58-pay13a-a69814d.tar` — SHA-256 `3b0aafb7797aa5cb3476517438cd07e779b3f005b01ff5fb05d08e2e108c47b9` — **417 239 040 bytes** — integridade OK, 27 entradas, 0 `.env*` |
| Migrations na imagem | 58 dirs; última `20260909150000_schema58_pay13a_initiation_claim` (CHECK presente no SQL); enum `RECONCILE_REQUIRED` no client Prisma gerado (5 js + schema.prisma) |
| Marcadores PAY-13a no bundle | `CHARGE_CREATING` 2 · `CHARGE_RECONCILE` 2 · `INITIATION_DISABLED` 2 · `DEFINITE_NO_CREATE` 3 · `RECONCILE_REQUIRED` 2 · lookup `/v3/payments?externalReference=` 4 · `ABSENT_CONFIRM` **0** · cliente `payment-charge-creating` 1 · banner admin `pay13a-initiation` 1 |
| Marcadores PAY-13/PAY-10 | `STALE_CHARGE` 2 · `PROVIDER_AMOUNT_MISMATCH` 1 · `[PAY-13]` 1 · `payment-under-review` 1 · `pay13-received-mismatch` 1 · `FOR UPDATE` 3 · `PAY-10` 2 |
| Segurança na imagem | js-yaml 4.3.2 (0 requirers em runtime; eslint/tsx no runner = SEC-DEP-02 OPEN, inalterado) · `npm ci` na imagem: 0 vulnerabilidades |
| EtherHiding (13 padrões no artefato) | **0 indicadores**: bsc-dataseed/binance/ethers/web3/atob-unescape/currentScript.remove/checkUA/webdriver-eval/0x40hex = 0; `eth_call` e `clearfake` só no FAXINEIRO (vigia); `fromCharCode` 2 = SheetJS/jsPDF; `isBot` = util userAgent do Next; 0 scripts externos em HTML; 0 libs cripto |

## 13. Gates

Execução única sobre `a69814d` (staging limpo: Sale 0, OnlinePayment 0, `asaasEnabled=true`, 58 migrations aplicadas) — 2026-09-09 16:39–16:42Z, `rc158-suites.log`:

| Suíte | Arquivos | Testes | Falhas |
|---|---|---|---|
| targeted (33 arquivos: pay-13, pay-13a, pay-10, data-006, data-013, data-033, data-034, rc-submission, …) | 33 | 290 | **0** |
| unit (payable, asaas.service classificador, payment.service TX1/TX2, …) | 14 | 137 | **0** |
| components | 8 | 46 | **0** |
| security | 22 | 189 | **0** |
| **full integration** | 55 | 435 | **0** |

`npx tsc --noEmit` exit 0 · `npm run lint` sem warnings · `npm audit` 0 vulnerabilidades (prod e dev) · **expected fails = 0 · skipped/todo = 0 · waiver = 0** (TEST-FLAKE-01 já corrigido em `15236f6`; nenhuma reexecução necessária).

## 14. Fronteiras

PAY-13b OPEN / DESIGNED / NOT IMPLEMENTED (delta 0). PAY-13c OPEN (estado durável consultável). SEC-DEP-02 OPEN (toolchain dev no runner). PAY-11/PAY-12/DATA-030/DATA-033-R OPEN. Segurança: next 15.5.24 · sharp 0.35.4 · js-yaml 4.3.2 · audit 0/0.

## 15. Veredito

**SCHEMA58 + PAY-13a READY FOR DEPLOY REVIEW** — todos os gates locais verdes (targeted/full/unit/components/security 0 falhas, expected fails 0, waiver 0, tsc/lint/audit limpos, artefato único congelado, EtherHiding 0), **com risco residual aceito: sandbox Asaas NÃO validado; testes sintéticos em produção PROIBIDOS; primeiro pagamento natural = canário (fases A–E do §8)**. PAY-10 GREEN · PAY-13 GREEN · PAY-13b OPEN/DESIGNED (delta 0). **Sem deploy** — swap só com GO explícito, precedido da fase A (kill switch).
