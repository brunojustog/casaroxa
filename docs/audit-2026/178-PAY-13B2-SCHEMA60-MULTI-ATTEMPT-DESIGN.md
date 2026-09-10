# 178 — PAY-13b2 · schema60 — Modelo multi-attempt de pagamento online (M1) — DESIGN

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Produção:** runtime `5466608`, schema **59**, `PAYMENT_UPDATE_VALUE_ENABLED=true`, `asaasEnabled=true` · **Base:** [177](177-PAY-13B2-REPLACEMENT-REISSUE-CHARACTERIZATION.md) · **MODO: DESIGN ONLY** — sem schema, sem migration, sem runtime, sem DELETE, sem replacement, sem Asaas mutativo, sem habilitar replacement. **Nada aplicado.**

## 1. Bloqueador do provedor permanece duro (§1/§49)

`old-charge irrevocable non-payability = UNKNOWN` (doc 177 §3). schema60 **pode ser desenhado**, mas `PAYMENT_REPLACEMENT_ENABLED` permanece conceitualmente **false** até haver evidência externa suficiente. **Desenhar o schema ≠ autorizar replacement.** `implementation currently authorized = NO`.

## 2. schema60 NÃO é "additive only" (§2) — COMPATIBILITY MIGRATION

Para permitir 1:N é preciso **remover** os contratos `OnlinePayment.saleId @unique` e `OnlinePayment.orderRequestId @unique`. Classificação: **COMPATIBILITY MIGRATION** — aditiva nos novos campos/índices, mas com **remoção/substituição de constraints unique existentes** explicitamente reconhecida.

## 3. Call-site census (§3) — HARD GATE

Todos os usos de `OnlinePayment` por `saleId`/`orderRequestId` ou pela relação 1:1 `Sale.onlinePayment`:

| Call-site | Chave | Depende de 1:1? | Ação schema60 |
|---|---|---|---|
| webhook `handlePaymentWebhook` (payment.service:1141) | `asaasPaymentId` | **não** | inalterado |
| public status by paymentId (status/[paymentId]/route:38) | `id` | não | inalterado |
| `getOnlinePaymentById` (payment.service:1120) | `id` | não | inalterado |
| card pay (payment.service:1069) | `saleId` | **sim** | → current-attempt helper |
| raffle confirm/release (raffle.service:678/738) | `id` | não | inalterado |
| raffle deposit existing (payment.service:741) | `id` | não | inalterado |
| operation service claim/advance/finalize (payment-operation.service:104/160/187/211) | :104 `saleId`; resto `id`/`onlinePaymentId` | :104 **sim** | :104 → current-attempt |
| **initiate re-claim** (payment.service:456) | `saleId` | **sim** | → current-attempt (na TX1) |
| **deposit initiate existing** (payment.service:915) | `orderRequestId` | **sim** | → current-attempt |
| **`getOnlinePaymentBySaleId`** (payment.service:1116) | `saleId` | **sim** | → `findFirst({saleId, supersededAt:null})` |
| ↳ callers: `/vendas/[id]/page`, `api/public/payments/[saleId]/status` | via helper | **sim** | herdam o helper |
| **`Sale.onlinePayment` relation `.status`** — listSales(94), getKdsOrders(250), getSaleById(302), initiate(286), operational-order-orchestrator(69/79), operational-order.service(83), sales-event.service(540) | relação 1:1 | **sim** | relação vira `onlinePayments[]` → selecionar a **current** (`supersededAt:null`) |
| GuestCapability/PAY-09 (guest-access.service) | resolve Sale/OrderRequest, não OnlinePayment diretamente | não (indireto) | ver §33 |

**Resumo:** chaves por `id`/`asaasPaymentId` = inalteradas. As dependências de 1:1 são bounded: **4 `findUnique({saleId|orderRequestId})`** (456, 915, 1069, 1116) + **1 no operation service** (104) + a **relação `Sale.onlinePayment`** em ~8 leituras de `.status`. Todas resolvidas por um único helper `findCurrentOnlinePayment*` (§16) + trocar a relação por "current". Nenhuma escreve por `saleId` — os writes usam `id`/create.

## 4. Production relation census (§4) — read-only

As 3 linhas: **todas** `saleId` presente, `raffleId`/`orderRequestId` NULL. `multi_parent=0`, `zero_parent=0` → **exatamente um parent por linha** (invariante polimórfico por convenção; o único CHECK hoje é `OnlinePayment_active_has_provider_id`). Combinações "ambos presentes" / "ambos null" **não ocorrem** e não devem ser permitidas — o design mantém a exclusividade (uma tentativa pertence a exatamente um intent: Sale **xor** OrderRequest **xor** Raffle). `attemptNumber` é **por parent** (saleId ou orderRequestId). Raffle é eixo diferente (`raffleId` **não** é @unique — 1 pagamento cobre N entries; fora do escopo multi-attempt).

## 5. Semântica M1 (§5)

`OnlinePayment = uma tentativa concreta de provider charge`. Cada tentativa mantém **para sempre**: `id`, `asaasPaymentId`, `externalReference`, `status`/facts, `initiationState`, journal `OnlinePaymentOperation`. **Nunca** reutilizar uma linha antiga para representar uma nova cobrança — uma nova cobrança = uma **nova** linha.

## 6. Lineage mínima (§6/§10)

```
attemptNumber        Int      @default(1)   // >= 1, único por parent
supersededAt         DateTime?              // NULL = tentativa corrente local
replacementReason    String?                // enum curto (STALE_UNUPDATABLE, PROVIDER_RETIRED, BILLING_CHANGE, ADMIN_MANUAL…)
replacesPaymentId    String?  @unique        // self-FK unidirecional: B.replacesPaymentId = A.id
replaces             OnlinePayment?  @relation("Replacement", fields:[replacesPaymentId], references:[id], onDelete: Restrict)
replacedBy           OnlinePayment?  @relation("Replacement")   // reverso derivado (0/1)
```
**Direção única** `replacesPaymentId` (B→A) + reverso derivável; **não** persistir `supersededByPaymentId` também (evita 2 fontes de verdade). `replacesPaymentId @unique` garante que uma tentativa substitui no máximo uma.

## 7. `supersededAt` ≠ não-pagável (§7/§14) — HARD INVARIANT

`supersededAt != NULL` significa **apenas** "não é mais a tentativa corrente **local**". **NÃO** significa "o provedor não pode receber". **Nenhuma** lógica financeira pode inferir impagabilidade desse campo. (Complementa doc 177 §14.)

## 8. Definição de "current attempt" (§8)

`current attempt = a tentativa local canônica do payment intent` (por Sale/OrderRequest). **Não** é sinônimo de: provider-payable / pending / exposto / received. Uma tentativa **RECEIVED** pode continuar sendo a tentativa corrente histórica da Sale (ex.: pagamento normal concluído).

## 9. Invariante DB de current (§9/§37)

`current ⇔ supersededAt IS NULL`. Índices únicos parciais (SQL cru):
```sql
CREATE UNIQUE INDEX "OnlinePayment_current_per_sale"
  ON "OnlinePayment"("saleId") WHERE "saleId" IS NOT NULL AND "supersededAt" IS NULL;
CREATE UNIQUE INDEX "OnlinePayment_current_per_order"
  ON "OnlinePayment"("orderRequestId") WHERE "orderRequestId" IS NOT NULL AND "supersededAt" IS NULL;
```
Preferir `supersededAt` a `isCurrent boolean`/`currentPaymentId pointer` (sem estado redundante). Esses índices **substituem** `saleId @unique`/`orderRequestId @unique` como proteção de concorrência.

## 10. Current ≠ exposable (§10)

Ser current **não** implica QR exponível. Exposição continua exigindo (mantém docs 168/172/174): Sale ativa ∧ provider payable ∧ não stale-by-value ∧ **nenhuma** `OnlinePaymentOperation` não-terminal ∧ nenhum bloqueio de reconciliação financeira ∧ **nenhuma exceção de superseded-receipt** (§26/§28).

## 11. attemptNumber (§11)

`attemptNumber >= 1`; existentes `= 1`; replacement `B = A.attemptNumber + 1` **sob lock** (nunca `max()+1` sem lock/invariante). Constraints:
```sql
CREATE UNIQUE INDEX "OnlinePayment_sale_attempt" ON "OnlinePayment"("saleId","attemptNumber") WHERE "saleId" IS NOT NULL;
CREATE UNIQUE INDEX "OnlinePayment_order_attempt" ON "OnlinePayment"("orderRequestId","attemptNumber") WHERE "orderRequestId" IS NOT NULL;
```

## 12. Migração das linhas existentes (§12)

#37/#80/#104 → `attemptNumber=1`, `supersededAt=NULL`, `replacesPaymentId=NULL`, `replacementReason=NULL`. Preservar **exatamente** `asaasPaymentId`/`value`/`status`/`initiationState`/`externalReference`/timestamps/QR/facts. Backfill **estrutural** (não altera fatos financeiros).

## 13. Ordem segura de DDL (§13/§43)

```
1. ADD COLUMN attemptNumber (default 1, NOT NULL), supersededAt NULL, replacementReason NULL, replacesPaymentId NULL   [aditivo]
2. backfill (já default 1; nenhuma linha superseded)
3. CREATE partial unique current-per-sale/order + (saleId,attemptNumber)/(orderRequestId,attemptNumber)
4. ADD self-FK replaces (onDelete Restrict) + replacesPaymentId @unique
5. DROP old UNIQUE saleId_key / orderRequestId_key   [removal — só DEPOIS que os parciais current garantem a proteção]
6. (opcional) CHECK exactly-one-parent, se desejado
```
Ordem crítica: os índices parciais de "current" (passo 3) **antes** de dropar os uniques antigos (passo 5), para nunca ficar sem proteção de "1 corrente por parent".

## 14. Migration lock analysis (§43) — medido em staging (rolled back), 3 linhas

| DDL | tempo | lock |
|---|---|---|
| `DROP INDEX saleId_key` | ~1 ms | **AccessExclusive** (breve; bloqueia até SELECT) |
| `CREATE UNIQUE INDEX current_per_sale` (não-CONCURRENTLY) | ~73 ms | **Share** (bloqueia writes; permite reads) |
| `ADD COLUMN replacesPaymentId` (nullable) | ~57 ms | **AccessExclusive** (metadata; breve) |
| `ADD CONSTRAINT self-FK` | ~33 ms | **ShareRowExclusive** (valida 3 linhas; instantâneo) |

Total ~170 ms na tabela de 3 linhas. **Diferença vs schema59:** o schema60 tem momentos de **AccessExclusive** (DROP INDEX, ADD COLUMN) que bloqueiam **também leituras** de OnlinePayment por milissegundos. **online migration = SIM na tabela minúscula**, mas com **janela curta de bloqueio total** — recomenda-se **blackout curtíssimo/off-peak** (mais prudente que o schema59, que só bloqueava writes). **Decisão final no GO de deploy.** Deploy possível com old runtime servindo + `PAYMENT_REPLACEMENT_ENABLED=false` (old runtime continua correto enquanto ≤1 tentativa corrente por parent).

## 15. Compatibilidade do runtime antigo (§14/§44/§45)

`schema60 + max attempts/parent = 1` → runtime `5466608` **possivelmente compatível** (o índice parcial garante ≤1 corrente; o velho `findUnique({saleId})`… **mas** com o `saleId @unique` removido, `findUnique({where:{saleId}})` **deixa de compilar/funcionar** — Prisma exige campo unique no `findUnique`). ⇒ **o runtime que roda schema60 precisa ser o novo** (trocar `findUnique({saleId})` por `findFirst`). Portanto: **o próprio schema60 já exige runtime novo** (não é rollback-A trivial como schema59). Depois da **1ª segunda-tentativa**, o runtime 1:1 é **UNSAFE** de qualquer modo. **Boundary:** schema60 acopla-se a um runtime que use o current-attempt helper; rollback para o runtime 1:1 anterior (`5466608`) só é seguro enquanto (a) cada parent tem ≤1 OnlinePayment **e** (b) nenhum `findUnique({saleId})` foi removido — ou seja, na prática o runtime 1:1 anterior **não** deve rodar sobre schema60 sem os uniques. **Consequência de design:** schema60 e seu runtime andam juntos; o rollback seguro é para `5466608`+schema59 **antes** de aplicar schema60.

## 16. Primitiva de query "current attempt" (§16)

```ts
findCurrentOnlinePaymentForSale(saleId) = onlinePayment.findFirst({ where: { saleId, supersededAt: null } })
findCurrentOnlinePaymentForOrderRequest(orderRequestId) = findFirst({ where: { orderRequestId, supersededAt: null } })
```
Substitui `getOnlinePaymentBySaleId`. **Nenhum** caller pode usar `ORDER BY createdAt DESC` como "current". O índice parcial garante `findFirst` retornar ≤1.

## 17. CREATE normal PAY-13a (§17)

```
Sale FOR UPDATE → garantir 0 current attempt (findCurrent) → INSERT OnlinePayment attempt#1 CLAIMED → POST provedor → bind
```
O índice parcial current-per-sale substitui `saleId @unique` como defesa em profundidade de concorrência. Teste de design: initiate inicial concorrente → 1 current attempt, 1 provider create authorization (o índice parcial serializa; o perdedor relê e reusa/gate).

## 18. Retry vs replacement (§18)

Para a **current attempt** em `CLAIMED/ACTIVE/RECONCILE_REQUIRED/FAILED_BEFORE_CREATE`, preservar as regras schema58/59 (recoverOrGateClaim). **Não** criar nova tentativa só por erro recuperável da corrente. **Replacement ≠ initiation retry.**

## 19. Lock order de replacement (§19) — HARD GATE

Não reutilizar cegamente o lock do CREATE inicial (que é `Sale → OnlinePayment` para linha nova). A **current attempt A** já existe e pode receber webhook (webhook = `OnlinePayment → Sale`). Ordem de replacement: **A (OnlinePayment) → Sale → Operation** (consistente com webhook/PAY-13b1; **sem** inversão). A criação de B (INSERT) é serializada pelo índice parcial current, sem travar linha existente.

## 20. Replacement claim TX (§20) — conceitual, não implementar

```
$transaction:
  lock current A (FOR UPDATE) → lock Sale (FOR UPDATE) →
  verify A ainda current (supersededAt IS NULL) ∧ Sale ≠ CANCELADA ∧
  A sem receipt (status ∉ {RECEIVED,CONFIRMED}) ∧ A sem OnlinePaymentOperation não-terminal ∧
  provider-replacement-prerequisite satisfeito (§39) →
  set A.supersededAt = now(), A.replacementReason →
  INSERT B { attemptNumber = A.attemptNumber+1, initiationState=CLAIMED, externalReference=B.id, replacesPaymentId=A.id } →
  commit
// NENHUM provider POST na TX. O POST de B segue o fluxo PAY-13a (durable claim já criado).
```
A transição A(superseded)+B(created) é atômica localmente.

## 21. Replacement concorrente (§21)

`Replace A ‖ Replace A` → esperado: A superseded **1×**, B criado **1×**, **sem C**. Proteções: lock da linha A + índice parcial current (só 1 corrente) + unique `(saleId,attemptNumber)` (impede dois B com attemptNumber A+1).

## 22. Interlock com PAY-13b1 (§22)

Replacement **proibido** se A tem `OnlinePaymentOperation` não-terminal (CLAIMED/PROVIDER_CALL_AUTHORIZED/FINALIZATION_PENDING/RECONCILE_REQUIRED). Não substituir cobrança cujo provider/local ainda não está reconciliado.

## 23. Journal PAY-13b1 (§23/§47)

`OnlinePayment 1:N OnlinePaymentOperation` por tentativa. **Nenhuma** migração de operations. A mantém para sempre suas operations; B terá o seu próprio journal. **`PAY-13b1 journal migration = none`.**

## 24. Operação de retirement do provedor (§24)

**NÃO** adicionar enum/behavior `DELETE`/`REPLACE` agora (sem enum morto). Conceitualmente, uma "provider retirement operation on A" **poderia** existir no journal no futuro — mas só se adiciona o tipo real **quando a impagabilidade for verificada** (§39).

## 25/26. Superseded webhook + receipt exception (§25/§26) — HARD PAY-13 RULE

Novo invariante: `supersededAt != NULL ∧ provider status ∈ {RECEIVED,CONFIRMED}` deve **preservar o fato do provedor** e **NUNCA** auto-concluir Sale / aplicar estoque / aplicar fidelidade / contar como pagamento corrente bem-sucedido — **independente** de `amount == currentPayable`. Estado derivado `SUPERSEDED_ATTEMPT_RECEIVED = reconciliação financeira requerida` (não "payment success"; sem refund automático). Guard explícito no webhook: antes de `concludeSaleCore`, checar se a OnlinePayment do evento está superseded → desvia para exceção.

## 27/28. Current B após A recebido (§27/§28)

`A superseded, B current PENDING, A recebe` → B fica **`paymentUnavailable = true`** imediatamente após persistir o fato (mesmo que B siga externamente pagável no provedor — não fingir que esconder B o cancela). Helper derivado `hasSupersededReceivedAttempt(saleId)`; a exposição de B considera "nenhuma tentativa superseded com recebimento não resolvido". **Sem observação humana.**

## 29/30. Double receipt + reporting (§29/§30)

`A RECEIVED ∧ B RECEIVED` → preservar **ambos** os provider facts; **estoque sucesso ≤ 1, fidelidade sucesso ≤ 1**; derivar `DOUBLE_PROVIDER_RECEIPT` para **PAY-12**/**DATA-030**; **não** colapsar os dois recebimentos numa linha. Reporting: distinguir `provider attempt` / `provider receipt fact` / `Sale economic result` / `SalePayment (accounting)`. **Duas tentativas ≠ duas receitas**; dois RECEIVED = dois fatos financeiros que não somem.

## 31/32. Webhook routing e externalReference (§31/§32)

`asaasPaymentId @unique` por tentativa (mantido). Webhook sempre resolve a tentativa histórica correta por `asaasPaymentId`, **nunca** pela "current attempt da Sale". Cada B: `externalReference = B.id` (único/imutável); A mantém a sua; **nunca** reusar `A.externalReference`.

## 33/34/35. UX público / GuestCapability (§33/§34/§35)

- **GuestCapability/PAY-09:** os tokens resolvem **Sale**/**OrderRequest** (não OnlinePayment). Após A superseded, qualquer link/capability que leve à cobrança A **nunca** expõe o QR/link de A como utilizável — mesmo que o token continue criptograficamente válido (a segurança do token não é invalidada; a **exposição** é bloqueada pelo estado). A rota de status por `paymentId` de A devolve **superseded**.
- **§34 status de A superseded:** `paymentUnavailable=true`, `superseded=true` — **sem** vazar `B.id`/provider ids/lineage.
- **§35 status de B current:** exponível só se B current ∧ Sale ativa ∧ provider payable ∧ não stale ∧ sem op não-terminal de B ∧ sem superseded-receipt não resolvido.

## 36/37. Corridas Sale edit/cancel (§36/§37)

- **edit:** após B criado, se a Sale muda, B vira **stale** e entra em PAY-13b1 (UPDATE_VALUE). **Não** disparar replace+auto-update.
- **cancel:** a TX de replacement revalida `Sale ≠ CANCELADA` sob lock; se o cancelamento vencer → **sem B**; se a mutação do provedor de B já ocorreu depois → preservar/reconciliar, não apagar.

## 38/39. Feature gate + prerequisite (§38/§39)

`PAYMENT_REPLACEMENT_ENABLED` **dedicado** (só literal `"true"` habilita; default false). Composição: `asaasEnabled AND PAYMENT_REPLACEMENT_ENABLED AND provider-semantics-prerequisite`. **Não** reutilizar `PAYMENT_UPDATE_VALUE_ENABLED`. **§39:** como a impagabilidade é UNKNOWN, mesmo `flag=true` **não** é production-authorized até o **prerequisite externo** ser satisfeito — representar como **release/process gate** (checklist de verificação sandbox), **não** como campo de schema (evita falsa segurança). Não implementar.

## 40/41/42. UX de replacement + ADMIN ack (§40/§41/§42)

- **§40:** não oferecer "Reemitir cobrança" quando `A stale` **e** PAY-13b1 UPDATE_VALUE é aplicável → preferir **"Atualizar cobrança"**. Replacement só aparece quando update não é apropriado **e** a elegibilidade de replacement do provedor está provada.
- **§41:** primeira release = confirmação ADMIN explícita ("uma cobrança será substituída") — **complementa**, não substitui, o hard safety gate.
- **§42 CRÍTICO:** ADMIN clicar "entendo o risco" **NÃO** autoriza replacement enquanto a impagabilidade for **UNKNOWN**. **R3 complementa R1; não substitui R1.**

## 46. DATA-016 / FKs (§46)

Multi-attempt aumenta a necessidade de impedir delete destrutivo. FKs coerentes: `OnlinePaymentOperation.onlinePaymentId` RESTRICT (já); `OnlinePayment.replacesPaymentId` self-FK **onDelete: Restrict** (não perder a cadeia A←B). Histórico financeiro (attempts + operations) **não** pode sumir por cascade de Sale/OrderRequest — hoje `OnlinePayment.sale` é `onDelete: Cascade` (⚠ DATA-016): num modelo multi-attempt, considerar mudar para **Restrict** ou garantir que Sale nunca é hard-deleted com attempts (a mesma proteção de RESTRICT do journal já bloqueia o cascade quando há operations). **Registrar** como decisão do design de implementação.

## 48. Canários (§48) — read-only

`pay13a_create_canary = 0` · `pay13b1_update_canary = 0` → **nenhum disponível.** Não adjudicados neste GO.

## 50. Prisma / SQL propostos (§50) — NÃO APLICAR

**Prisma (`OnlinePayment`):**
```prisma
// remover: saleId String? @unique  → saleId String?  (índice normal)
// remover: orderRequestId String? @unique → orderRequestId String?
attemptNumber     Int       @default(1)
supersededAt      DateTime?
replacementReason String?
replacesPaymentId String?   @unique
replaces          OnlinePayment?  @relation("PaymentReplacement", fields: [replacesPaymentId], references: [id], onDelete: Restrict)
replacedBy        OnlinePayment?  @relation("PaymentReplacement")
@@index([saleId])
@@index([orderRequestId])
```
**SQL cru (índices parciais — Prisma não modela WHERE):**
```sql
CREATE UNIQUE INDEX "OnlinePayment_current_per_sale"  ON "OnlinePayment"("saleId")         WHERE "saleId" IS NOT NULL AND "supersededAt" IS NULL;
CREATE UNIQUE INDEX "OnlinePayment_current_per_order" ON "OnlinePayment"("orderRequestId") WHERE "orderRequestId" IS NOT NULL AND "supersededAt" IS NULL;
CREATE UNIQUE INDEX "OnlinePayment_sale_attempt"  ON "OnlinePayment"("saleId","attemptNumber")         WHERE "saleId" IS NOT NULL;
CREATE UNIQUE INDEX "OnlinePayment_order_attempt" ON "OnlinePayment"("orderRequestId","attemptNumber") WHERE "orderRequestId" IS NOT NULL;
-- depois dos parciais: DROP INDEX "OnlinePayment_saleId_key"; DROP INDEX "OnlinePayment_orderRequestId_key";
```
Migration ordering = §13. Locks = §14.

## 51. Decisão final (§51)

```
OnlinePayment remains concrete attempt        = SIM
schema60 compatibility classification         = COMPATIBILITY MIGRATION (remove 2 uniques; adiciona campos/índices/self-FK)
call-sites depending on 1:1                    = 4 findUnique({saleId|orderRequestId}) + 1 no operation service + relação Sale.onlinePayment em ~8 leituras de .status (todas bounded; resolvidas por findCurrent helper)
lineage fields final                           = attemptNumber, supersededAt, replacementReason, replacesPaymentId (self-FK @unique)
redundant lineage pointers                     = NÃO (só replacesPaymentId direcional; reverso derivado)
current marker                                 = supersededAt IS NULL
current DB invariant                           = índice único parcial current-per-sale/order
attemptNumber rule                             = >=1; existentes 1; B=A+1 sob lock; unique (parent,attemptNumber)
existing backfill                              = #37/#80/#104 → attemptNumber 1, supersededAt NULL, fatos intactos
PAY-13a semantic reuse                         = SIM
PAY-13a code changes required                  = SIM (findUnique({saleId}) → findCurrent; relação → current) — byte-identity NÃO, propriedades preservadas
replacement lock order                         = OnlinePayment(A) → Sale → Operation
concurrent replacement invariant              = A superseded 1×, B 1×, sem C (lock A + parcial current + unique attemptNumber)
superseded receipt auto-conclusion             = NÃO (nunca; SUPERSEDED_ATTEMPT_RECEIVED = reconciliação)
current B blocked after A receipt              = SIM (paymentUnavailable imediato)
double receipt representation                  = ambos facts preservados; estoque/fidelidade ≤1; DOUBLE_PROVIDER_RECEIPT p/ PAY-12/DATA-030; sem colapso
GuestCapability impact                         = tokens resolvem Sale/OrderRequest; superseded/reconcile → exposição bloqueada (token não invalidado)
webhook impact                                 = inalterado (asaasPaymentId por tentativa)
PAY-13b1 journal migration                     = none (operations ficam na mesma OnlinePayment)
PAYMENT_REPLACEMENT_ENABLED                    = gate dedicado, default false, ≠ UPDATE_VALUE
provider prerequisite                          = release/process gate (verificação sandbox das 3 questões) — mesmo flag=true não autoriza sem ele
schema60 rollback boundary                     = schema60 exige runtime novo (findUnique({saleId}) removido); rollback seguro = 5466608+schema59 ANTES de aplicar schema60; após 1ª 2ª-tentativa, runtime 1:1 UNSAFE
implementation currently authorized            = NO
```

## 52. Veredito

**schema60 DESIGN APROVADO (M1) — IMPLEMENTAÇÃO NÃO AUTORIZADA.** Modelo multi-attempt: `OnlinePayment` continua tentativa concreta, `Sale/OrderRequest 1:N OnlinePayment`, current = `supersededAt IS NULL` com índices únicos parciais, lineage mínima (`attemptNumber`/`replacesPaymentId`/`supersededAt`/`replacementReason`). Census de 1:1 bounded (4 findUnique + relação de status → `findCurrent` helper); webhook/journal/asaasPaymentId/externalReference inalterados; PAY-13a reuso semântico (byte-identity não). Pagamento tardio de superseded = fail-closed (nunca auto-conclui); double receipt = exceção financeira explícita (PAY-12/DATA-030). Gate próprio `PAYMENT_REPLACEMENT_ENABLED` + prerequisite externo (release gate); ADMIN ack **complementa, não substitui** o hard gate. Migration = COMPATIBILITY (remove 2 uniques), ~170 ms na tabela de 3 linhas com breve AccessExclusive → blackout curtíssimo/off-peak recomendado. Prod read-only: 3 tentativas Sale-only, canários 0, 0 mutação.

**`implementation currently authorized = NO`** — enquanto a impagabilidade externa da cobrança antiga permanecer **UNKNOWN**. Desenhar o schema **não** autoriza replacement.

**Unresolved questions (exigem sandbox):** (1) QR/copia-e-cola de cobrança `deleted` ainda paga? (2) `/restore` reabre para pagamento? (3) contrato de erro do PUT que recuse `value` (distinguir "não-atualizável" de ambíguo)?

**Próximo GO recomendado:** ou (a) obter chave sandbox Asaas e rodar "PAY-13b2 PROVIDER SEMANTICS VERIFICATION" (as 3 questões) — pré-requisito duro para qualquer implementação; ou (b) manter schema60 desenhado e **congelado** até a verificação. Se surgir cobrança online natural → adjudicar canário PAY-13a; se surgir 1º UPDATE_VALUE natural → adjudicar canário PAY-13b1. **PARAR. Não implementar. Não alterar schema. Não executar provider mutation.**
