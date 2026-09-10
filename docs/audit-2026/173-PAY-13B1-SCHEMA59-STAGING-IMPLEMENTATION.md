# 173 — PAY-13b1 · schema59 — IMPLEMENTAÇÃO em STAGING (journal durável UPDATE_VALUE)

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Produção (read-only):** runtime `e4ed398`, schema **58** · **Design base:** docs [171](171-PAY-13B1-SCHEMA59-DESIGN.md)/[172](172-PAY-13B1-SCHEMA59-DESIGN-AMENDMENT.md) · **Escopo:** schema59 + runtime UPDATE_VALUE + testes + UX admin, **só em staging**. **Sem deploy em produção · sem chave Asaas de produção · Asaas 100% mockado · sem DELETE/REPLACE/REFUND · PAY-13a CREATE não migrado.**

## 1. Canário PAY-13a (§1) e recon final (§64) — read-only

`OnlinePayment.createdAt >= 2026-09-09T17:35:52Z` = **0** (op_total 3) → **NATURAL CANARY = NÃO** → PAY-13a = DEPLOYED / CANARY PENDING → prosseguir. Recon final: `eligible_stale = 0`, `OnlinePaymentOperation` **não existe em prod** (staging-only ✓), runtime `e4ed398`, restarts 0. **Production mutations = 0.**

## 2. schema59 (§3) — migration aditiva

`prisma/migrations/20260910171744_schema59_online_payment_operation`. Escopo: 2 enums + 1 tabela + 3 índices + 2 FKs + 1 índice único parcial (SQL cru). **0 alteração** em OnlinePayment/Sale/qualquer coluna existente. **0 backfill.**

```
CREATE TYPE OnlinePaymentOperationType  = { UPDATE_VALUE }
CREATE TYPE OnlinePaymentOperationState = { CLAIMED, PROVIDER_CALL_AUTHORIZED, FINALIZATION_PENDING, RECONCILE_REQUIRED, COMPLETED, FAILED_DEFINITE }
CREATE TABLE OnlinePaymentOperation ( … targetValue Decimal(14,2), providerValue{Before,Verified}, providerStatus{Before,Verified},
                                      providerCallAuthorizedAt, verifiedAt, completedAt, createdById, errorCode, errorDetail … )
FK onlinePaymentId → OnlinePayment(id) ON DELETE RESTRICT      -- journal financeiro nunca apagado em cascata
FK createdById     → User(id)          ON DELETE SET NULL
INDEX (onlinePaymentId, state) · (state) · (createdAt)
UNIQUE INDEX one_active_per_payment (onlinePaymentId) WHERE state IN (CLAIMED,PROVIDER_CALL_AUTHORIZED,FINALIZATION_PENDING,RECONCILE_REQUIRED)   -- SQL cru
```

Removi da migration gerada um `RenameIndex` incidental de `OutboundNotification` (drift de nome pré-existente, não pertence ao schema59) — mantida estritamente aditiva.

**Teste de migração (§9), staging 58→59:** aplicada 1×, `pending=0`, `schema=59`, `OnlinePaymentOperation` presente com **0 linhas**, OnlinePayment **fingerprint inalterado** (a migration não toca a tabela). **Historical fingerprints:** staging tinha 0 OnlinePayments antes/depois; a inalterabilidade é estrutural (só CREATE de objetos novos).

**Índice parcial provado no banco (SQL rolled-back):** (a) 2ª operação não-terminal na mesma OnlinePayment → **unique violation**; (b) após terminalizar (COMPLETED), nova CLAIMED → **aceita**; (c) `DELETE OnlinePayment` com operação → **RESTRICT violation** (interage com **DATA-016** — o cascade latente da OnlinePayment fica bloqueado enquanto houver operação; ver §8 abaixo). Nada persistido.

## 3. DATA-016 / RESTRICT (§8)

OnlinePayment tem `onDelete: Cascade` vindo de Sale/Raffle/OrderRequest (DATA-016 = cascade latente). A nova FK `OnlinePaymentOperation.onlinePaymentId` é **RESTRICT**: depois que existe uma operação, apagar a OnlinePayment (e portanto apagar a Sale que cascatearia até ela) **falha** com violação de FK, em vez de silenciosamente apagar o journal financeiro. **Nenhum writer existente apaga OnlinePayment** (hard delete de Sale é bloqueado por padrão no domínio; não há caminho de produção que apague OnlinePayment com operação). **RESTRICT NÃO foi enfraquecido.** Subfinding não aberto (nenhum writer existente quebra); registrado como comportamento intencional.

## 4. Feature gate (§10–§13)

`PAYMENT_UPDATE_VALUE_ENABLED` (env), `=== "true"` habilita; **ausente/qualquer outro valor → desabilitado** (`isUpdateValueFeatureEnabled`, [payment-operation.ts](../../src/domain/payment-operation.ts)). Gate **composto** (`isUpdateValueMutationAllowed`): `Settings.asaasEnabled === true AND PAYMENT_UPDATE_VALUE_ENABLED === "true"`. Erro dedicado `PaymentUpdateDisabledError` (code `PAYMENT_UPDATE_DISABLED`) — **não** reusa o erro de "todo o Asaas desabilitado".

**Distinção crítica (§12):** o gate desligado bloqueia **só**: criar operação UPDATE_VALUE e autorizar PUT novo. **NÃO** bloqueia: leitura do journal, exposure guard, recovery GET-only, invalidação de QR, webhook, reconciliação de fato, finalize de operação já iniciada. Kill switch nunca destrói a capacidade de recuperar uma operação que ele interrompeu. Provado: teste "§48 Verificar estado funciona com flag OFF".

**Global (§13):** `Settings.asaasEnabled=false` bloqueia CREATE e UPDATE_VALUE. Webhook/recovery seguem o contrato PAY-13. PAY-13a inalterado.

## 5. Grafo de locks (§14) — OnlinePayment → Sale → OnlinePaymentOperation

Confirmado (doc 172): as 16 escritas de OnlinePayment estão só em `payment.service.ts`; initiate = Sale→OP (rows provider-NULL só), webhook = OP→Sale (ACTIVE), sale-edits/cancel = Sale só, recovery = OP só. O sync PAY-13b1 usa **OnlinePayment → Sale → OnlinePaymentOperation** em claim e finalize; a operation é sempre travada por último. **Zero inversão remanescente** (nenhuma mudança incidental introduziu `Sale → OnlinePayment` em path ACTIVE). PAY-13a **byte-identical**: o diff de `payment.service.ts` toca só o ramo ACTIVE do initiate (include + guard de operação aberta + imports); `recoverOrGateClaim`/`createProviderChargeForClaim`/`readCurrentPayableLocked`/classificador/`createAsaasPayment` **0 linhas**.

## 6. Fluxo (§15–§32)

`payment-operation.service.ts`:
- **claim TX1 (§15):** OnlinePayment FOR UPDATE → `readCurrentPayableLocked` (Sale) → elegibilidade (ACTIVE ∧ Sale ABERTA ∧ PIX ∧ status∈{PENDING,OVERDUE} ∧ value≠currentPayable) → 0 operação ativa → INSERT `CLAIMED, targetValue=currentPayable, createdById`. **Sem HTTP.** Corrida perdida no índice parcial (P2002) → `ChargeUpdatingError`.
- **advance/recovery (motor único):** CLAIMED → GET-first; se provider já no alvo → 0 PUT → QR+finalize; se não elegível → registra fato + FAILED_DEFINITE (conhecido) / RECONCILE_REQUIRED (desconhecido); se precisa PUT e `allowMutation` → autoriza. **Autorização durável (§22):** re-check do gate + `updateMany where state=CLAIMED → PROVIDER_CALL_AUTHORIZED, providerCallAuthorizedAt` **commit ANTES** do PUT.
- **PUT (§25):** só `value` (nunca dueDate/desc/billingType/customer), fora de TX, **exatamente 1** por operação (transição CLAIMED→AUTHORIZED é o único ponto de PUT). `updateAsaasPaymentValue` (novo helper).
- **verify (§26/§29):** resposta do PUT nunca é verdade → **GET** posterior; `value == targetValue` (Decimal exato) → segue; senão RECONCILE_REQUIRED.
- **QR hard gate (§30):** só após alvo verificado, `GET pixQrCode` fresco; QR anterior nunca reusado; falha de QR → **FINALIZATION_PENDING** (§31).
- **finalize atômico (§32):** OnlinePayment → Sale → operation; grava value + QR fresco + status **monotônico** + COMPLETED.

**Autorização (§16):** actions ADMIN-only (`requireRole("ADMIN")` no boundary, [payment-operations.ts](../../src/server/actions/payment-operations.ts)); OPERADOR negado no servidor (não só botão escondido).

## 7. Monotonicidade (§20) e primitiva compartilhada (§19)

`resolveMonotonicStatus(persisted, verified)`: rede SETTLED{RECEIVED,CONFIRMED} > OPEN{PENDING,OVERDUE}, REVERSED{REFUNDED} terminal; nunca rebaixa fato mais forte (nunca RECEIVED→PENDING; REFUNDED nunca apagado); OPEN↔OPEN lateral; downgrade/incerto → preserva + `regressed=true`. **Não** é ordem total inventada. Primitiva compartilhada = `normalizeProviderFact` (= `mapAsaasStatus`, o **mesmo** que o webhook usa → equivalência por construção) + `applyProviderFactMonotonic` (reconciliação local). **NÃO webhook sintético:** o recovery GET nunca conclui Sale — conclusão fica com PAY-13/`concludeSaleCore`. O núcleo DATA-006 do webhook **não** foi reescrito (0 risco de regressão PAY-13).

## 8. Exposição (§35/§37) — bloqueio por operação aberta

`isChargeExposable = !stale ∧ !hasOpenOperation` ([payable.ts](../../src/domain/payable.ts)). Aplicado em **todas** as superfícies:
- **initiate** ([payment.service.ts](../../src/server/services/payment.service.ts)): operação não-terminal → `ChargeUpdatingError` (CLAIMED/AUTHORIZED) ou `ChargeReconciliationRequiredError` (RECONCILE/FINALIZATION), **antes** de qualquer QR/link/create, **mesmo com value == currentPayable**.
- **public status route:** `updating:boolean` (só existência; nunca id/erro/detalhe do provedor).
- **PaymentClient:** `updating` → retira QR, "Atualizando cobrança…", auto-recarrega quando a operação termina.
- **admin model (sale detail):** `ChargeSyncPanel` (estado da operação + ações).

## 9. UX admin (§38/§39)

`ChargeSyncPanel`: stale elegível → "Cobrança desatualizada" + **[Atualizar cobrança]** (ADMIN); CLAIMED/AUTHORIZED → "Atualizando cobrança…" (sem botão); RECONCILE_REQUIRED/FINALIZATION_PENDING → "Cobrança requer verificação" + **[Verificar estado]** (ADMIN, GET-only, **funciona com flag OFF**). OPERADOR vê o estado sem botão mutativo.

## 10. Failure matrix + races + recovery — provados (23 testes de integração, Asaas mockado)

`tests/integration/pay-13b1-update-value.test.ts` (23) — provider mockado stateful, Prisma real (staging):

| Cenário | Resultado provado |
|---|---|
| happy (100→70) | 1 PUT · verify 70 · QR fresco · OnlinePayment.value=70 · COMPLETED |
| GET-first já no alvo | 0 PUT · COMPLETED |
| GET-first RECEIVED | 0 PUT · FAILED_DEFINITE · fato aplicado |
| GET-first status desconhecido | RECONCILE_REQUIRED (não FAILED_DEFINITE genérico) |
| PUT 5xx não aplicou | RECONCILE_REQUIRED · sem 2º PUT · local intocado |
| PUT 5xx **aplicou** | GET verifica alvo → COMPLETED (resposta do PUT não é verdade) |
| PUT ok mas value antigo | RECONCILE_REQUIRED · sem retry |
| verify GET falha | RECONCILE_REQUIRED |
| QR falha | FINALIZATION_PENDING → recovery GET-QR → COMPLETED (sem novo PUT) |
| recovery AUTHORIZED (crash pós-authorize) | GET-only · provider no alvo → COMPLETED · 0 PUT |
| recovery AUTHORIZED value antigo | RECONCILE_REQUIRED · 0 PUT |
| webhook RECEIVED durante sync | op RECONCILE_REQUIRED · value NÃO sobrescrito · RECEIVED preservado |
| claim concorrente ×2 | 1 ativa · perdedor CHARGE_UPDATING |
| updateStaleCharge concorrente ×3 | ≤1 PUT · 1 ativa |
| flag OFF / global OFF | claim negado (PaymentUpdateDisabledError) |
| flag flips após CLAIMED | advance NÃO autoriza PUT (fica CLAIMED) |
| Verificar estado flag OFF | GET-only finaliza · 0 PUT |
| exposição por op aberta (value==payable) | initiate → CHARGE_RECONCILIATION_REQUIRED |
| Sale CANCELADA / #80 OVERDUE+CANCELADA / value já igual | não elegível |
| OVERDUE stale | elegível · sincroniza (paridade PENDING) |

**§51 propriedade correta:** *at-most-one provider PUT authorization per operation* + *no blind retry after ambiguity* (não "exactly-once", que o HTTP externo não fornece). **§34 return-to-old-value / §22 Sale changed:** cobertos pelo invariante de exposição (operação não-terminal bloqueia QR independente de value==value) — teste "exposição por op aberta".

## 11. Regressões (§53–§56) e gates (§58/§59)

- **PAY-13a byte-identical** (§53): diff só no ramo ACTIVE do initiate; create/recovery/classifier 0 linhas.
- **PAY-13 / PAY-13b1a** (§54): PENDING/OVERDUE stale seguem bloqueados; suíte pay-13 verde (mismatch, under-review, stale).
- **PAY-12a** (§55): cancelamento canônico verde; Sale CANCELADA nunca elegível a UPDATE_VALUE.
- **#80** (§56): OVERDUE + Sale CANCELADA → update eligible = false (read-only prod inalterado).

| Gate | Resultado |
|---|---|
| targeted PAY-13b1 | **23 / 23** |
| full integration | **472 / 472** (57 arquivos; era 449/56) |
| unit | **170 / 170** (15 arquivos; +15 novos payment-operation) |
| components | 46 / 46 |
| security | 189 / 189 |
| expected fails / waiver | 0 / 0 |
| tsc / lint | **0 / 0** |
| npm audit (all) / (omit dev) | **0 / 0** · next 15.5.24 / sharp 0.35.4 / js-yaml 4.3.2 |

## 12. Sandbox residual (§57)

Sem chave sandbox válida (`ASAAS_API_KEY=STAGING_SANDBOX_PLACEHOLDER`). **Zero chamada real ao Asaas** — todos os provider tests mockados. **Risco residual:** contrato de erro do PUT, do GET de verificação e do QR **não validado externamente por sandbox** → os classificadores HTTP permanecem **conservadores** (qualquer falha pós-envio = RECONCILE_REQUIRED; `FAILED_DEFINITE` só antes do envio). A validação end-to-end com o provedor real fica para o RC/deploy quando houver chave.

## 13. Browser (§60/§61) — staging

Dev server staging (`scripts/dev-staging.mjs`, porta 3100, `.env.staging` + `PAYMENT_UPDATE_VALUE_ENABLED=true`) subiu **sem erros de compilação**; rotas alteradas servem: `/login` 200, `/vendas/<id>` 307→login (auth gate), status route retorna o shape seguro (`{ok:false}`) sem vazar internals. **Rollout §61:** o server sobe com o schema59 aplicado e o flag ligável por ambiente — criação normal (PAY-13a) intacta, journal vazio, guards/recovery funcionais. Observação: a renderização por estado do `ChargeSyncPanel`/PaymentClient é coberta pelos 23 testes de integração (que exercem o mesmo serviço/guard que a UI chama) e pelos componentes type-checked; screenshots autenticados por estado ficaram limitados nesta harness local pela precedência de `.env.local` (DATABASE_URL) do Next e pelo cookie de sessão httpOnly — **residual de validação visual, não de lógica**.

## 14. Rollback (§62) — caracterização

- **A (schema59 + 0 operações):** app rollback para `e4ed398` **seguro** (schema59 aditivo). Reverse DDL provado limpo em staging (DROP TABLE + DROP TYPE ok; OnlinePayment/Sale intocadas; rolled back).
- **B (só operações COMPLETED/FAILED_DEFINITE):** runtime antigo **compatível** para o comportamento (operações terminais não afetam exposição; `OnlinePayment.value` já é o valor final sincronizado). **Não presumir** o drop do banco: exige `nonterminal count = 0` e estado provedor-local reconciliado antes de considerar rollback de schema seguro (o drop perde o histórico de auditoria).
- **C (qualquer operação não-terminal):** `e4ed398` **NÃO é fallback cego** (não conhece o journal → exporia por value só). Recovery: `PAYMENT_UPDATE_VALUE_ENABLED=false` (desliga só o sync) → preservar schema59/runtime → reconciliar GET-only → forward-fix. Nunca `asaasEnabled=false` obrigatório se a criação normal segue segura.

## 15. Arquivos

Runtime (10): `prisma/schema.prisma` (+1 model/2 enums/2 relations), `src/domain/payment-operation.ts` (novo), `src/domain/payable.ts` (isChargeExposable), `src/server/services/asaas.service.ts` (updateAsaasPaymentValue), `src/server/services/payment-operation.service.ts` (novo), `src/server/services/payment.service.ts` (guard de exposição), `src/server/actions/payment-operations.ts` (novo), `src/app/(app)/vendas/[id]/page.tsx`, `src/components/sales/ChargeSyncPanel.tsx` (novo), `src/app/api/public/payments/by-id/[paymentId]/status/route.ts`, `src/components/public/checkout/PaymentClient.tsx`. Migration (1): `20260910171744_schema59_online_payment_operation`. Testes (2): `src/domain/payment-operation.test.ts`, `tests/integration/pay-13b1-update-value.test.ts`. Harness (2): `scripts/dev-staging.mjs`, `.claude/launch.json`.

## 16. Veredito

**PAY-13b1 = IMPLEMENTED IN STAGING.** schema59 aditivo aplicado em staging (58→59), journal `OnlinePaymentOperation` (UPDATE_VALUE-only), gate composto dedicado, fluxo claim/GET-first/authorize/PUT/verify/QR/finalize na ordem canônica OnlinePayment→Sale→operation, 1 PUT/operação, exposição bloqueada por operação aberta, monotonicidade e primitiva compartilhada, recovery por estado, admin "Atualizar cobrança"/"Verificar estado". Gates verdes (23 targeted, 472 integration, 170 unit, 46 comp, 189 sec, tsc/lint 0, audit 0/0). PAY-13a byte-identical; PAY-13/13b1a/12a/#80 preservados. Produção read-only, 0 mutação, canário 0, sem tabela journal em prod. Provider **não validado por sandbox** → classificadores conservadores.

**Próximo GO recomendado:** "PAY-13b1 RC BUILD (schema59)" — artefato com a migration schema59, runtime UPDATE_VALUE e `PAYMENT_UPDATE_VALUE_ENABLED` **default false**; congelar e revisar; deploy só com GO (blackout por ser migration; flag false no deploy → validar → flip). **Antes**, se surgir cobrança online natural, adjudicar o canário PAY-13a. **PARAR. Não construir RC. Não deployar produção. Não implementar PAY-13b2. Não implementar refund.**
