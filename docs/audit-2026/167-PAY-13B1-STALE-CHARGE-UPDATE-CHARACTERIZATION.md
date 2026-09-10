# 167 — PAY-13b1 · Sincronização de cobrança ACTIVE obsoleta (update-in-place) — CARACTERIZAÇÃO READ-ONLY

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Produção:** runtime `adafcc5`, schema 58 · **PAY-13a:** DEPLOYED / CANARY PENDING · **Runtime delta 0 · Schema delta 0 · Mutações em produção 0 · Nenhuma chamada ao Asaas.**

Divisão formal do PAY-13b:
- **PAY-13b1** = sincronização de cobrança ACTIVE obsoleta **usando o mesmo `asaasPaymentId`** (PUT value + refresh de QR). ← este GO.
- **PAY-13b2** = substituição/reemissão (nova tentativa) quando a cobrança **não pode/não deve** ser atualizada em lugar (DELETE, `PAYMENT_DELETED`, múltiplas tentativas, pagamento tardio da antiga, schema 1:N). ← separado, não caracterizado aqui.

## 1. Contrato stale atual (§1–§2) — por código + teste verde existente

`initiateSalePayment` (reuso de `OnlinePayment` ACTIVE, `payment.service.ts:302–365`), com `currentPayable = basePayable` da Sale AGORA:

| Situação | Guarda hoje | Resultado |
|---|---|---|
| RECEIVED/CONFIRMED + Sale ABERTA | `PaymentUnderReviewError` (409 `UNDER_REVIEW`) | em conferência; QR nunca exposto; 0 provider calls |
| **PENDING** + `value ≠ currentPayable` (stale) | `StaleChargeError` (409 `STALE_CHARGE`), **antes** de qualquer chamada | negado; QR antigo não exposto; 0 provider calls |
| PENDING + troca de billingType | `PUT billingType` + refetch QR | reidrata |
| **OVERDUE** + `value ≠ currentPayable` (stale) | **NENHUMA** (a guarda stale é `status === PENDING`) | **`return toInitiateResult(p)` → devolve a cobrança antiga: `value` obsoleto + `pixPayload`/`pixQrCodeBase64` antigos** |
| OVERDUE + matching | reuso | devolve a mesma cobrança (teste `pay-13` §"OVERDUE existente", GREEN) |

**Gap de caracterização (RED alvo do PAY-13b1):** hoje uma cobrança **OVERDUE ACTIVE obsoleta** é **exposta** (QR de 12 meses, valor antigo), enquanto a PENDING obsoleta é **bloqueada**. OVERDUE não é terminal (permanece pagável; `OVERDUE → RECEIVED` já observado, doc 148) → merece o mesmo cuidado da PENDING. Evidência: guarda `payment.service.ts:317` é PENDING-only; `toInitiateResult` (`:486`) retorna `pixPayload`/`pixQrCodeBase64`/`value`. (Uma sonda isolada em staging não completou por erro de fixture; a evidência autoritativa é o caminho de código + o teste verde de reuso OVERDUE.)

## 2. Estados elegíveis para `PUT /v3/payments/{id}` (§3) — docs oficiais (doc 154)

`PUT` de `value`/`dueDate` "only allowed for charges still awaiting payment or already overdue":

| Provider status | value/dueDate update | Nota |
|---|---|---|
| PENDING | **SIM** | aguardando pagamento |
| OVERDUE | **SIM** | vencida mas pagável (QR 12 meses) |
| RECEIVED | **NÃO** | já recebido → §4 |
| CONFIRMED | **NÃO** | já recebido → §4 |
| REFUNDED | **NÃO** (UNKNOWN) | terminal financeiro |
| CANCELLED/deleted | **NÃO** (UNKNOWN) | soft-deleted; `restore` reativa (PAY-13b2) |
| FAILED | **NÃO** (UNKNOWN) | terminal |

**Eligible billing types (§22):** apenas **PIX** no primeiro slice — o refresh de QR é o hard gate e é bem-definido só para PIX; CREDIT_CARD/BOLETO (sem QR Pix; fluxo de `invoiceUrl`/boleto distinto) ficam fora do PAY-13b1. Prod hoje: PIX 2, CREDIT_CARD 1, BOLETO 0.

## 3. Não atualizar recebimento (§4) — hard principle

RECEIVED/CONFIRMED **nunca** entram em update-in-place de valor. `provider received + Sale amount differs` continua sob PAY-13 (exceção `UNDER_REVIEW`/mismatch) / PAY-12 / DATA-030 — decisão humana, sem PUT.

## 4. Dados locais (§5) e adequação do schema58 (§6) — **schema59 required**

Campos hoje (`OnlinePayment`, schema58): `value`, `asaasPaymentId`, `status` (provedor), `pixPayload`/`pixQrCodeBase64`, `dueDate`, `initiationState` ∈ {CLAIMED, ACTIVE, FAILED_BEFORE_CREATE, RECONCILE_REQUIRED}, `initiationError`, `claimedAt`, `providerBoundAt`, `lastEventRaw`.

**Pode o schema58 representar honestamente um UPDATE de provedor em voo/ambíguo/verificado?** **NÃO.** `initiationState` descreve o ciclo de **criação** (claim → ACTIVE), não de **sincronização de valor**. Não há como marcar duravelmente: "PUT de valor despachado / ambíguo / verificado", nem o **valor-alvo** (`synchronizationTargetValue`) nem "QR refresh pendente". Reutilizar `RECONCILE_REQUIRED` (que significa "desfecho de criação ambíguo") para "update ambíguo" seria **semanticamente falso** — proibido pelo §6. Logo **PAY-13b1 requires schema59 = YES**.

**Menor estado adicional (S1, não implementar):** em `OnlinePayment` — `synchronizationState` (enum: NONE, UPDATE_PENDING, UPDATE_AMBIGUOUS, VERIFIED_QR_PENDING), `synchronizationTargetValue Decimal?`, `synchronizationStartedAt DateTime?`, `synchronizationError String?`. (Comparação de opções no §11.)

## 5. UX recomendada (§8)

| Opção | Correção | Recuperabilidade | Clareza | Falha externa | Complexidade |
|---|---|---|---|---|---|
| A. sync automático após edição | acopla edição a HTTP externo (proibido §7) | ruim | baixa | ruim | média |
| **B. botão "Atualizar cobrança"** | edição local commita; cobrança fica stale (já é o hoje p/ PENDING); sync explícito e recuperável | **alta** | **alta** | isolada | média |
| C. sync em background/outbox | ok | alta | média (operador não vê na hora) | boa | alta |
| D. congelar edição de Sale enquanto há cobrança | seguro mas rígido | alta | baixa (bloqueia operação) | boa | baixa |

**Recomendada: B** (edit local first + sincronização explícita/recuperável), alinhada à preferência inicial. Não manter transação de banco aberta durante o PUT (§7): a edição de item commita local; o QR fica seguro-stale; o sync é uma operação separada.

## 6. Fluxo de sincronização (§9–§18) — desenho conceitual, não implementar

```
targetValue = currentPayable (relido sob lock da Sale)
 └─ claim durável de sync (schema59): synchronizationState=UPDATE_PENDING, synchronizationTargetValue=target   [TX, sem HTTP]
 └─ GET /v3/payments/{id}                                        (§10 GET-first)
     ├─ provider.value == target → PUT adicional = 0            (PUT anterior já aplicado; local perdeu finalize)
     └─ provider.value != target & status∈{PENDING,OVERDUE} → PUT /v3/payments/{id} {value: target}   [fora de TX]
         ├─ 2xx        → GET verify (provider.value == target?)  (§11 nunca confiar só no HTTP)
         ├─ timeout/reset/5xx → UPDATE_AMBIGUOUS (§14): NÃO assumir aplicado nem não-aplicado → reconciliação; QR bloqueado
         └─ 4xx estruturado → falha definida (não elegível/estado mudou)
 └─ GET /v3/payments/{id}/pixQrCode  (§12 QR hard gate: QR antigo = NOT SAFE; só expõe após verificar)
 └─ finalize local (TX): reler currentPayable; se ainda == target → grava value/QR, synchronizationState=NONE; se mudou (§17) → continua stale, sem novo PUT automático
```

- **GET-first (§10):** se o provedor já está em `target`, `PUT adicional = 0` → segue para verificação/QR/finalize (cobre "PUT anterior ok, finalize local perdido").
- **Provider success + local failure (§13):** o app cai depois do PUT 100→70 e antes de gravar value/QR. **Necessário:** Sale segue protegida por PAY-13; QR antigo não exposto; próximo recovery GET descobre `provider=70`; **sem 2º PUT**; QR fresco recuperado; finalize completa. **Como o sistema sabe que precisa de recovery:** só se o estado de sync for durável (`UPDATE_PENDING`/`UPDATE_AMBIGUOUS` + `synchronizationTargetValue`) — schema58 **não** consegue → confirma schema59.
- **PUT ambíguo (§14) / GET após ambíguo (§15):** GET=target → finalizar; GET=old → repetir PUT **só** se houver garantia de que o PUT anterior nunca será aplicado tardiamente. Asaas **não** tem chave de idempotência e a doc não garante isso → **fail closed** (permanece AMBIGUOUS até resolução humana/verificação), QR bloqueado.
- **Webhook × update (§16):** pagamento pode ocorrer no valor antigo ou novo; webhook antes/depois do finalize. Em todos, o fato do provedor é preservado e **conclusão da Sale com valor errado é impossível** — **PAY-13 é a última barreira** (RECEIVED/CONFIRMED só conclui se `localChargeAmount == currentPayable`).
- **Sale edit × update (§17):** `target=70 ‖ Sale muda 70→90`. O finalize **relê `currentPayable`**; se virou 90, a cobrança continua stale (não conclui em 70). **Não encadear** outro PUT automaticamente — política explícita.
- **Concurrent sync (§18):** `sync A ‖ sync B` precisa de **claim durável de sync** (semelhante ao PAY-13a) para garantir `provider PUT count` sem contradição e sem corrida de QR. Sem isso, 2 PUTs concorrentes = risco.
- **Initiate durante sync (§19):** enquanto o sync está em voo, `initiate` deve retornar `CHARGE_UPDATING` (novo código, análogo a `CHARGE_CREATING`) e **nunca** o QR antigo.
- **dueDate (§21):** **VALUE ONLY** no primeiro slice (nenhum dead-end concreto de dueDate observado; TTL atual 1 h gera OVERDUE, mas o QR Pix segue pagável 12 meses).

## 7. Webhook após stale (§20)

`cobrança 100 / Sale 70 / cliente paga antes do sync`: PAY-13 preserva o fato (RECEIVED/paidAt), **não** conclui a Sale, gera exceção de reconciliação. **Neste estado o update-in-place torna-se proibido** (já houve recebimento) → cai em PAY-13/PAY-12/DATA-030, nunca PUT.

## 8. Fronteiras

- **PAY-13 protection:** intocada e reforçada (última barreira). **PAY-13a impact:** 0 (nada em `initiate`/claim/recovery/classifier/kill switch muda nesta caracterização).
- **#80 (§25):** OVERDUE + Sale CANCELADA → **excluída** dos candidatos PAY-13b1 (o guard exige Sale não-CANCELADA + reuso ACTIVE); é semântica PAY-10/PAY-12/PAY-13b2. Confirmado: PAY-13b1 **não** a classificaria como sincronizável.
- **PAY-13b2 boundary:** replacement/reissue (DELETE, `PAYMENT_DELETED`, múltiplas tentativas, pagamento tardio da antiga, schema 1:N) — não implementar, não caracterizar aqui.
- **NÃO transformar Sale→OnlinePayment em 1:N** (isso é PAY-13b2).

## 9. Produção (§30) — read-only

3 `OnlinePayment`: #37 RECEIVED PIX (CONCLUIDA, matching), #104 RECEIVED PIX (CONCLUIDA, matching), #80 OVERDUE cartão (CANCELADA — excluída). **Candidatos PAY-13b1 (Sale não-CANCELADA): active_pending_matching 0 · active_pending_stale 0 · active_overdue_matching 0 · active_overdue_stale 0 · received_mismatch_open 0.** Nenhuma cobrança obsoleta hoje → PAY-13b1 é **preventivo/forward-looking**. Billing: PIX 2, CREDIT_CARD 1, BOLETO 0. Canário 0, runtime adafcc5/58, restarts 0.

## 10. Opções de schema (§27–§28)

| | S0 (schema58) | S1 (4 colunas em OnlinePayment) | S2 (tabela genérica de operação externa) |
|---|---|---|---|
| Representa update durável | **NÃO** (semântica falsa) | SIM | SIM |
| Escopo | — | específico p/ update | `OnlinePaymentOperation {type: CREATE\|UPDATE\|DELETE\|REFUND, targetValue, state, startedAt, error, externalRef}` |
| Reuso PAY-13b2 (DELETE/reissue) | — | não | **SIM** |
| Reuso PAY-12 (REFUND ledger) | — | não | **SIM** (o "refund-reconciliation primitive" aberto do PAY-12) |
| Custo | 0 | baixo (migration aditiva) | médio (tabela + FKs + leitores) |
| Risco | inválido | primitiva descartável se PAY-13b2/PAY-12 pedirem outra | precisa de design antes |

**Nota (§28):** antes de criar a primitiva específica S1, avaliar S2 — uma operação externa durável genérica atenderia PAY-13b1 (UPDATE), PAY-13b2 (DELETE/reissue) **e** o ledger de devolução do PAY-12 (REFUND), evitando um schema descartável. Registrar, sem aumentar escopo automaticamente.

## 11. Adjudicação (§31)

**PAY-13b1 = SCHEMA59 REQUIRED.** Não é runtime-only: o UPDATE de provedor em voo/ambíguo e o valor-alvo não são representáveis duravelmente no schema58 sem abuso semântico do `initiationState`. Não está bloqueado por semântica do provedor: `PUT value` em PENDING/OVERDUE é documentado e suportado para PIX; a incerteza (sem idempotência) é tratável fail-closed como no PAY-13a.

- runtime delta = 0 · schema delta = 0 · production mutations = 0 · nenhuma chamada ao Asaas.
- **PAY-13a natural canary available** = NO (op desde enable 0; total 3). **PAY-13a status** = DEPLOYED / CANARY PENDING.

**Recommended next GO:** "PAY-13b1 DESIGN — schema59 (avaliar S1 vs S2 genérica) + fluxo sync durável PIX-only (GET-first, PUT value, verify, QR-refresh hard gate, fail-closed ambíguo, claim de sync, `CHARGE_UPDATING`)", read-only/design (sem migration). **Antes disso**, um slice mínimo runtime-only opcional poderia **bloquear a exposição de OVERDUE stale** (mesmo `StaleChargeError` da PENDING) — fecha o gap imediato sem schema; a decidir com o PO. **PARAR.**
