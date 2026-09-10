# 169 — RC PAY-13b1a · Bloquear exposição de cobrança OVERDUE obsoleta — artefato congelado

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` (rc `rc/data-034-033`) · **Produção:** runtime `adafcc5`, schema 58 · **RC:** commit `e4ed398` (runtime funcional **`e26a7f8`** — `src/`, `prisma/`, `package*`, `Dockerfile` byte-idênticos; commit posterior é só a doc 168) · **Schema:** 58 (inalterado; migration delta 0) · **Sem deploy.**

> RC **runtime-only** sobre schema58: fecha só a exposição de cobranças **OVERDUE obsoletas** (subfinding PAY-13b1a). Nenhuma migration, nenhum PUT, PAY-13a/b1(sync)/b2 intocados.

## 1. Canary precheck (§1) — HARD GATE

`OnlinePayment.createdAt >= CANARY_ENABLE_AT (2026-09-09T17:35:52Z)` = **0** (total 3). PAY-13a = DEPLOYED / CANARY PENDING → prosseguir.

## 2. Lineage e manifesto (§2–§4)

```
adafcc5 (prod, PAY-12a)  →  e26a7f8 PAY-13b1a (RUNTIME FUNCIONAL)  →  e4ed398 doc168 (= commit do artefato)
```
`git merge-base --is-ancestor`: adafcc5 → e26a7f8 → e4ed398 OK. `git diff e26a7f8 e4ed398 -- src prisma package.json package-lock.json Dockerfile ':(exclude)*.test.ts'` = **vazio** (e4ed398 só adiciona doc 168).

**Runtime manifest (delta adafcc5 → e4ed398, exclui testes): 4 arquivos, +64/−7**:

| Arquivo | Papel |
|---|---|
| `src/domain/payable.ts` | `isStalePayableCharge` (helper puro) |
| `src/server/services/payment.service.ts` | guarda de `initiate` passa a cobrir OVERDUE stale |
| `src/app/api/public/payments/by-id/[paymentId]/status/route.ts` | sinal `stale` |
| `src/components/public/checkout/PaymentClient.tsx` | poller reage a `stale` (retira QR) |

**Sem delta incidental (§4):** `schema.prisma` 0, `migrations` 0, `Dockerfile` 0, `package*.json` 0, `asaas.service.ts` 0; **PAY-13a durable claim** (recoverOrGateClaim/createProviderChargeForClaim/CLAIM_IN_FLIGHT/readCurrentPayableLocked/classifier) — **0 linhas alteradas** no `payment.service.ts`.

## 3. Propriedade stale canônica (§5)

`isStalePayableCharge`: `ACTIVE ∧ providerStatus ∈ {PENDING, OVERDUE} ∧ value ≠ currentPayable` (Decimal exato), fonte única usada pelo `initiate` e pela rota de status. 7 testes unit.

## 4. Comportamento (§6–§10)

| Caso | Resultado |
|---|---|
| PENDING stale-high/low | `STALE_CHARGE`, 0 provider calls, 0 QR/link |
| **OVERDUE stale-high/low** | **`STALE_CHARGE`, 0 provider calls, 0 QR/link** (era exposto) |
| PENDING matched / OVERDUE matched | comportamento preservado (reuso; não regride) |
| RECEIVED/CONFIRMED + ABERTA (mismatch) | `UNDER_REVIEW` / PAY-13 (não vira STALE_CHARGE) |
| **status route** | `stale=true` para PENDING/OVERDUE stale; **QR/pixPayload nunca devolvido** |
| **PaymentClient** | `STALE_CHARGE` (initiate) **ou** `stale` (poll) → tela "Cobrança desatualizada", **QR removido** (cenário: QR visível → Sale editada → próximo poll stale → QR some) |

## 5. Fronteiras (§11–§13)

- **#80** (OVERDUE + Sale CANCELADA): read-only, excluída dos candidatos PAY-13b1; não alterada.
- **Order deposit finding (§12):** `initiateOrderRequestDepositPayment` é fluxo distinto (sinal fixo `depositRequiredCents`, não o payable mutável da Sale) — **não** usa a cobrança de Sale; nenhum finding novo aberto (o valor do depósito não deriva de edição de itens da Sale como o payable). **Não** ampliado.
- **Admin UX debt (§13):** banner admin específico de stale **NOT INCLUDED** neste slice — **non-blocking UX debt**; o fluxo futuro PAY-13b1/schema59 mostrará stale/updating/reconcile/synchronized.

## 6. Produção (§14, §22) — read-only

Candidatos (Sale não-CANCELADA): active_pending_stale **0**, active_overdue_stale **0**, matched 0/0. #80 excluído. Fix **preventivo**. Canário 0, runtime adafcc5/58, restarts 0. Mutações 0.

## 7. Regressões e gates (§15–§18)

| Gate | Resultado |
|---|---|
| targeted (pay-13, pay-10, pay-12a, pay-13a, data-006) | 5 arquivos / 69 |
| full integration | 56 / 449 |
| unit / components / security | 14/155 · 8/46 · 22/189 |
| tsc / lint | 0 / 0 |
| npm audit (prod e dev) | 0 / 0 · next 15.5.24 / sharp 0.35.4 / js-yaml 4.3.2 |
| expected fails / waiver | 0 / 0 |
| PAY-10 / PAY-12a / PAY-13 / PAY-13a | verdes (PAY-13a criação/recovery byte-idêntico) |

## 8. Artefato (§20–§21)

Build único, clean-room (worktree descartável `/f/tmp/rcx-rc169-build` detached em `e4ed398`, árvore limpa, `docker build --no-cache`, Node 20 `npm ci` + `npm run build` dentro da imagem), 2026-09-10 15:26Z; nenhum rebuild posterior. Log: `rcx-kds-artifacts/build-release-20260910-pay13b1a-e4ed398.log`.

| Campo | Valor |
|---|---|
| Tag | `casa-roxa-gestao:release-20260910-pay13b1a-e4ed398` |
| RC SHA | `e4ed398` (runtime funcional `e26a7f8`, byte-idêntico) |
| Image ID | `sha256:3c5ca278ceacb7f4526ac441a3e4de068cb7d5aafe47d01c210d52c1e1f50eb0` (idêntico após `docker save`) |
| OCI revision / created | `e4ed398` / `2026-09-10T15:26:29Z` |
| `/app/COMMIT` | `commit=e4ed398 lock_sha256=38d121c7… build_date=2026-09-10T15:26:29Z` |
| Node / next / sharp / libvips / react / js-yaml | v20.20.2 / 15.5.24 / 0.35.4 / 1.3.3 (vips 8.18.6) / 19.0.0 / 4.3.2 (4.3.1: 0) |
| lock SHA-256 (fonte = label = COMMIT) | `38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa` |
| Tar | `F:/tmp/rcx-kds-artifacts/casa-roxa-gestao-release-20260910-pay13b1a-e4ed398.tar` — SHA-256 `56d6a366ec51ecda63de1c5b727bb37feb38edc5ab56833e882d009d8d6d5dc2` — **417 306 112 bytes** — integridade OK, 0 `.env*` |
| Migrations na imagem | 58 (**migration delta 0**; schema 58 = produção) |
| Marcadores PAY-13b1a | `STALE_CHARGE` 2 (guarda + código de erro) · PAY-13a intacto (CHARGE_CREATING 2, INITIATION_DISABLED 2, RECONCILE_REQUIRED 2, DEFINITE_NO_CREATE 3) · PAY-13 intacto (mismatch 2, PAY-10 2) · PAY-12a preservado (reconcile-badge 1). Nome da chave `stale` no server chunk e a copy "desatualizada" do cliente (`.next/static`) aparecem como grep 0 no `.next/server` por minificação — esperado, como INITIATION_DISABLED no doc 159. |
| EtherHiding (12 padrões) | **0 indicadores** non-FAXINEIRO; `fromCharCode` 2 = SheetJS/jsPDF; crypto_libs 0 |

## 9. Veredito

**PAY-13b1a READY FOR DEPLOY REVIEW** — RC runtime-only sobre schema58 (`e4ed398`, funcional `e26a7f8`), 4 arquivos de runtime (+64/−7), migration delta 0. Gates verdes (targeted 5/69, full integration 56/449, unit 14/155, components 8/46, security 22/189, tsc/lint 0, audit 0/0), artefato único congelado, EtherHiding 0. Cobrança OVERDUE obsoleta deixa de expor QR/valor antigo (contrato unificado com PENDING via `isStalePayableCharge`); RECEIVED/CONFIRMED e #80 intactos; PAY-13a criação/recovery byte-idêntico; PAY-12a preservado. Produção: 0 stale candidates, canário 0. **Sem deploy.** Rollback do slice = imagem atual `release-20260910-pay12a-adafcc5` (mesmo schema 58; sem migration).

**Próximo GO recomendado:** "PAY-13b1a PROD DEPLOY" — swap `adafcc5 → e4ed398` sem migration (schema já 58), recovery + identidade, health, revalidação read-only do bloqueio de stale e do sinal `stale`, zero mutação; rollback trivial. Depois: "PAY-13b1 DESIGN — schema59" (sincronização in-place). **PARAR. Não deployar.**
