# 174 — PAY-13b1.1 · Hardening final: recovery de FINALIZATION_PENDING + semântica do kill switch (STAGING)

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Produção (read-only):** runtime `e4ed398`, schema **58** · **Base:** doc [173](173-PAY-13B1-SCHEMA59-STAGING-IMPLEMENTATION.md) (schema59 em staging) · **Escopo:** endurecer o recovery e o kill switch. **Sem RC · sem deploy · sem Asaas produção · sem PAY-13b2/refund.** **Schema delta adicional = 0** (nenhuma migration nova).

## 1. Dois defeitos corrigidos

### (a) FINALIZATION_PENDING confiava no status verificado ANTES (§1–§4)

O doc 173 recuperava `FINALIZATION_PENDING` com **GET QR only + finalize**, confiando no `providerStatusVerified` gravado no momento em que o QR falhou. **Insuficiente:** entre a verificação e o recovery o cliente pode ter pago (provedor → RECEIVED), sido estornado (REFUNDED), ou o alvo ter divergido. Confiar no status antigo poderia **expor um QR de cobrança já paga/estornada** ou finalizar com valor errado.

**Correção:** o recovery de `FINALIZATION_PENDING` passa a percorrer o **mesmo caminho fresco** de `PROVIDER_CALL_AUTHORIZED`/`RECONCILE_REQUIRED` — `verifyViaGet`:
```
GET payment → normaliza/reconcilia o fato ATUAL (monotônico) → avalia status+value ATUAIS →
  se PENDING/OVERDUE ∧ value==target → GET QR fresco → finalize atômico → COMPLETED
  se RECEIVED/CONFIRMED/REFUNDED/CANCELLED/FAILED → aplica fato (não rebaixa) → RECONCILE_REQUIRED, 0 QR novo
  se value ≠ target (alvo divergiu) → RECONCILE_REQUIRED
NUNCA PUT.
```
Diff: `payment-operation.service.ts` — o `case "FINALIZATION_PENDING"` deixa de chamar `verifyQrAndFinalize` com o status armazenado e passa a cair no `verifyViaGet` (mesma cláusula de AUTHORIZED/RECONCILE_REQUIRED).

### (b) Sem re-checagem do gate na janela authorize→PUT (§5)

O doc 173 checava o gate composto **antes** de commitar `PROVIDER_CALL_AUTHORIZED`, mas **não** entre o commit e o dispatch do PUT. Se o flag/global desligasse nessa janela, o PUT seria enviado assim mesmo.

**Correção:** re-checagem do gate composto **imediatamente após** o commit de `PROVIDER_CALL_AUTHORIZED` e **antes** do PUT. Se desligou → **PUT = 0**, estado **permanece `PROVIDER_CALL_AUTHORIZED`** (autorização durável já ocorreu; **nunca** volta a CLAIMED/FAILED_DEFINITE); próximo passo é recovery GET-only (fail-closed/recuperável). Diff: bloco `gateBeforePut` no ramo CLAIMED.

## 2. Semântica do kill switch (§6/§7/§8) — auditada

**Auditoria de call-sites do gate** (`assertMutationAllowed` / `isUpdateValueMutationAllowed`): existem **exatamente 3** — `claimUpdateValueOperation` (criar operação) e o ramo CLAIMED de `advanceOperation` (pré-autorização + a nova re-checagem pré-PUT). **Nenhuma** rota GET-only de recovery (`verifyViaGet`, `verifyQrAndFinalize`, `finalizeOperation`, `applyProviderFactMonotonic`) chama o gate. Logo, por construção:

| Com o gate (flag OU global) **desligado** | Bloqueado? |
|---|---|
| novo claim UPDATE_VALUE | **SIM** |
| autorizar novo PUT | **SIM** |
| GET payment (recovery) | não |
| GET QR quando apropriado | não |
| reconciliação de fato do provedor | não |
| finalize local seguro | não |
| webhook | não (contrato PAY-13 inalterado) |

**§7 global `asaasEnabled=false`:** idêntico — bloqueia CREATE/UPDATE/PUT novos; recovery GET-only de operação existente continua possível; webhook intocado.

## 3. Propriedade final de exposição de QR (§11)

QR/link é utilizável **somente se**: `nenhuma operação não-terminal` ∧ `não stale-by-value` ∧ `estado financeiro do provedor permite pagamento`. A 3ª cláusula é **garantida no boundary de finalize/recovery**: uma operação só chega a `COMPLETED` (gravando QR fresco pagável) quando o GET fresco prova provedor **PENDING/OVERDUE no alvo**; qualquer estado não-pagável (RECEIVED/REFUNDED/…) ou valor divergente ⇒ `RECONCILE_REQUIRED` (operação não-terminal → bloqueia exposição) e **nenhum QR novo**. Não basta `OnlinePayment.value == currentPayable`.

## 4. Testes (Asaas mockado; Prisma real staging)

`tests/integration/pay-13b1-update-value.test.ts` — **36** (23 do doc 173 + **13 hardening**):

| Novo teste | Prova |
|---|---|
| FINALIZATION_PENDING · provedor ainda PENDING@alvo | re-GET → COMPLETED, QR fresco, 0 PUT |
| §2 FINALIZATION_PENDING · provedor virou RECEIVED | RECONCILE_REQUIRED, 0 PUT, **QR não buscado**, RECEIVED preservado, QR antigo não trocado |
| §3 FINALIZATION_PENDING · REFUNDED | RECONCILE_REQUIRED, 0 PUT, REFUNDED preservado |
| §4 FINALIZATION_PENDING · alvo divergiu (100≠70) | RECONCILE_REQUIRED, 0 PUT, QR não buscado |
| §5 flag cai na janela authorize→PUT | **PUT=0**, estado permanece PROVIDER_CALL_AUTHORIZED |
| §6 AUTHORIZED + flag OFF | GET-only → COMPLETED, 0 PUT |
| §6 FINALIZATION_PENDING + flag OFF | fresh GET/finalize, 0 PUT |
| §7 RECONCILE_REQUIRED + global OFF | GET reconciliation → COMPLETED, 0 PUT |
| §7 FINALIZATION_PENDING + global OFF (provedor RECEIVED) | RECONCILE_REQUIRED, 0 PUT, RECEIVED preservado |
| §9 recovery ∥ RECEIVED webhook | sem deadlock, RECEIVED preservado, sem downgrade, 0 PUT, op RECONCILE_REQUIRED |
| §10 PENDING→RECEIVED (parity) | recovery aplica RECEIVED (upgrade) |
| §10 RECEIVED + GET stale PENDING | recovery **não** rebaixa (fica RECEIVED) |
| §10 REFUNDED + GET stale OPEN | recovery **não** apaga REFUNDED |

**§10 parity:** webhook e recovery-GET usam a mesma normalização (`mapAsaasStatus`) e as mesmas regras monotônicas (`resolveMonotonicStatus`) — um mesmo fato (RECEIVED/70) nunca produz duas interpretações incompatíveis; nenhum foi transformado no outro.

## 5. Regressões (§13) e gates (§14)

| Gate | Resultado |
|---|---|
| targeted PAY-13b1 | **36 / 36** |
| full integration | **485 / 485 (57 arquivos)** |
| unit | **170 / 170 (15 arquivos)** |
| components | 46 / 46 |
| security | 189 / 189 |
| expected fails / waiver | 0 / 0 |
| tsc / lint | **0 / 0** |
| npm audit (all / omit dev) | **0 / 0** |
| PAY-13 / PAY-13a / PAY-13b1a / PAY-12a / data-006 / data-007 | verdes (42/42 no subconjunto de pagamento) |

**Schema:** staging **59**, produção **58**, **migration delta adicional = 0**. **PAY-13a byte-identical** (nenhuma mudança em create/recovery). **Runtime delta:** só `payment-operation.service.ts` (recovery FINALIZATION_PENDING + re-check pré-PUT) + os testes.

## 6. Produção (§12) — read-only

Canário `OnlinePayment.createdAt >= 2026-09-09T17:35:52Z` = **0** (op_total 3) → **NATURAL CANARY = NÃO** → PAY-13a DEPLOYED / CANARY PENDING. runtime `e4ed398`, restarts 0. **Production mutations = 0.**

## 7. Veredito

**PAY-13b1 = FIXED IN STAGING / READY FOR RC.** Recovery de todos os estados não-terminais (incl. FINALIZATION_PENDING) re-consulta o provedor e reconcilia monotonicamente antes de qualquer QR/finalize; QR nunca exposto para cobrança paga/estornada/divergente; PUT jamais emitido em recovery; janela authorize→PUT re-checa o gate (PUT=0 se desligou); kill switch (flag/global) bloqueia só mutação nova, nunca recovery GET-only. 36 targeted + regressões verdes, tsc/lint/audit 0, schema staging 59 / prod 58 sem migration nova, PAY-13a byte-identical. Provider ainda **não validado por sandbox** (classificadores conservadores).

**Próximo GO recomendado:** "PAY-13b1 RC BUILD (schema59)" — artefato com a migration schema59 + runtime UPDATE_VALUE + `PAYMENT_UPDATE_VALUE_ENABLED` **default false**; congelar, revisar; deploy só com GO (blackout por migration; flag false no deploy → validar → flip). Se surgir cobrança online natural antes, adjudicar o canário PAY-13a. **PARAR. Não construir RC. Não deployar.**
