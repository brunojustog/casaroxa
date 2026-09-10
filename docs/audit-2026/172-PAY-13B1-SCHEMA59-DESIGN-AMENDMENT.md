# 172 — PAY-13b1 · schema59 — DESIGN AMENDMENT (feature isolation + lock graph real) — final pre-implementation gate

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Produção:** runtime `e4ed398`, schema **58** (verificado read-only) · **Base:** [171-PAY-13B1-SCHEMA59-DESIGN.md](171-PAY-13B1-SCHEMA59-DESIGN.md) (`f8dceab`) · **MODO: DESIGN / CODE READ-ONLY** — runtime delta 0, schema delta 0, migration 0, mutação em produção 0, chamadas Asaas 0. **Nada implementado.**

Este doc emenda o 171 em dois pontos que exigiam prova no código real: (1) o **feature gate** do `UPDATE_VALUE` (171 §18 recomendou reutilizar `asaasEnabled` — **corrigido aqui**), e (2) o **grafo de locks real** (171 afirmou consistência OnlinePayment→Sale — **validado aqui contra o código, com a nuance que faltava**). Tudo o mais do 171 permanece.

## 1. Feature gate — CORREÇÃO do 171 §18

**Rejeitado:** usar `Settings.asaasEnabled` como gate único do `UPDATE_VALUE`. Esse campo é o **kill switch global do Asaas** e hoje gateia a **criação** (`assertInitiationEnabled`, [payment.service.ts:98](../../src/server/services/payment.service.ts#L98) — `settings?.asaasEnabled !== true` lança em initiate/deposit/raffle). Se `UPDATE_VALUE` dependesse só dele, seria impossível ter **create enabled + update disabled** ao mesmo tempo — exatamente o que o rollout exige.

**Adotado — gate dedicado `PAYMENT_UPDATE_VALUE_ENABLED`:**
- **environment feature flag** (não coluna de Settings) — evita migration de Settings só para rollout; alinhado ao padrão `process.env.X === "..."` já usado no repo ([instrumentation.ts:19](../../src/instrumentation.ts#L19), [prisma.ts:12](../../src/lib/prisma.ts#L12)).
- **default = false. Hard rule: flag ausente/≠"true" → disabled. Nunca default true.** Leitura: `process.env.PAYMENT_UPDATE_VALUE_ENABLED === "true"` (igualdade estrita, espelhando `assertInitiationEnabled`).

**Composição (novo `assertUpdateValueEnabled`):** `UPDATE_VALUE` permitido **sse**
```
Settings.asaasEnabled === true   (global ligado)
AND process.env.PAYMENT_UPDATE_VALUE_ENABLED === "true"   (feature ligada)
```
- global false ⇒ update **denied** (e create também — kill switch).
- feature false ⇒ update **denied**, mas **create (PAY-13a) continua permitida** quando `asaasEnabled === true` (o gate de create não lê a flag nova).
- A checagem é feita no claim TX1 do sync (antes de qualquer I/O), não no editor de itens.

## 2. Semântica de deploy (§3) e emergência (§4)

Rollout desacoplado:
```
1. deploy schema59 (migration aditiva)  +  runtime
   com PAYMENT_UPDATE_VALUE_ENABLED ausente (=false)
2. validar: migrations aplicadas · runtime · journal vazio · exposure guards · checkout PAY-13a normal (create) intacto
3. só então: PAYMENT_UPDATE_VALUE_ENABLED=true
```
Nunca desligar pagamentos normais (`asaasEnabled=false`) só para ativar/desativar o PAY-13b1 — é para isso que existe a flag dedicada.

**Emergência global preservada:** `Settings.asaasEnabled=false` continua o mecanismo mais forte (CREATE **e** UPDATE_VALUE negados). Webhook e reconciliação GET-only seguem a política do 171/PAY-13 (preservam fatos/recovery) e **não** são desligados cegamente pelo kill switch — o kill switch barra POST/PUT mutativos, não a preservação de fato/recovery por GET.

## 3. Grafo de locks REAL (§5) — levantado do código, não inferido por nome

Sweep completo (read-only): **todas as 16 escritas em `OnlinePayment` estão em `payment.service.ts`**; nenhum outro arquivo escreve OnlinePayment; `lockSaleForUpdate`/`readCurrentPayableLocked` só são chamados em `sales.service.ts` e `payment.service.ts`. Primitiva única do lock de Sale = `lockSaleForUpdate` ([sales.service.ts:407](../../src/server/services/sales.service.ts#L407) — `SELECT "id" FROM "Sale" WHERE "id" = … FOR UPDATE`), embrulhada por `readCurrentPayableLocked` ([sales.service.ts:418](../../src/server/services/sales.service.ts#L418)).

| Caminho | Locks (ordem real) | Linhas | Rows de OnlinePayment tocadas |
|---|---|---|---|
| **PAY-13a initiate TX1** | **Sale FOR UPDATE → OnlinePayment** (row) | Sale [424](../../src/server/services/payment.service.ts#L424); OP `findUnique`[433]/`update`[441]/`create`[459] | **só absent ou `FAILED_BEFORE_CREATE`** (asaasPaymentId NULL). Se row existe e ≠ FAILED_BEFORE_CREATE, **retorna antes de travar a OP** ([437]) |
| **PAY-13a recovery/bind/reconcile** | **OnlinePayment só** (sem Sale) | `updateMany`/`update` [546][554][584][638][651][657] | a própria claim; sem lock de Sale |
| **PAY-13 webhook** | **OnlinePayment (claim) → Sale FOR UPDATE** | OP `findUnique`[1118]/`updateMany`[1136]; Sale `readCurrentPayableLocked`[1185] | **ACTIVE / asaasPaymentId setado** (match por `where:{asaasPaymentId}`) |
| **PAY-10 late-payment** | idem webhook (é o mesmo TX; `concludeSaleCore` devolve `concluded=false` p/ Sale não-ABERTA) | dentro de [1178–1201] | idem webhook |
| **Sale item edit** (add/remove/update item) | **Sale FOR UPDATE só** (ou `ensureEditable` no add) | [550][591]; addItem usa `ensureEditable`[495] | **nenhuma** (não toca OnlinePayment) |
| **discount / coupon edit** | **Sale FOR UPDATE só** (mesmo caminho de payable via `readPayableState`/`recomputeSaleTotals`) | — | nenhuma |
| **addSalePayment / removeSalePayment** | **Sale FOR UPDATE só** | [626][677] | nenhuma |
| **cancelSale / cancelSaleCore** | **Sale (row lock via `updateMany` claim, DATA-010A) só** + stock/loyalty/orderRequest | claim [1013]; sem `lockSaleForUpdate`; sem OnlinePayment | **nenhuma** |
| **OrderRequest lifecycle** (W3 CANCELADA → `cancelSaleCore`) | via cancelSaleCore (Sale row lock) | — | nenhuma |

**Transações:** todos os writes acima rodam dentro de `prisma.$transaction`; **nenhum I/O externo dentro da TX** (PAY-13a e webhook explicitamente comentam isso). Sale item/payment edits: um único `$transaction` por operação.

## 4. Validação da afirmação do 171 (§7) — com a nuance que faltava

O 171 afirmou "operação sobre OnlinePayment existente = **OnlinePayment → Sale**, consistente com webhook; initiate não tranca OP existente". **Contra o código, isso está correto — mas a formulação era imprecisa:**

- initiate **é** `Sale → OnlinePayment` (trava Sale primeiro, [424]), e **trava sim** uma OP existente no retry ([441]) — **porém só quando a row é `FAILED_BEFORE_CREATE`** (asaasPaymentId NULL). Se a row está ACTIVE/ambígua, initiate **retorna em [437] antes de tocar a OP**.
- webhook e o sync PAY-13b1 operam em rows **ACTIVE** (asaasPaymentId setado).

**Prova de ausência de inversão** entre initiate (`Sale→OP`) e webhook/sync (`OP→Sale`), apesar de `OnlinePayment.saleId @unique` (≤1 OP por Sale, logo é sempre a MESMA row):
> Um ciclo A-B/B-A exige que initiate **trave** a OP que o webhook/sync segura, e vice-versa. Mas initiate só adquire o lock de row da OP quando ela é **absent ou FAILED_BEFORE_CREATE (provider NULL)**; webhook/sync só seguram a OP quando ela é **ACTIVE (provider setado)**. Os predicados de estado são **disjuntos** → initiate nunca espera pela row que o webhook/sync segura → **sem ciclo**. Confirmado: nenhum caminho existente faz `Sale → OnlinePayment` sobre uma row ACTIVE.

Logo a decisão do 171 **não muda**: a ordem canônica do PAY-13b1 é **OnlinePayment → Sale** (alinhada ao webhook, o caminho que toca rows ACTIVE).

## 5. Ordem canônica (§8) e posição do lock de operation (§9)

**Ordem canônica completa do PAY-13b1:**
```
OnlinePayment (FOR UPDATE)  →  Sale (FOR UPDATE, readCurrentPayableLocked)  →  OnlinePaymentOperation
```
- Alinha-se ao caminho produtivo estabilizado (webhook `OP→Sale`); **PAY-13a permanece BYTE-IDENTICAL** (§6 do GO) — não alteramos initiate/webhook para acomodar schema59.
- `OnlinePaymentOperation` é **sempre travada por último** (é filha da OnlinePayment; só o sync a toca). O claim faz INSERT (não trava row existente); o finalize faz UPDATE da operation por id **depois** de já segurar OnlinePayment+Sale. Como **nenhum outro caminho** toca OnlinePaymentOperation, não há como surgir a inversão temida (`operation→payment→sale` num caminho e `sale→payment→operation` noutro): a operation nunca é o **primeiro** lock de ninguém.
- **Inversão remanescente = NENHUMA.** cancelSale segura Sale mas nunca quer OP; sale-edits seguram Sale só; recovery segura OP só. Nenhum ciclo com o sync.

## 6. Claim TX (§10) — ordem final

```
$transaction:
  lock OnlinePayment (FOR UPDATE por id/saleId)         // 1º
  readCurrentPayableLocked(tx, saleId)  // Sale FOR UPDATE + relê itens/cupom → currentPayable   // 2º
  reler OnlinePayment (estado/valor/status/provider)
  assertUpdateValueEnabled(settings)    // asaasEnabled === true AND env flag === "true"
  eligibility: ACTIVE ∧ Sale≠CANCELADA ∧ PIX ∧ status∈{PENDING,OVERDUE} ∧ value≠currentPayable
  garantir 0 operação ativa (índice parcial + checagem)
  INSERT OnlinePaymentOperation { type=UPDATE_VALUE, state=CLAIMED, targetValue=currentPayable, createdById }
  commit
  // NENHUM HTTP na TX
```

## 7. Finalize TX (§11) — mesma ordem, sem inversão

```
$transaction:
  lock OnlinePayment → readCurrentPayableLocked(Sale) → lock operation (UPDATE por id)   // OP → Sale → operation
  atomicamente:
    OnlinePayment.value = valor verificado por GET
    OnlinePayment.pixQrCode* = QR fresco (hard gate §16)
    OnlinePayment.status = status verificado, aplicado por MONOTONICIDADE (§8 abaixo) — nunca regride fato persistido
    operation.state = COMPLETED (+ verifiedAt/completedAt/providerValueVerified)
  commit
```

## 8. Webhook × finalize (§12) e monotonicidade de status (§13)

**Serialização:** webhook e finalize adquirem **OnlinePayment antes de Sale** (ordem idêntica) → **sem deadlock** (sem inversão) e um serializa o outro na row da OnlinePayment. Portanto não correm sobre a mesma OnlinePayment/Sale simultaneamente.

**Ausência de regressão / conclusão em valor errado:** o finalize **relê** a OnlinePayment sob lock (vê o que o webhook já gravou) e aplica status por **precedência**, nunca cegamente. **PAY-13 continua a última barreira** de conclusão (o finalize do sync **não conclui Sale**; conclusão só via webhook/`concludeSaleCore`, idempotente por DATA-006/DATA-007).

**Regra de monotonicidade (formalizada — o sistema só tinha `mapAsaasStatus`, tradução, [payment.service.ts:1111]):** rede de força do fato financeiro (não uma ordem linear ingênua):
```
SETTLED      = { RECEIVED, CONFIRMED }        (positivo forte)
REVERSED     = { REFUNDED, CHARGEBACK, ... }  (reversão terminal — nunca apagada por dado antigo)
OPEN         = { PENDING, OVERDUE }           (fraco; OVERDUE e PENDING são ambos "em aberto", sem um dominar o outro)
```
Regra do finalize/apply: **só grava o status verificado se ele NÃO rebaixar um fato persistido mais forte.**
- persisted ∈ SETTLED ∧ verified ∈ OPEN → **preserva SETTLED** + exceção de reconciliação (o GET era stale). Nunca `RECEIVED → PENDING/OVERDUE`.
- persisted ∈ REVERSED → **nunca** sobrescrito por OPEN/SETTLED de GET antigo.
- verified ∈ SETTLED ∧ persisted ∈ OPEN → transição legítima só via a **primitiva de claim compartilhada** (§9), idempotente (DATA-006), não por escrita solta do sync.
- precedência não comprovável entre dois estados → **preserva o fato financeiro persistido mais forte + exige reconciliação** (RECONCILE_REQUIRED). Fail-closed.

## 9. Primitiva de reconciliação compartilhada (§14) — o que exatamente é compartilhado

Separar 4 responsabilidades (hoje fundidas no webhook):
1. **provider fact normalization** — `raw Asaas (status,value) → fato normalizado`. Pura. Reusável por webhook **e** por GET recovery. (Hoje: `mapAsaasStatus` faz só parte disso.)
2. **financial-state reconciliation** — aplica o fato normalizado à OnlinePayment respeitando a monotonicidade (§8) e a claim DATA-006 (`updateMany` guardado por `status notIn (RECEIVED,CONFIRMED)`). **Este é o núcleo compartilhado** entre webhook e recovery.
3. **Sale conclusion eligibility** — `classifyOnlineChargeAmounts` + `concludeSaleCore` (PAY-13). **Já existe; não duplicar.** A primitiva alimenta, não reimplementa.
4. **operation recovery** — avança/terminaliza a `OnlinePaymentOperation` a partir do GET. **Específico do sync.**

Compartilhado = **(1)+(2)**. **NÃO** transformar o GET do provedor num webhook sintético: sem evento fabricado, sem push duplicado, sem dupla-liquidação. Se o GET de recovery observar RECEIVED ainda não aplicado, ele passa pela **mesma** claim idempotente (2)/(3) do webhook — nunca um caminho paralelo.

## 10. Estados da operação (§15–§16) — refinado

O 171 usava `RECONCILE_REQUIRED` tanto para "desfecho do provedor ambíguo" quanto para "provedor verificado, só o QR falhou". **São coisas diferentes** — separar por semântica verdadeira:

| Estado | Terminal? | Semântica | No índice parcial? |
|---|---|---|---|
| `CLAIMED` | não | operação criada; nenhuma chamada mutativa autorizada | **sim** |
| `PROVIDER_CALL_AUTHORIZED` | não | PUT pode ou não ter chegado; recovery GET-only | **sim** |
| `FINALIZATION_PENDING` | não | **provider value VERIFICADO == target por GET**; falta só QR fresco + finalize local. Recovery = **GET QR only** (sem PUT, sem reconciliação de estado do provedor) | **sim** |
| `RECONCILE_REQUIRED` | não | desfecho do provedor **ambíguo/desconhecido** (timeout/5xx/erro); só GET-only até saber | **sim** |
| `COMPLETED` | sim | value verificado + QR fresco + finalize atômico | não |
| `FAILED_DEFINITE` | sim | prova positiva de que a mutação NÃO ocorreu | não |

`FINALIZATION_PENDING` (novo vs 171) representa honestamente "QR fetch failed após value verificado" — sem misturar com ambiguidade de estado do provedor. Ambos bloqueiam exposição (§11). Não se adiciona nenhum outro estado (nada por estética).

## 11. QR failure (§16), provider-call authorization (§17), old-value GET (§18), open-op exposure (§19)

- **QR fetch falhou, value já verificado →** operação fica em `FINALIZATION_PENDING` (não-terminal), **QR/link não exposto**; recovery só refaz `GET pixQrCode` e finaliza. Nunca reabre PUT.
- **Hard invariant mantido (§17):** `PROVIDER_CALL_AUTHORIZED` persistido+commitado **antes** do PUT; **máx 1 PUT por operação**. Sem revisão.
- **§18:** em `PROVIDER_CALL_AUTHORIZED`/`RECONCILE_REQUIRED` → **GET-only**. Um GET que devolve valor antigo **não** autoriza novo PUT na mesma operação. Nova tentativa só com prova suficiente de segurança ⇒ **terminaliza a operação antiga** (`FAILED_DEFINITE` quando há prova de não-mutação) e **cria nova operação** (nunca sobrescreve).
- **§19 exposure hard invariant:** qualquer operação de mutação externa **não-terminal** (`CLAIMED`/`AUTHORIZED`/`FINALIZATION_PENDING`/`RECONCILE_REQUIRED`) ⇒ **QR/link indisponível**, **independente de `OnlinePayment.value == currentPayable`**. Não pode depender só do `isStalePayableCharge` (schema58, que só olha value). Derivação: `exposable = (não stale-by-value) ∧ (0 operação não-terminal)`.

## 12. Índice único parcial (§15) — atualizado com o novo estado

```sql
CREATE UNIQUE INDEX "OnlinePaymentOperation_one_active_per_payment"
  ON "OnlinePaymentOperation"("onlinePaymentId")
  WHERE state IN ('CLAIMED','PROVIDER_CALL_AUTHORIZED','FINALIZATION_PENDING','RECONCILE_REQUIRED');
```
SQL cru na migration (Prisma não modela índice parcial; drift documentado no header, como os parciais do schema58). Enforça "1 operação ativa por OnlinePayment" no banco; o lock de OnlinePayment no claim é defesa em profundidade.

## 13. Rollback boundary com flag dedicado (§20)

- **Antes da 1ª operação** (journal vazio): `PAYMENT_UPDATE_VALUE_ENABLED=false` (ou ausente) → **rollback de app para `e4ed398` é seguro** (schema59 aditivo; tabela órfã inofensiva).
- **Depois de operação não-terminal (sobretudo pós-`PROVIDER_CALL_AUTHORIZED`):** um runtime que não conhece o journal (`e4ed398`) poderia expor cobrança em sync → **`e4ed398` NÃO é fallback cego**. Recovery: **`PAYMENT_UPDATE_VALUE_ENABLED=false`** (desliga só o sync) → **preservar schema59 + runtime capazes de recovery** → reconciliar (GET-only) → forward-fix. **Não** forçar `asaasEnabled=false` se a criação normal (PAY-13a) puder seguir segura; o kill switch global fica disponível se a falha afetar toda a integração.

## 14. FINAL DESIGN DECISION (§22)

```
feature gate                     = gate composto, dedicado
global asaas kill switch         = Settings.asaasEnabled (create+update)  — preservado
update-specific kill switch      = env PAYMENT_UPDATE_VALUE_ENABLED
default update flag              = false (ausente → disabled; nunca default true)

actual PAY-13a lock order        = Sale FOR UPDATE → OnlinePayment (rows absent/FAILED_BEFORE_CREATE só)
actual webhook lock order        = OnlinePayment (claim) → Sale FOR UPDATE (rows ACTIVE)
actual Sale edit lock order      = Sale FOR UPDATE só (não toca OnlinePayment); cancelSale = Sale row-lock só

canonical PAY-13b1 lock order    = OnlinePayment → Sale → OnlinePaymentOperation
operation lock position          = sempre por último (filha; só o sync a toca)
deadlock inversion remaining     = NENHUMA (initiate Sale→OP só sobre rows provider-NULL, disjunto de ACTIVE)

operation states final           = CLAIMED, PROVIDER_CALL_AUTHORIZED, FINALIZATION_PENDING, RECONCILE_REQUIRED, COMPLETED, FAILED_DEFINITE
QR-fetch failure state           = FINALIZATION_PENDING (novo; provider verificado, falta QR; recovery GET-QR-only)
provider monotonicity rule       = rede SETTLED>OPEN, REVERSED terminal; finalize nunca rebaixa fato persistido; precedência incerta → preserva + reconcilia

shared reconciliation primitive  = (1) provider fact normalization + (2) financial-state reconciliation (monotonicidade + claim DATA-006); NÃO webhook sintético; conclusão fica com PAY-13/concludeSaleCore

rollback before operation        = app rollback p/ e4ed398 seguro (flag false)
rollback after authorized op     = flag false + preservar schema59/runtime + reconciliar GET-only + forward-fix (não forçar asaasEnabled=false)
```

## 15. Produção (§21) — read-only

```
PAY-13a natural canary (OnlinePayment.createdAt >= 2026-09-09T17:35:52Z) = 0  →  NATURAL CANARY = NÃO
op_total = 3 · runtime = e4ed398 · schema = 58 · restarts = 0
```
Sem canário natural → **não** há adjudicação pendente que bloqueie o design. (Se surgir cobrança natural antes da implementação, o canário PAY-13a tem prioridade — §21 do 171/GO.)

## 16. Veredito

- **runtime delta = 0 · schema delta = 0 · production mutations = 0** (só leituras: sweep de código + 1 query read-only de canário).
- **PAY-13a natural canary available** = NO. **PAY-13a status** = DEPLOYED / CANARY PENDING.
- **design verdict** = **schema59 DESIGN — FINAL GATE PASSED**. Feature gate corrigido para gate dedicado composto (`asaasEnabled` global × `PAYMENT_UPDATE_VALUE_ENABLED` env, default false). Grafo de locks levantado do código real: ordem canônica **OnlinePayment → Sale → OnlinePaymentOperation**, **zero inversão remanescente**, PAY-13a byte-identical. Estado `FINALIZATION_PENDING` adicionado (QR failure honesto). Monotonicidade de status e primitiva de reconciliação compartilhada formalizadas.
- **implementation GO recommended** = "PAY-13b1 IMPLEMENTAÇÃO (schema59) — STAGING": (a) migration aditiva `OnlinePaymentOperation` + enums + índice parcial (SQL cru); (b) `assertUpdateValueEnabled` (gate composto) + leitura env; (c) fluxo claim/GET-first/authorize/PUT/verify/QR/finalize na ordem canônica; (d) primitiva compartilhada (1)+(2) + refactor mínimo do webhook para consumi-la (sem alterar comportamento observável PAY-13); (e) função de monotonicidade; (f) derivação de exposição bloqueada por operação aberta; (g) admin "Atualizar cobrança"/"Verificar estado"; (h) testes: failure matrix, corrida "Sale volta ao valor antigo" (§22/171), webhook×finalize sem deadlock/regressão, QR-fail→FINALIZATION_PENDING; deploy com flag=false, validar, flip. Se surgir cobrança natural, adjudicar canário PAY-13a antes.

**PARAR. Não implementar schema59.**
