# 171 — PAY-13b1 · schema59 — Journal durável de operações externas de pagamento (DESIGN, sem implementação)

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Produção:** runtime `e4ed398`, schema 58 · **PAY-13a:** DEPLOYED / CANARY PENDING · **DESIGN ONLY** — runtime delta 0, schema delta 0, migration 0, mutações em produção 0, nenhuma chamada ao Asaas. **Nada aplicado.**

Objetivo: desenhar o schema59 que torna possível **sincronizar in-place** uma cobrança ACTIVE obsoleta (PUT do `value` + refresh de QR) com estado durável, recuperável e à prova de crash — habilitando o PAY-13b1 (hoje SCHEMA59 REQUIRED). PAY-13b1a (doc 168/170) já bloqueia a exposição; este design é o passo seguinte (sincronizar, não só bloquear).

## 1. Decisão arquitetural (§1) — journal, não campos mutáveis

**S2 (journal de operações), não S1 (campos `synchronization*` em `OnlinePayment`).** Uma mesma cobrança pode sofrer UPDATE #1, #2, #3 ao longo do tempo (o pedido é editado várias vezes); campos mutáveis apagariam o histórico e não representariam duas tentativas. O journal preserva cada operação (auditável) e modela o ciclo de vida por linha.

## 2. Escopo (§2) — só `UPDATE_VALUE`

Enum de tipo com **apenas `UPDATE_VALUE`** neste release. **Não** adicionar CREATE/DELETE/REPLACE/REFUND só para "prever o futuro" (enum sem semântica implementada é dívida). Como estender depois: acrescentar um valor ao enum `OnlinePaymentOperationType` (mudança aditiva de enum no Postgres, sem reescrever linhas) + o handler do novo tipo; o journal e a máquina de estados já servem.

## 3. Isolamento do PAY-13a (§3) — HARD GATE

O ciclo de **criação** (`initiationState`, `claimedAt`, `providerBoundAt`, `externalReference`, `initiationError` em `OnlinePayment`) **permanece exatamente como está**. **Nenhuma** operação CREATE histórica migra para o journal. PAY-13a **não** vira cliente do journal. schema59 é **aditivo** (tabela nova + 1 relação 1:N + 1 enum; nada removido/alterado em `OnlinePayment`/`Sale`).

## 4. Modelo proposto (§4) — `OnlinePaymentOperation`

`OnlinePayment 1:N OnlinePaymentOperation`. Prisma (proposto, **não aplicar**):

```prisma
model OnlinePaymentOperation {
  id                       String   @id @default(cuid())
  onlinePaymentId          String
  type                     OnlinePaymentOperationType   @default(UPDATE_VALUE)
  state                    OnlinePaymentOperationState   @default(CLAIMED)
  targetValue              Decimal  @db.Decimal(14, 2)   // valor devido no claim (currentPayable)
  providerValueBefore      Decimal? @db.Decimal(14, 2)   // GET-first, antes do PUT
  providerValueVerified    Decimal? @db.Decimal(14, 2)   // GET pós-PUT
  providerStatusBefore     String?                       // status do provedor no GET-first (texto cru; não é PII)
  providerStatusVerified   String?
  claimedAt                DateTime @default(now())
  providerCallAuthorizedAt DateTime?                     // commit ANTES do PUT (§6)
  providerResponseAt       DateTime?
  verifiedAt               DateTime?                     // GET confirmou value == targetValue
  completedAt              DateTime?
  createdById              String?                       // ator admin
  errorCode                String?                       // classificado (sem corpo cru com PII/secret)
  errorDetail              String?                       // curto, redigido
  createdAt                DateTime @default(now())
  updatedAt                DateTime @updatedAt
  onlinePayment OnlinePayment @relation(fields: [onlinePaymentId], references: [id], onDelete: Restrict)
  createdBy     User?         @relation(fields: [createdById], references: [id], onDelete: SetNull)
  @@index([onlinePaymentId, state])
  @@index([state])
  @@index([createdAt])
}
```
Em `OnlinePayment`: `operations OnlinePaymentOperation[]` (aditivo). **Não** guardar `lastEventRaw`/payload cru do provedor na operação (evitar PII/secret duplicado); só valores/status/timestamps e um `errorCode`/`errorDetail` curto.

## 5. Máquina de estados (§5–§6) — mínima e verdadeira

```
CLAIMED ──GET-first: provider já = target──────────────▶ (verify) ─▶ COMPLETED
   │  └─GET-first: provider elegível, value≠target──▶ PROVIDER_CALL_AUTHORIZED ──PUT──┐
   │  └─GET-first: DEFINITE não-elegível/erro estruturado──────────▶ FAILED_DEFINITE  │
   │                                                                                  │
PROVIDER_CALL_AUTHORIZED ──GET verify value==target──▶ (QR) ─▶ COMPLETED              │
   │  └─timeout/5xx/ambíguo / GET=old sem garantia────▶ RECONCILE_REQUIRED ◀──────────┘
RECONCILE_REQUIRED ──GET-only: provider=target──▶ (QR) ─▶ COMPLETED
   │  └─GET-only prova value inalterado com garantia──▶ FAILED_DEFINITE (raro)
```

| Estado | Terminal? | Significado (verdade) |
|---|---|---|
| `CLAIMED` | não | operação criada; **nenhuma chamada mutativa autorizada** ainda; crash aqui = seguro (nada foi enviado) |
| `PROVIDER_CALL_AUTHORIZED` | não | um PUT **pode ou não** ter chegado ao provedor; **nunca** autoriza PUT cego de novo (§6) |
| `RECONCILE_REQUIRED` | não | desfecho externo ambíguo/desconhecido; só GET-only até saber; QR bloqueado |
| `COMPLETED` | **sim** | provedor verificado == target por GET + QR fresco obtido + finalize local atômico |
| `FAILED_DEFINITE` | **sim** | provado que a mutação **não** ocorreu (evidência positiva); permite nova operação |

**§6 crítico:** `PROVIDER_CALL_AUTHORIZED` é commitado **antes** do HTTP PUT. Assim, após crash: `CLAIMED` ⇒ nenhuma chamada mutativa foi autorizada; `PROVIDER_CALL_AUTHORIZED` ⇒ PUT pode ter chegado ⇒ recovery é GET-only. **§7 janela aceita:** gravar `PROVIDER_CALL_AUTHORIZED` e morrer antes de enviar o PUT = tratado como ambíguo (fail closed): gera reconciliação desnecessária, preferível a um 2º PUT conflitante.

## 6. Invariantes (§8–§9)

- **§8 um PUT por operação:** cada `UPDATE_VALUE` autoriza **no máximo 1** PUT mutativo. Se um PUT definitivamente não ocorreu e há necessidade de repetir, a operação antiga é encerrada (`FAILED_DEFINITE`) e uma **nova linha** é criada — nunca sobrescrever a antiga.
- **§9 uma operação ativa:** impossível haver dois `UPDATE_VALUE` não-terminais para a mesma `OnlinePayment`. Defesa em profundidade: (a) lock da linha `OnlinePayment` na TX de claim + checagem de operação ativa; (b) **índice único parcial** no banco. Prisma não modela índice parcial no schema → **SQL cru na migration** (mesmo padrão dos índices parciais do schema58, doc 154):
  ```sql
  CREATE UNIQUE INDEX "OnlinePaymentOperation_one_active_per_payment"
    ON "OnlinePaymentOperation"("onlinePaymentId")
    WHERE state IN ('CLAIMED','PROVIDER_CALL_AUTHORIZED','RECONCILE_REQUIRED');
  ```
  **Implicação de drift:** o índice vive só na migration SQL (não no `schema.prisma`); `prisma migrate diff`/`db pull` não o reconstроem — documentar no header da migration e no doc de schema, como já feito para os parciais do schema58. Alternativa Prisma-friendly (coluna `activeKey String?` = `onlinePaymentId` enquanto ativo, NULL quando terminal, com `@unique`) foi considerada e **rejeitada**: exige manter a coluna em sincronia com `state` (duas fontes de verdade) — o índice parcial é a fonte única correta.

## 7. Ordem de locks (§10) — matriz

Ordem canônica estabelecida hoje: webhook faz **OnlinePayment (claim/row-lock) → Sale (`readCurrentPayableLocked` FOR UPDATE)**; `initiate` faz **Sale FOR UPDATE → INSERT OnlinePayment** (linha nova, serializada por `saleId @unique`; não tranca linha OP existente). Para não inverter, toda operação sobre uma OnlinePayment **existente** segue **OnlinePayment → Sale**.

| Path | Sequência de locks |
|---|---|
| initiate (cria) | Sale FOR UPDATE → INSERT OnlinePayment (unique serializa) — inalterado |
| webhook PAY-13 | OnlinePayment (claim updateMany) → Sale FOR UPDATE — inalterado |
| **claim UPDATE_VALUE** | OnlinePayment FOR UPDATE → Sale FOR UPDATE (reler payable) → INSERT OnlinePaymentOperation |
| **finalize UPDATE_VALUE** | OnlinePayment FOR UPDATE → Sale FOR UPDATE (reler payable) → UPDATE operation + OnlinePayment |
| edição de Sale | Sale FOR UPDATE (não tranca OnlinePayment) — inalterado |

Sync e webhook ambos OnlinePayment→Sale (consistente). Sync vs initiate: initiate-stale lança **antes** de qualquer lock; initiate-cria não tranca OP existente → sem inversão A-B/B-A.

## 8. Elegibilidade (§11–§12)

`UPDATE_VALUE` elegível sse: `initiationState = ACTIVE` ∧ `Sale ≠ CANCELADA` ∧ `billingType = PIX` ∧ `providerStatus ∈ {PENDING, OVERDUE}` ∧ **stale** (`value ≠ currentPayable`) ∧ **nenhuma operação ativa**. RECEIVED/CONFIRMED **nunca**; REFUNDED/CANCELLED/FAILED **não** sem semântica comprovada. **Só VALUE** neste slice (não dueDate/description/customer/billingType). Nota: o PUT do Asaas aceita `value` isolado (doc 154 §3, "value, dueDate, billingType, …" independentes) → nenhuma dependência obrigatória de dueDate; **se** um teste sandbox futuro provar que `value` sozinho é rejeitado, reportar (hoje sem evidência disso).

## 9. Fluxo (§13–§19) — resumo

TX1 claim (§13): locks canônicos → reler Sale → `currentPayable` → reler OnlinePayment → validar elegibilidade → garantir 0 operação ativa → INSERT operation `CLAIMED, targetValue=currentPayable, createdById=admin` → commit. **Sem HTTP na TX.** § GET-first (§14): se `provider.value == targetValue` → PUT count 0 → verify/QR/finalize. §15: se GET-first vê RECEIVED/CONFIRMED/REFUNDED/CANCELLED/FAILED/unknown → **não** PUT; reconciliar o fato do provedor localmente (ver §12 requisito de primitiva compartilhada). §16: se `value ≠ target` ∧ elegível → commit `PROVIDER_CALL_AUTHORIZED` (+`providerValueBefore`/`providerStatusBefore`/`providerCallAuthorizedAt`) → **então** PUT. §17: resposta do PUT **não é verdade final** — exigir GET posterior com `provider.value == targetValue`. §18 QR hard gate: só após value verificado, `GET pixQrCode` fresco; QR anterior NOT SAFE; se o fetch de QR falhar, operação **permanece não-terminal**, sem expor QR antigo. §19 finalize atômico: locks → reler operation/OnlinePayment/Sale → gravar `OnlinePayment.value` confirmado + QR fresco + status verificado (respeitando monotonicidade §30) + `operation=COMPLETED` — **atômico**.

## 10. Regra de exposição com operação aberta (§21) — HARD INVARIANT

Enquanto existir operação **não-terminal** (`CLAIMED`/`PROVIDER_CALL_AUTHORIZED`/`RECONCILE_REQUIRED`), o **QR/link NUNCA é utilizável**, **mesmo que `OnlinePayment.value == currentPayable`** — o provedor pode ter divergido do local durante uma operação incompleta. A derivação de exposição futura passa a ser:
```
exposable = (não stale-by-value)  ∧  (nenhuma operação não-terminal)
```
i.e. `isStalePayableCharge` **OU** operação-em-progresso ⇒ bloquear. (Requisito runtime do slice de implementação; hoje `isStalePayableCharge` só cobre value.)

## 11. Corrida crítica — Sale volta ao valor antigo (§22)

`local=100, target=70, PUT provider→70, finalize local falha, Sale volta →100`. Sem journal, `local 100 == Sale 100` pareceria segura embora `provider=70` → exposição de um QR de 70 como se fosse 100 (ou vice-versa). **Com schema59**, a operação não-terminal (`PROVIDER_CALL_AUTHORIZED`/`RECONCILE_REQUIRED`) **bloqueia a exposição** por §21, independentemente de value==value. **Teste de design obrigatório** para a implementação: reproduzir exatamente esta sequência e provar que o guard bloqueia.

## 12. Failure matrix (§48)

| Cenário | Estado durável | PUT retry? | QR exposto? | Recovery |
|---|---|---|---|---|
| crash após CLAIMED | CLAIMED | sim (1 PUT ainda não autorizado) | não | GET-first; autorizar ≤1 PUT |
| crash após PROVIDER_CALL_AUTHORIZED, antes do HTTP | PROVIDER_CALL_AUTHORIZED | **não** (cego) | não | GET-only |
| timeout/reset após PUT | RECONCILE_REQUIRED | não | não | GET-only |
| provider success + crash local | PROVIDER_CALL_AUTHORIZED | não | não | GET=target → QR → finalize (sem 2º PUT) |
| GET diz target | (segue) COMPLETED | n/a | só após QR | finalize |
| GET diz old (após authorized) | RECONCILE_REQUIRED | não sem garantia | não | GET-only; humano decide |
| GET unknown/erro | RECONCILE_REQUIRED | não | não | GET-only |
| QR fetch falha | permanece não-terminal | não | não | GET verify → GET QR → finalize |
| Sale muda durante sync (§20) | operação COMPLETED no seu alvo, mas charge segue stale-by-value | não encadeia | não (stale) | nova operação explícita |
| Sale volta ao valor antigo (§22) | operação não-terminal bloqueia | não | não | recovery da operação |
| webhook RECEIVED durante sync (§29) | fato do provedor preservado; PAY-13 barra conclusão em valor errado | — | — | finalize não regride status (§30) |
| sync concorrente A‖B (§31) | 1 operação ativa (índice parcial); B recebe `CHARGE_UPDATE_IN_PROGRESS` | 1 PUT máx | não | — |

## 13. Classificação de erro do PUT (§25–§26)

Reusar a filosofia fail-closed de `classifyAsaasHttpFailure` (allow-list DEFINITE), **recalibrada para PUT**: um 4xx só é `FAILED_DEFINITE` se provar que **o valor não mudou** (evidência documental do contrato de erro do PUT — hoje **inexistente** → tratar como AMBÍGUO). Matriz:

| Resposta ao PUT | mutação possível? | operação terminal? | retry? | GET recon? |
|---|---|---|---|---|
| falha local antes de authorized | não | FAILED_DEFINITE (nada enviado) | nova operação | não |
| authorized mas HTTP não enviado (crash) | incerto | RECONCILE_REQUIRED | não cego | sim |
| 400 estruturado (errors[]) provando value inalterado | não | FAILED_DEFINITE **só com base documental** | nova operação | recomendado |
| 401 estruturado | não (auth) | FAILED_DEFINITE | corrigir config | não |
| 403 / 404 / 409 / 422 | incerto | RECONCILE_REQUIRED | não | sim |
| 429 | incerto (pode ter aplicado) | RECONCILE_REQUIRED | não | sim |
| 5xx | incerto | RECONCILE_REQUIRED | não | sim |
| timeout / reset / JSON inválido / desconhecido | incerto | RECONCILE_REQUIRED | não | sim |

Sem garantia externa ⇒ `RECONCILE_REQUIRED`. **`FAILED_DEFINITE` só com prova positiva** de que a mutação não ocorreu.

## 14. Webhook × sync e monotonicidade (§29–§30)

Hard invariant: em qualquer ordem (webhook valor antigo/novo; antes/durante/depois do PUT/finalize), **o fato do provedor é preservado e conclusão da Sale em valor errado é impossível — PAY-13 é a última barreira**. O finalize do sync **não pode regredir** um status já persistido (ex.: `RECEIVED → PENDING` porque um GET antigo terminou depois do webhook). **Requisito de implementação registrado:** hoje **não existe** função canônica de monotonicidade/precedência de status (`mapAsaasStatus` só traduz); o slice de implementação deve introduzir uma ordem de precedência (ex.: RECEIVED/CONFIRMED > OVERDUE > PENDING; REFUNDED/CANCELLED/FAILED tratados à parte) e o finalize aplica o status verificado **só se não regredir** o persistido. Locks (§7) garantem que finalize e webhook não corram sobre a mesma OnlinePayment sem serialização.

## 15. Primitiva de reconciliação compartilhada (§15) — requisito registrado

GET-first pode descobrir RECEIVED/CONFIRMED/etc. O webhook já sabe reconciliar isso (PAY-13/PAY-10). **Hoje não há uma primitiva compartilhável** entre o webhook e uma reconciliação por GET. Requisito do slice de implementação: extrair a lógica de "aplicar fato do provedor + PAY-13" numa função reutilizável por webhook e por recovery GET. **Não implementar neste GO.**

## 16. UX e autorização (§32–§37)

- **initiate durante operação não-terminal (§32):** nunca devolve QR nem cria nova cobrança → `CHARGE_UPDATING` (CLAIMED/AUTHORIZED) ou `CHARGE_RECONCILIATION_REQUIRED` (RECONCILE_REQUIRED).
- **status público (§33):** só `stale` / `updating` / `paymentUnavailable`; **não** vaza erros do provedor, ids de operação nem internals.
- **admin (§34):** stale+elegível → "Cobrança desatualizada [Atualizar cobrança]"; CLAIMED/AUTHORIZED → "Atualizando cobrança…"; RECONCILE_REQUIRED → "Cobrança requer verificação" + ação segura **"Verificar estado"** (§36: só GET/QR/finalize; nunca PUT/DELETE/REFUND em estado ambíguo).
- **autorização (§35):** `UPDATE_VALUE` = **ADMIN** no primeiro slice; `createdById` gravado; OPERADOR não inicia mutação financeira externa.
- **histórico (§37):** o journal permite exibir data/tipo/alvo/ator/resultado no futuro sem depender de logs; UI complexa não é necessária agora.

## 17. Rollback boundary (§38) — crítico

- **Antes de qualquer operação schema59** (journal vazio): rollback de app para `e4ed398` é **seguro** (schema59 aditivo; a tabela nova fica órfã mas inofensiva).
- **Depois da primeira operação não-terminal — sobretudo após `PROVIDER_CALL_AUTHORIZED`:** um runtime que **não conhece o journal** (`e4ed398` e anteriores) pode considerar a cobrança utilizável só pelo value local, ignorando uma operação em progresso → **`e4ed398` NÃO é fallback cego seguro**. Recovery: **desabilitar o fluxo de pagamento afetado (feature gate/kill switch) → preservar schema59 + journal → reconciliar (GET-only) → forward-fix.** Nunca rollback cego.

## 18. Feature gate (§39)

Recomendação de **menor blast radius**: **reutilizar `Settings.asaasEnabled` como gate de aplicação do `UPDATE_VALUE`** (nenhum campo novo) — o slice de implementação lê o mesmo flag antes de permitir claim de sync, permitindo deploy do schema59/runtime com `UPDATE_VALUE` inicialmente inerte (nenhuma operação criada até validar) e habilitação posterior. Alternativa (env flag) rejeitada: não é persistida/observável no DB. **Não criar campo agora.** Ideal: deploy → validar saudável → habilitar sync.

## 19. Migração / backfill / delete / índices / retenção (§40–§43)

- **Migração (§40):** criar tabela nova + enum + relação; **0 operações existentes**; **nenhum backfill** das 3 OnlinePayments nem das CREATE do PAY-13a. Suficiente.
- **Delete (§41):** `onlinePayment` FK `onDelete: Restrict` (journal é histórico financeiro/auditável; não apagar em cascata); `createdBy` `onDelete: SetNull` (preserva a operação se o usuário sumir). Coerente com os modelos financeiros existentes.
- **Índices (§42):** `(onlinePaymentId, state)` (lookup de operação ativa + histórico por cobrança), `(state)` (scan de recovery), `(createdAt)` (auditoria); + o único parcial de operação ativa. Nada indiscriminado.
- **Retenção (§43):** operações COMPLETED = histórico de auditoria; **sem cleanup automático** neste slice.

## 20. Compatibilidade futura (§44–§45)

- **PAY-13b2 (§44):** o journal pode representar `DELETE`/`REPLACE` como novos tipos de operação (nova linha, mesma máquina de estados) **sem alterar** a semântica de `UPDATE_VALUE`. Não adicionar comportamento agora.
- **PAY-12/refund (§45):** o journal pode registrar o **fato externo** de um `REFUND` (a operação no provedor), mas isso **não substitui** um ledger contábil de devolução. Diferenciar: *external operation fact* (journal) ≠ *financial/accounting refund record* (ledger PAY-12). **Não misturar.**

## 21. Produção (§46–§47) — read-only

Canário 0 (op desde enable 0; total 3) → PAY-13a DEPLOYED / CANARY PENDING. Candidatos (Sale não-CANCELADA): eligible_stale_pending **0**, eligible_stale_overdue **0**, open_mismatched_received **0**. #80 OVERDUE/CANCELADA fora. Billing PIX 2 / CREDIT_CARD 1 / BOLETO 0. Nenhuma tabela journal/operation/refund existe. Runtime e4ed398/58, restarts 0.

## 22. Decisão final (§50)

| Pergunta | Resposta |
|---|---|
| schema59 architecture | journal `OnlinePaymentOperation` (1:N), aditivo |
| journal generic | **yes** (extensível por tipo; só UPDATE_VALUE ativo) |
| UPDATE_VALUE only in this release | **yes** |
| PAY-13a CREATE migrated | **no** (isolado, intocado) |
| durable mutative-call authorization | **yes** (`PROVIDER_CALL_AUTHORIZED` commitado antes do PUT) |
| max provider PUT per operation | **1** |
| one active operation per OnlinePayment | **yes** (índice único parcial + lock) |
| old QR blocked by open operation | **yes** (§21 hard invariant) |
| rollback boundary | seguro só antes da 1ª operação não-terminal; depois de `PROVIDER_CALL_AUTHORIZED`, `e4ed398` não é fallback cego → gate off + reconciliar + forward-fix |
| feature gate recommended | reutilizar `Settings.asaasEnabled` (sem campo novo) |

Requisitos de implementação registrados (não neste GO): primitiva de reconciliação compartilhada webhook×GET (§15); função canônica de monotonicidade de status (§30); extensão de `isStalePayableCharge`→exposição bloqueada por operação aberta (§21). Semântica do provedor que precisa de verificação sandbox: contrato de erro do PUT (para permitir `FAILED_DEFINITE` em algum 4xx) e `value`-only sem dueDate — **hoje sem evidência → fail closed / RECONCILE_REQUIRED**.

## 23. Veredito

- **runtime delta = 0 · schema delta = 0 · production mutations = 0.**
- **PAY-13a natural canary available** = NO. **PAY-13a status** = DEPLOYED / CANARY PENDING.
- **design verdict** = **schema59 DESIGN APROVADO PARA IMPLEMENTAÇÃO** (journal S2, UPDATE_VALUE-only, PAY-13a isolado, autorização durável de PUT, 1 PUT/operação, 1 operação ativa, QR bloqueado por operação aberta, rollback boundary e feature gate definidos). Nada aplicado.
- **recommended next GO** = "PAY-13b1 IMPLEMENTAÇÃO (schema59) — STAGING": migration aditiva (tabela + enum + índice parcial via SQL cru), claim/GET-first/authorize/PUT/verify/QR/finalize, guard de exposição por operação aberta, primitiva de reconciliação compartilhada, monotonicidade de status, `CHARGE_UPDATING`/admin "Atualizar cobrança"/"Verificar estado", testes da failure matrix + corrida "Sale volta ao valor antigo", gate por `asaasEnabled`, RED→GREEN — sem sandbox (fail-closed) ou com sandbox se houver chave. **Antes**, se surgir cobrança natural, adjudicar o canário PAY-13a. **PARAR.**
