# 155 — schema58 + PAY-13a · Claim durável de iniciação de cobrança online (staging)

**Data:** 2026-09-09 · **Branch:** `fix/data-034-033` · **Produção:** runtime `1b0081f`, schema 57 (intocada) · **Staging:** schema **58** (migration aplicada) · **Escopo adjudicado:** PAY-13a apenas; PAY-13b não implementado; sem deploy.

> **Supersedido parcialmente pelo doc 156 (hardening fail-closed, 2026-09-09):** §6 (classificador por status 4xx), §7 (recovery 0 → FAILED_BEFORE_CREATE após 5 min) e §9 (retry após ausência "provada" por tempo) foram substituídos — hoje só 400/401 com `errors[]` são `DEFINITE_NO_CREATE`; recovery 0 permanece `RECONCILE_REQUIRED` para sempre; `ABSENT_CONFIRM_MS` não existe mais; kill switch server-side `Settings.asaasEnabled`. Este documento é preservado como evidência da primeira implementação.

## 1. Baseline e escopo

Prod `1b0081f`/57, 0 migrations pendentes (recon do doc 154). Adjudicação: o modelo B (doc 154) continua o alvo; este slice entrega só a **claim durável 1:1**. `saleId @unique` e `orderRequestId @unique` mantidos; sem 1:N, sem `SUPERSEDED`, sem `LEGACY`, sem DELETE/PUT de cobrança.

## 2. schema58 — mudanças exatas (`prisma/schema.prisma` + `20260909150000_schema58_pay13a_initiation_claim`)

| Item | Antes (57) | Depois (58) |
|---|---|---|
| `asaasPaymentId` | `String @unique` (NOT NULL) | **`String? @unique`** — índice único nativo do Postgres mantido (`OnlinePayment_asaasPaymentId_key`); NULLs não colidem → contrato correto sem índice parcial |
| enum `OnlinePaymentInitiationState` | — | `CLAIMED · ACTIVE · FAILED_BEFORE_CREATE · RECONCILE_REQUIRED` (local, separado de `status` = provedor) |
| `initiationState` | — | NOT NULL, **default `ACTIVE`** (qualquer create sem id do provedor tem de ser CLAIMED explícito) |
| `claimedAt` | — | NOT NULL default `now()` (TX1) |
| `providerBoundAt` | — | nullable — momento em que a identidade devolvida pelo provedor foi persistida (TX2); **não** é confirmação de pagamento |
| `externalReference` | — | nullable — o que foi/será enviado ao provedor (novas: `OnlinePayment.id`; histórico: `saleId` / `raffle:` / `orderRequest:`) |
| `initiationError` | — | nullable, sem PII (`DEFINITE 400: …`, `AMBIGUOUS 0: …`, `RECOVERY: …`) |
| CHECK | — | `OnlinePayment_active_has_provider_id`: `initiationState <> 'ACTIVE' OR asaasPaymentId IS NOT NULL` |
| índice | — | `(initiationState, claimedAt)` |
| `saleId`/`orderRequestId` | UNIQUE | **UNIQUE (inalterado)** — backstop do banco contra 2 claims por venda |

Migration: aditiva-first (enum, DROP NOT NULL, colunas nullable) → backfill determinístico → NOT NULL/defaults → CHECK → índice. `prisma migrate diff` staging × datamodel após aplicar: nenhuma diferença do schema58 (só um rename de índice pré-existente do `OutboundNotification`, alheio a este GO).

## 3. Backfill das 3 linhas produtivas (projeção)

Regra: `WHERE asaasPaymentId IS NOT NULL` → `initiationState = ACTIVE`, `claimedAt = createdAt`, `providerBoundAt = createdAt`, `externalReference = COALESCE(saleId, 'raffle:'||raffleId, 'orderRequest:'||orderRequestId)`; `asaasPaymentId`, `status`, `value`, `paidAt`, `lastEventRaw` intocados. Ensaio em cópia descartável de staging (restaurada do snapshot pré-58) com 3 fixtures equivalentes (`#37` RECEIVED PIX, `#80` OVERDUE cartão em venda cancelada, `#104` RECEIVED PIX): `all_active=true claimed_eq_created=true bound_eq_created=true ref_eq_saleId=true`; **fingerprint dos fatos financeiros idêntico pré/pós** (`4d8370b9…`); forward 474 ms.

## 4. TX1 / HTTP / TX2 (`initiateSalePayment`)

```
validações (pré-venda, posse PAY-03, cancelada) · getOrCreateAsaasCustomer (HTTP, idempotente, fora de tx)
TX1: readCurrentPayableLocked (SELECT Sale FOR UPDATE) → ABERTA? → value = currentPayable (≥ R$5)
     tentativa existente? → FAILED_BEFORE_CREATE: mesma linha volta a CLAIMED (claimedAt=now, value/billing/dueDate)
                          → outra: devolve {fresh:false} (perdedor)
     nenhuma → create {CLAIMED, asaasPaymentId NULL, claimedAt} → update externalReference = id
COMMIT
HTTP: POST /v3/payments {externalReference = claim.id, value = claim.value}   ← nenhuma transação aberta
TX2: updateMany WHERE id AND initiationState IN (CLAIMED, RECONCILE_REQUIRED)
     SET asaasPaymentId, status, invoiceUrl, pix*, providerBoundAt = now, initiationState = ACTIVE, initiationError = NULL
     (count ≠ 1 → CHARGE_RECONCILE)
```
O id é gerado pelo `create` (cuid do Prisma) e persistido em `externalReference` na mesma TX1, antes de qualquer chamada externa. O QR (PIX) é buscado entre o POST e a TX2 (fora de transação); falha do QR não impede o bind.

## 5. Concorrência

Duas TX1 para a mesma venda são serializadas pelo `FOR UPDATE` da Sale; a segunda encontra a claim e devolve `{fresh:false}` → `recoverOrGateClaim` → claim em voo (< 45 s) ⇒ **`CHARGE_CREATING` (409)**, providerCalls 0; se já ACTIVE ⇒ devolve a cobrança canônica. `saleId @unique` é o backstop caso o lock seja contornado. Teste ×20 (`A || B`): claims locais 1, **POST = 1** por venda, `fulfilled=21 creating=19 other=0`; ×5 com 3 concorrentes: POST 1. O antigo expected fail PAY-13a (docs 149/152) é **GREEN ×20** na suíte PAY-13.

## 6. Falhas: definitiva × ambígua

`asaasCall` passa a classificar: **DEFINITE** = resposta HTTP 4xx (400/401/403/404/405/409/422/429) **com corpo JSON** (o provedor recusou; nada criado); **AMBIGUOUS** = timeout/abort, erro de rede/DNS/reset (o request pode ter sido despachado), 5xx, corpo ilegível. Config ausente = DEFINITE (nenhum request).

| Desfecho | Estado | Efeitos | Novo POST? |
|---|---|---|---|
| DEFINITE | `FAILED_BEFORE_CREATE` + `initiationError` | erro humano "Falha no Asaas: …" | **sim**, na próxima iniciação: mesma linha → CLAIMED (§4) |
| AMBIGUOUS | `RECONCILE_REQUIRED` + `initiationError` + push admin `[PAY-13a]` | `CHARGE_RECONCILE` (409) | **não** até o recovery decidir |
| 2xx + TX2 falha/crash | permanece `CLAIMED` sem `providerBoundAt` | após 45 s vira caso de recovery | **não** |

Nota de classificação: a semântica real de cada 4xx do endpoint de criação não pôde ser confirmada em sandbox (§11); a lista de status definitivos é conservadora (recusas síncronas com corpo) e qualquer outro caso cai em AMBIGUOUS.

## 7. Recovery (`GET /v3/payments?externalReference=<attempt.id>`)

Executado por `recoverOrGateClaim` quando a tentativa existente não é ACTIVE e não está "em voo": 1 resultado não removido → **bind tardio** (TX2 com o id devolvido; POST 0); >1 → `RECONCILE_REQUIRED` + `initiationError` + push admin, `CHARGE_RECONCILE` (STOP administrativo); 0 → **só é ausência conclusiva depois de `ABSENT_CONFIRM_MS` = 5 min desde `claimedAt`** (o GET logo após um timeout não prova inexistência; consistência/latência do provedor) — antes disso `CHARGE_CREATING` (claim) / `CHARGE_RECONCILE` (ambígua); depois → `FAILED_BEFORE_CREATE` → re-claim. Cobranças com `deleted: true` não contam como match. GET com falha → nada muda, nunca POST.

## 8. Sucesso no provedor + falha local (hard gate)

Estado equivalente testado: linha `CLAIMED` (TX1 commitada) sem id e mais velha que a janela de voo, com a cobrança existindo no provedor (mock do GET com 1 match) → `initiate` **não POSTa** (0), faz 1 GET, faz bind tardio (ACTIVE, `providerBoundAt`) e devolve a cobrança. A linha nunca é apagada.

## 9. Retry

Permitido **apenas** de `FAILED_BEFORE_CREATE` (recusa explícita ou ausência provada após a janela): a mesma linha volta a CLAIMED com a **mesma `externalReference` (= id)** — seguro porque nenhuma cobrança com essa referência existe; se existisse, o recovery a teria encontrado (1 → bind) ou bloqueado (>1). Nunca por `asaasPaymentId IS NULL` isoladamente; nunca de `RECONCILE_REQUIRED`; nunca de `CLAIMED` recente. Residual documentado: consistência eventual do provedor além de 5 min (o `>1` do recovery é o cinto de segurança).

## 10. ACTIVE existente, cartão, rifa/encomenda, webhook

- ACTIVE: contratos PAY-13 idênticos — matched PENDING reusa (POST 0); stale PENDING → `STALE_CHARGE`; RECEIVED com venda ABERTA → `UNDER_REVIEW`; troca de `billingType`/refetch de QR só em ACTIVE.
- Cartão (`paySaleWithCreditCard`): exige `asaasPaymentId` (ACTIVE); caso contrário `CHARGE_CREATING`.
- Rifa e sinal de encomenda: continuam "create após POST" (fora do escopo), gravando `ACTIVE`, `providerBoundAt`, `externalReference` histórico.
- Webhook: roteia por `asaasPaymentId` (nullable `@unique` → `findUnique` continua válido); uma CLAIMED nunca é encontrada por id do provedor (teste: `processed:false`); ACTIVE e backfilled roteiam como antes; PAY-10/PAY-13/DATA-006 semanticamente iguais.
- UI pública: `CHARGE_CREATING` → "Cobrança sendo gerada… aguarde" com repetição automática (3 s, até 20×); `CHARGE_RECONCILE` → "Criação da cobrança com resultado incerto" (sem repetir, sem novo pagamento). Admin `/vendas/[id]`: banner por `initiationState` (em criação / falha definitiva / requer reconciliação) com id da tentativa e `initiationError`.

## 11. Provedor (sandbox)

**Asaas Sandbox NÃO disponível**: `ping` (`GET /v3/customers?limit=1`) em `sandbox.asaas.com` com as chaves configuradas em `.env.staging` e em `.env.local` respondeu `"A chave de API fornecida é inválida"` (401, DEFINITE). Nenhuma cobrança criada/consultada no sandbox; nenhuma chamada a produção. Portanto: **provider recovery behavior not yet sandbox-validated** — os mocks permanecem a autoridade dos testes (classificação DEFINITE/AMBIGUOUS, `GET ?externalReference=`, bind tardio). Pendência para o próximo GO: chave de sandbox válida e reexecutar a sonda (`sandbox-probe.ts`: create com `externalReference` = referência única → list por `externalReference` → GET por id → 4xx de validação).

## 12. Testes

- `tests/integration/pay-13a-initiation-claim.test.ts` — **17 GREEN**: happy path (claim CLAIMED com id NULL e `externalReference = id` observada **durante** o POST; POST recebe `externalReference = id`), CHECK do banco, ×20 concorrente (1 claim, 1 POST), ×5 com 3 concorrentes, 4xx definitivo → FAILED_BEFORE_CREATE → retry na mesma linha (2 POSTs no total, 1 linha), timeout → RECONCILE_REQUIRED + push 1× e novo initiate sem POST, reset/5xx idem, recovery 1 → bind (POST 0), recovery >1 → exceção, recovery 0 dentro/fora da janela, deleted não conta, GET falha, sucesso+TX2-falha (estado equivalente) → bind sem POST, claim em voo → CHARGE_CREATING sem GET/POST, contratos PAY-13 em ACTIVE, webhook matched/CLAIMED, backfill-equivalente (default ACTIVE + webhook).
- `pay-13-stale-pending-charge`: PAY-13a **`it.fails` → GREEN ×20**; §1 atualizado (`externalReference` = id da tentativa).
- Regressões alvo e suíte completa: §13.

## 13. Gates

| Gate (execução final 15:10:36Z–15:13:08Z, banco de staging em schema 58, árvore `2b3b4a1`) | Resultado |
|---|---|
| Targeted (33 arquivos: PAY-13a, PAY-13, PAY-10, DATA-006/007/013/018/019/033/033a/034, F1.0/1.1/1.2 (DATA-031/032), DATA-001/003/009/010a, R1, submissão/SalesEvent idempotência, UX-KDS-01/02, OPORD, B3.1, /hoje, /pedidos, RBAC) | **288 passed · 0 falhas · 0 expected fail** (PAY-13a deixou de ser expected fail) |
| Full integration | **55 arquivos · 433 passed · 0 falhas · 0 waiver · 0 expected fail** |
| Unit | 14 arquivos · **132 passed** (`payment.service.test` adaptado à TX1/TX2) |
| Components / Security (PAY-01 incluído) | 46 passed / 189 passed |
| tsc / lint | 0 / 0 (sem nova configuração ou suppression) |
| `npm audit` / `--omit=dev` | 0 / 0 · next 15.5.24 · sharp 0.35.4 · js-yaml 4.3.2 |
| Execução anterior (15:06Z, árvore `e4c7bb2`) | targeted 288/288 e full 433/433 já verdes; 2 falhas no unit `payment.service.test` (ordem da validação de mínimo e mock sem `$queryRaw`) → corrigidas em `2b3b4a1` (pré-validação antes da chamada de cliente; mock TX1/TX2) |

## 14. Migration forward / rollback

- **Forward** (cópia descartável de staging, 57 → 58): 474 ms; 3 fixtures ACTIVE; fatos financeiros idênticos; CHECK e índices únicos presentes; invariantes: CLAIMED sem id aceita, ACTIVE sem id rejeitada (`active_has_provider_id`), 2 claims NULL coexistem, 2ª linha para a mesma Sale rejeitada (`saleId_key`).
- **Rollback pré-primeira-claim** (todas as linhas com `asaasPaymentId`): `schema58-rollback.sql` = inverso exato (drop índice, CHECK, 5 colunas, SET NOT NULL, drop enum, remove linha em `_prisma_migrations`) — 416 ms; fingerprint das 3 linhas idêntico; 57 migrations. Junto com a imagem anterior (`1b0081f`) restaura o estado 57 integralmente.
- **Rollback pós-primeira-claim** (existe linha CLAIMED/FAILED_BEFORE_CREATE/RECONCILE_REQUIRED com `asaasPaymentId NULL`): o SQL **bloqueia** por guarda (`RAISE EXCEPTION … reconciliar antes`) — ensaiado. Procedimento: (a) reconciliar cada linha NULL (bind tardio via recovery, ou marcar/apagar tentativa sem cobrança após prova de ausência) até `asaasPaymentId` ≠ NULL em todas, então rollback puro; ou (b) **forward-fix** com o runtime 58. O runtime antigo (`1b0081f`) não entende linhas sem id: `findUnique({saleId})` devolveria uma claim e `initiate` tentaria usar `asaasPaymentId` nulo → por isso imagem e migration devem ir/voltar juntas.

## 15. PAY-13b (decisão documental, não implementado)

Preferência para mudança de valor/vencimento em PENDING ou OVERDUE: **`PUT /v3/payments/{id}` (update-in-place)** — permitido pela doc oficial "still awaiting payment or already overdue". Substituição via `DELETE + nova tentativa` (e eventual 1:N/`SUPERSEDED`) reservada para quando o update-in-place não for semanticamente adequado/suportado. **Política de QR obrigatória após qualquer PUT**: `GET payment` (verificar `value`) → `GET /pixQrCode` de novo → persistir QR novo → só então expor; durante a sincronização o QR em cache é inutilizável na UI. Doc 154 §18b atualizado.

## 16. Segurança e fronteiras

next 15.5.24 · sharp 0.35.4 · js-yaml 4.3.2 · `npm audit` 0 · `--omit=dev` 0. SEC-DEP-02 OPEN. PAY-11/PAY-12/DATA-030 intocados. PAY-13c: `RECONCILE_REQUIRED`/`initiationError` tornam a exceção consultável no banco (OPEN, severidade reduzida).

## 17. Veredito

**schema58 = APLICADO EM STAGING (57 → 58), migration + rollback ensaiados.** **PAY-13a = FIXED IN STAGING** (claim durável, 1 POST por venda garantido por lock + UNIQUE, ambiguidade bloqueia retry, recovery por correlação). **PAY-13b = OPEN / DESIGNED.** Provedor sandbox: não validado (chaves inválidas). Produção intocada. RC/deploy do schema58 exige GO próprio: migration e runtime na mesma release, rollback pré-claim = inverso exato, pós-claim = reconciliação/forward-fix.
