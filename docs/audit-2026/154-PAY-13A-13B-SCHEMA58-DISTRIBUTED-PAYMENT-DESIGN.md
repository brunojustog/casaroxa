# 154 — PAY-13a + PAY-13b · Desenho schema58 · Claim durável de iniciação + recuperação + reemissão segura

**Data:** 2026-09-09 · **Tipo:** ARQUITETURA + DESENHO DE SCHEMA + CARACTERIZAÇÃO (sem migration, sem schema, sem runtime, sem produção, sem chamada mutativa ao provedor) · **Baseline:** runtime `1b0081f`, schema 57, 0 migrations pendentes (recon read-only 14:2xZ) · **Branch:** `fix/data-034-033`.

## 1. Modelo atual (schema 57, tabela `OnlinePayment` em prod)

| Campo | Tipo | Constraint | Observação |
|---|---|---|---|
| `id` | cuid | PK | nunca enviado ao provedor |
| `saleId` | text? | **UNIQUE** + FK Sale (cascade) | ⇒ 1 cobrança por venda para sempre (PAY-13b) |
| `raffleId` | text? | idx + FK (cascade) | N por rifa (entries por `RaffleEntry.onlinePaymentId`, hoje 0) |
| `orderRequestId` | text? | **UNIQUE** + FK (cascade) | sinal de encomenda: mesma limitação de reemissão |
| `asaasPaymentId` | text | **NOT NULL UNIQUE** | ⇒ impossível claim antes do HTTP (PAY-13a) |
| `asaasCustomerId`, `customerId` | text | NOT NULL (FK Customer restrict) | conhecidos antes do HTTP |
| `billingType`, `value`, `status` (default PENDING), `dueDate` | — | NOT NULL | conhecidos antes do HTTP |
| `invoiceUrl`, `pixPayload`, `pixQrCodeBase64`, `paidAt`, `lastEventRaw` | nullable | | preenchidos depois |
| índices | `(status, createdAt)`, `raffleId`, `orderRequestId`, `customerId` | | |

Relações singulares dependentes: `Sale.onlinePayment` (1:1 opcional) usada em `/vendas/[id]`, `pedido/[id]/comprovante`, `api/admin/kds`, `operational-order-orchestrator` (`concludedByPayment`), `sales.service` (2 selects), `getOnlinePaymentBySaleId` (`findUnique({saleId})`). `externalReference` enviado ao provedor: `sale.id` (venda), `raffle:<id>`, `orderRequest:<id>`. Webhook resolve por `asaasPaymentId` (`findUnique`), nunca por `saleId`/`externalReference`. Prod hoje: 3 linhas (RECEIVED 2, OVERDUE 1), todas com `asaasPaymentId`, `lastEventRaw` completo (inclui `externalReference`, `deleted`, `pixTransaction`, `paymentDate`).

## 2. Modos de falha (por que a "menor mudança" do doc 149 não basta)

| # | Cenário | Hoje | Cobre com `asaasPaymentId` nullable + `initiationState` (doc 149) | Precisa de mais |
|---|---|---|---|---|
| F1 | initiate ×2 concorrente | 2 cobranças no provedor, 1 local (PAY-13a) | ✔ (claim única por `saleId @unique`) | — |
| F2 | falha definitiva do provedor antes de criar | exceção, nada local | ✔ | transição para retry |
| F3 | timeout/reset após enviar | exceção; nada local; **retry cego cria 2ª cobrança** | ✔ parcial (linha CLAIMED) | estado ambíguo que **bloqueia** retry + recovery por correlação |
| F4 | provedor criou, app caiu antes de gravar `asaasPaymentId` | cobrança órfã invisível | ✔ parcial | recovery por correlação (`externalReference` único por tentativa) |
| F5 | cobrança obsoleta (stale) precisa de substituta | impossível (`saleId @unique`) — PAY-13b | ✘ (uma linha por venda) | **múltiplas tentativas por venda**, A preservada |
| F6 | OVERDUE/deleted/expirada precisa de reemissão | impossível | ✘ | idem + gate "provably no longer payable" |
| F7 | A substituída e paga depois | (n/a) | ✘ | roteamento por `asaasPaymentId` de A + exceção financeira |
| F8 | A e B pagas | (n/a) | ✘ | duplo recebimento externo preservado (DATA-030/PAY-12) |
| F9 | webhook legado (`externalReference = sale.id`) | ok | ✔ | manter roteamento por `asaasPaymentId` |

Conclusão: o desenho preliminar resolve F1–F4 mas não F5–F8; PAY-13a e PAY-13b pedem o **mesmo** schema (tentativas por venda), então devem ser desenhados juntos.

## 3. Capacidade do provedor (documentação oficial, somente leitura)

Fontes consultadas em 2026-09-09: `docs.asaas.com/reference/create-new-payment`, `/reference/update-existing-payment`, `/reference/delete-payment`, `/reference/restore-removed-payment`, `/reference/retrieve-a-single-payment`, `/reference/list-payments`, `/reference/obter-qr-code-para-pagamentos-via-pix`, `/docs/webhook-para-cobrancas`, `/docs/webhooks`. Páginas `/docs/idempotencia`, `/reference/payment-status`, `/reference/payment-object`, `/docs/cobrancas` → 404.

| Capacidade | Evidência | Valor |
|---|---|---|
| create-payment idempotency | spec de `POST /v3/payments` não documenta chave/header; página de idempotência inexistente | **NÃO (sem suporte documentado)** |
| lookup por `externalReference` | `GET /v3/payments?externalReference=…` ("Filters by the identifier used in the source system") | **SIM** |
| unicidade de `externalReference` | "Free search field"; nenhuma unicidade | **NÃO garantida** (lista pode devolver N) |
| update de cobrança PENDING | `PUT /v3/payments/{id}`: `value`, `dueDate`, `billingType`, `externalReference`, … — "only allowed for charges that are still awaiting payment or are already overdue" | **SIM** (PENDING e OVERDUE) |
| cancel/delete | `DELETE /v3/payments/{id}` → `deleted: true`; "the charge should no longer be presented as an active charge"; "should not be treated as a reversal, refund" | **SIM** (soft delete) |
| deleted pode virar RECEIVED depois? | doc: link não deve mais ser enviado; **não afirma** impossibilidade de pagamento do QR já emitido; `POST /v3/payments/{id}/restore` reativa com o **mesmo id** | **UNKNOWN** → não usar como garantia |
| OVERDUE pagável | QR Pix "expira 12 meses após a data de vencimento"; evento local `OVERDUE → RECEIVED` já observado (doc 148 §3); `PUT` permitido em overdue | **SIM** |
| FAILED pagável | local `FAILED` = CHARGEBACK_*/DUNNING_* (cobrança **já paga** e contestada) — não é "não paga" | **N/A** (nunca gate de reemissão) |
| create replacement | só via novo `POST` (nova cobrança, novo id); sem operação "substituir" | **SIM, manual** |
| webhook para deletada/restaurada | eventos `PAYMENT_DELETED`, `PAYMENT_RESTORED`, `PAYMENT_UPDATED`, `PAYMENT_OVERDUE`, `PAYMENT_BANK_SLIP_CANCELLED` existem | **SIM** (hoje ignorados localmente: `mapAsaasStatus` default → PENDING) |
| entrega de webhook (retries/ordem/duplicatas) | não documentado nas páginas acessíveis; recomenda idempotência | **UNKNOWN** (DATA-006 já trata duplicatas) |
| QR Pix após vencimento | válido 12 meses após `dueDate` (com chave Pix); "pode ser pago uma única vez" | pagável até expirar |

## 4. Alternativas de modelo

| | A · uma linha mutável por venda (schema 57 + `asaasPaymentId` nullable + `initiationState`) | **B · várias tentativas imutáveis-ish por venda (mesma tabela `OnlinePayment`)** | C · `PaymentIntent` (local) + `ChargeAttempt`/`OnlinePayment` (provedor) |
|---|---|---|---|
| correção | resolve PAY-13a; PAY-13b exige trocar `asaasPaymentId` A→B na mesma linha (perde A) — viola §3 do GO | resolve PAY-13a e 13b; cada cobrança externa = 1 linha preservada | idem B |
| auditabilidade | fraca (histórico só em `lastEventRaw`) | forte (linha por cobrança, `supersededById`) | forte |
| migração | mínima (2 colunas) | média: remover `saleId @unique`/`orderRequestId @unique`, índices parciais, 4 colunas, 1 enum, relação 1:N (`Sale.onlinePayments`) + view de compatibilidade `currentOnlinePayment` | alta: tabela nova, FKs, backfill duplo, todos os leitores mudam |
| roteamento de webhook | inalterado | inalterado (`asaasPaymentId` único parcial) | intent ↔ attempt, dois níveis |
| recovery do provedor | por `externalReference = sale.id` (ambíguo se houver várias) | por `externalReference = OnlinePayment.id` (1:1 com a tentativa) | idem |
| reemissão | ✘ | ✔ | ✔ |
| pagamento tardio de A | ✘ (A apagada) | ✔ (A resolve para A) | ✔ |
| refunds futuros (PAY-12) | ✘ | ✔ (por cobrança) | ✔ |
| risco | baixo | médio | alto (dois modelos para manter) |

**Recomendação: B.** Preserva o histórico financeiro por cobrança, resolve os dois findings com uma migration aditiva, mantém o roteamento atual do webhook e não introduz um segundo modelo. C só se valesse se houvesse intents sem cobrança (não é o caso: a intenção nasce e vira cobrança no mesmo fluxo).

## 5. Modelo selecionado (B) — schema58 mínimo

```prisma
enum OnlinePaymentInitiationState {
  CLAIMED               // TX1 gravou a tentativa; HTTP ainda não confirmado
  ACTIVE                // provedor confirmou (asaasPaymentId gravado); cobrança utilizável
  FAILED_BEFORE_CREATE  // provedor respondeu erro definitivo ANTES de criar (4xx de validação); retry permitido via nova tentativa
  RECONCILE_REQUIRED    // desfecho externo ambíguo (timeout/reset/crash pós-request): bloqueia nova criação até reconciliar
  SUPERSEDED            // substituída (stale/vencida/deletada) por outra tentativa; webhooks continuam resolvendo aqui
  LEGACY                // 3 linhas anteriores ao schema58 (externalReference = sale.id)
}

model OnlinePayment {
  // … campos atuais …
  saleId          String?          // @unique REMOVIDO → @@index([saleId])
  orderRequestId  String?          // @unique REMOVIDO → @@index (mesma regra de tentativa corrente)
  asaasPaymentId  String?          // NOT NULL → nullable; unicidade por índice parcial WHERE NOT NULL
  initiationState OnlinePaymentInitiationState @default(ACTIVE) // default só para o backfill; runtime sempre grava explicitamente
  claimedAt       DateTime         @default(now())
  providerConfirmedAt DateTime?    // TX2
  supersededById  String?          // tentativa que substituiu esta
  supersededAt    DateTime?
  externalReference String?        // o que foi/será enviado ao provedor (legado: sale.id; novo: OnlinePayment.id)
  sale            Sale?  @relation(fields: [saleId], references: [id], onDelete: Cascade)
  @@index([saleId]) @@index([orderRequestId]) @@index([initiationState, claimedAt])
}
// Sale.onlinePayment → onlinePayments OnlinePayment[]  (leitor "corrente" = helper currentOnlinePayment(sale))
```

SQL fora do alcance do Prisma (migration manual, `--create-only` + edição):
```sql
CREATE UNIQUE INDEX "OnlinePayment_current_sale_key" ON "OnlinePayment"("saleId")
  WHERE "initiationState" IN ('CLAIMED','ACTIVE','RECONCILE_REQUIRED');
CREATE UNIQUE INDEX "OnlinePayment_current_orderRequest_key" ON "OnlinePayment"("orderRequestId")
  WHERE "initiationState" IN ('CLAIMED','ACTIVE','RECONCILE_REQUIRED');
CREATE UNIQUE INDEX "OnlinePayment_asaasPaymentId_key" ON "OnlinePayment"("asaasPaymentId") WHERE "asaasPaymentId" IS NOT NULL;
ALTER TABLE "OnlinePayment" ADD CONSTRAINT "OnlinePayment_active_has_provider"
  CHECK ("initiationState" <> 'ACTIVE' OR "asaasPaymentId" IS NOT NULL);
```
Invariante **imposto pelo banco**: ≤ 1 tentativa corrente (CLAIMED/ACTIVE/RECONCILE_REQUIRED) por Sale e por OrderRequest; ≤ 1 linha por id do provedor; ACTIVE sempre com id do provedor. Prisma: índices parciais não são expressáveis no schema — ficam na migration SQL e o `findUnique({ where: { saleId } })` deixa de existir (vira `findFirst` com filtro de estado corrente). Modelagem verificada em schema descartável no Postgres de staging (2026-09-09): claims concorrentes para a mesma Sale → 1 sucesso + 1 `duplicate key … attempt_current_per_sale`; RECONCILE_REQUIRED bloqueia nova claim; SUPERSEDED libera; mesmo id do provedor em 2 linhas → violação; vários NULL → OK; 3 legados coexistem.

## 6. Duas máquinas de estado

`status` continua sendo **o status do provedor** (PENDING/RECEIVED/CONFIRMED/OVERDUE/REFUNDED/FAILED/CANCELLED; PAY-11 intocado). `initiationState` é **local**:

```
CLAIMED ──(HTTP 2xx, TX2)──────────────▶ ACTIVE ──(stale/vencida/deleted + reemissão)──▶ SUPERSEDED
   │                                        │
   ├─(4xx definitivo: charge NÃO criada)──▶ FAILED_BEFORE_CREATE          (webhooks de A continuam
   │                                                                         atualizando `status` de A)
   └─(timeout/reset/crash/5xx/ambíguo)───▶ RECONCILE_REQUIRED ──(recovery achou cobrança)──▶ ACTIVE
                                                 │                 └──(recovery provou inexistência)──▶ FAILED_BEFORE_CREATE
                                                 └──(admin decide)──▶ SUPERSEDED
LEGACY (3 linhas) ──(reemissão)──▶ SUPERSEDED
```
Writers autorizados: `initiateSalePayment` (CLAIMED → ACTIVE/FAILED_BEFORE_CREATE/RECONCILE_REQUIRED), job/ação de reconciliação (RECONCILE_REQUIRED → ACTIVE/FAILED_BEFORE_CREATE), `supersede` (ACTIVE/LEGACY/RECONCILE_REQUIRED → SUPERSEDED, na TX1 da tentativa substituta). Nenhum boolean solto: "corrente" = derivado do estado + índice parcial.

## 7. Concorrência (PAY-13a)

```
TX1 (curta):  SELECT Sale FOR UPDATE → currentPayable → tentativa corrente?
              ├─ ACTIVE e value == payable → devolve a existente (providerCalls 0)
              ├─ ACTIVE e stale → SUPERSEDED (§10) e segue
              ├─ CLAIMED/RECONCILE_REQUIRED → devolve "cobrança em criação/em reconciliação" (409, providerCalls 0)
              └─ nenhuma → INSERT CLAIMED {value, billingType, dueDate, externalReference = id}
COMMIT
HTTP POST /v3/payments {externalReference: attempt.id, value, dueDate, …}   ← fora de transação
TX2 (curta):  UPDATE attempt SET asaasPaymentId, status, invoiceUrl, pix*, providerConfirmedAt, initiationState=ACTIVE
COMMIT
```
Segundo caller concorrente: TX1 falha no índice parcial (P2002) → relê a tentativa corrente e devolve a mesma (`CLAIMED` ⇒ "aguarde, cobrança sendo criada" com polling; `ACTIVE` ⇒ dados). `providerCalls = 1` por venda, garantido pelo banco, não por JS. Transação nunca aberta durante o HTTP.

## 8. Ambiguidade externa (não chamar tudo de FAILED)

| Resposta do provedor | Cobrança criada? | Transição |
|---|---|---|
| 2xx com `id` | sim | ACTIVE |
| 4xx de validação (`errors[]`), 401/403 | não (definitivo) | FAILED_BEFORE_CREATE |
| 5xx, timeout, reset, DNS depois do envio, exceção após `fetch` | **desconhecido** | RECONCILE_REQUIRED |
| 2xx mas TX2 falhou / processo morreu | sim | permanece CLAIMED → tratado como RECONCILE_REQUIRED por tempo (`claimedAt` > N s sem `providerConfirmedAt`) |

`asaasPaymentId IS NULL` **nunca** autoriza retry por si só (§18).

## 9. Recuperação (provider success + local failure)

Correlação estável enviada **antes** do HTTP: `externalReference = OnlinePayment.id` (cuid único por tentativa). Recovery (job ou ação admin "Reconciliar cobrança"): `GET /v3/payments?externalReference=<attempt.id>` → 0 resultados ⇒ FAILED_BEFORE_CREATE (retry via nova tentativa); 1 resultado ⇒ TX2 tardia (grava id/status/QR, ACTIVE); >1 ⇒ RECONCILE_REQUIRED permanece + exceção administrativa (não deveria ocorrer: 1 tentativa = 1 POST). Como `externalReference` não é único no provedor, a busca é por igualdade exata do cuid (colisão impossível na prática) e o resultado é validado por `value`/`customer`. Se a API de listagem estiver indisponível: procedimento manual no painel Asaas (filtrar por referência = id da tentativa), registrar o id na linha via ação admin. Legado (`externalReference = sale.id`) não participa do recovery (já tem `asaasPaymentId`).

## 10. Reemissão (PAY-13b) e condições de retry

Retry de **criação** só em: FAILED_BEFORE_CREATE (nova tentativa) ou após recovery provar inexistência. Nunca em CLAIMED recente, RECONCILE_REQUIRED, ACTIVE.

Substituição (nova tentativa com a antiga SUPERSEDED) só quando a antiga é **comprovadamente não pagável ou não deve ser paga**:

| Situação da tentativa antiga | Reemitir? | Ação no provedor antes | Fundamento |
|---|---|---|---|
| ACTIVE/LEGACY, PENDING, `value ≠ payable` (stale) | **SIM** | `DELETE /v3/payments/{id}` (soft delete) **ou** `PUT value` (§3: permitido em pending/overdue) — política a decidir; a tentativa antiga vira SUPERSEDED **só após** confirmação do provedor; se o DELETE falhar → RECONCILE_REQUIRED | fato preservado; A continua roteável |
| OVERDUE | **NÃO por si só** (QR válido 12 meses; `OVERDUE → RECEIVED` já visto) | só com DELETE confirmado (`deleted: true`) | §10 do GO |
| `deleted: true` no provedor (PAYMENT_DELETED) | SIM (após registrar `deleted` localmente) | — | doc: não deve mais ser apresentada; **pagamento tardio de deletada = UNKNOWN** → mesmo tratamento de §11 |
| CANCELLED local (= deleted) | idem acima | — | sem garantia de impagabilidade → não é gate sozinho |
| FAILED local (chargeback/dunning) | **NÃO** (cobrança foi paga e contestada; é PAY-12/DATA-030) | — | — |
| RECEIVED/CONFIRMED com venda ABERTA (PAY-13 mismatch) | **NÃO** (exceção financeira; decisão humana) | — | PAY-13 |
| CLAIMED/RECONCILE_REQUIRED | NÃO (aguardar/reconciliar) | — | §8 |

`PAYMENT_DELETED`/`PAYMENT_RESTORED`/`PAYMENT_UPDATED` passam a ser mapeados (hoje caem em PENDING) — sem mudar a ordem de transições de PAY-11.

## 11. Roteamento de webhook e pagamentos tardios/duplos

- Hoje: `findUnique({ asaasPaymentId })` → **já é por identidade da cobrança**; com N tentativas por venda continua correto (índice parcial único). Nunca rotear por `saleId`/`externalReference` (não único).
- **A substituída paga** (SUPERSEDED + RECEIVED): claim DATA-006 em A, lock da Sale, PAY-13 compara `A.value` × payable atual → se A é stale ⇒ mismatch ⇒ exceção; se por acaso `A.value == payable` mas A não é a corrente ⇒ **nova regra**: tentativa não corrente nunca conclui automaticamente ⇒ exceção `SUPERSEDED_PAID` (mesmo contrato PAY-10/PAY-13: fato preservado, Sale intocada, push admin, ACK). Pré-condição: nunca deletar sem confirmação do provedor.
- **A e B pagas**: ambas RECEIVED preservadas; a primeira que casar payable conclui a venda (exactly-once pela claim da Sale), a segunda cai em exceção `DOUBLE_EXTERNAL_RECEIPT`; nenhum refund automático; contabilização/estorno = DATA-030 (alocação de recebimentos externos) e PAY-12 (estorno/void após recebimento). Interfaces: PAY-13a/b só criam/substituem cobranças; PAY-12 só estorna após recebimento; DATA-030 só aloca/contabiliza recebimentos.

## 12. Compatibilidade legado

As 3 linhas atuais (`#37` RECEIVED, `#80` OVERDUE em venda cancelada, `#104` RECEIVED) recebem `initiationState = LEGACY`, `externalReference = saleId` (copiado), `providerConfirmedAt = createdAt`. Webhooks delas continuam resolvendo por `asaasPaymentId`; `#80` (OVERDUE, cancelada) não é corrente (LEGACY não entra no índice parcial) e, se pagar tarde, cai em PAY-10 como hoje. Novas tentativas usam `externalReference = OnlinePayment.id`; nada quebra para as antigas.

## 13. Migration/backfill (não criar)

1. **Aditiva**: enum + colunas nullable (`initiationState` com default temporário `LEGACY`, `claimedAt` default `now()`, `providerConfirmedAt`, `supersededById`, `supersededAt`, `externalReference`); `asaasPaymentId` → nullable (DROP NOT NULL).
2. **Backfill determinístico**: `UPDATE … SET initiationState='LEGACY', externalReference=COALESCE(externalReference, saleId, 'raffle:'||raffleId, 'orderRequest:'||orderRequestId), providerConfirmedAt=createdAt WHERE asaasPaymentId IS NOT NULL` (3 linhas).
3. **Constraints depois do backfill**: DROP `OnlinePayment_saleId_key`, `OnlinePayment_orderRequestId_key`, `OnlinePayment_asaasPaymentId_key`; CREATE índices parciais + CHECK (§5); `initiationState` default → `ACTIVE` (ou sem default; runtime explícito).
4. **Prisma**: relação `Sale.onlinePayment` → `onlinePayments[]`; helper `currentOnlinePayment(sale)`; `getOnlinePaymentBySaleId` → `findFirst` corrente; leitores (`/vendas/[id]`, comprovante, KDS, orquestrador, `sales.service` ×2) migram para o helper.
5. **Locks/runtime**: tabela com 3 linhas — `ALTER` e índices são instantâneos; `ADD COLUMN` com default constante é metadata-only no PG ≥ 11; `DROP NOT NULL` toma `ACCESS EXCLUSIVE` por milissegundos. Sem `CREATE INDEX CONCURRENTLY` necessário. Deploy = migration + runtime na mesma release (leitores novos exigem colunas). Rollback: reverter imagem **e** `ALTER` inverso (recriar `saleId @unique` só é possível enquanto não houver 2 tentativas por venda — janela curta; por isso rollback deve ser decidido na observação #1/#2).

## 14. Estados de UX (não implementar)

| Estado | Fonte | Público (`PaymentClient`) | Admin (`/vendas/[id]`) |
|---|---|---|---|
| criando cobrança… | CLAIMED | spinner + polling do status da tentativa | "cobrança sendo criada" |
| cobrança disponível | ACTIVE, PENDING, value == payable | QR/link | linha informativa |
| cobrança desatualizada | ACTIVE/LEGACY, PENDING, value ≠ payable | "cobrança desatualizada — gerando nova" (auto-substituição se política DELETE/PUT confirmada) ou mensagem atual | banner âmbar + botão "Substituir cobrança" |
| pagamento recebido / em conferência | RECEIVED ∧ Sale ABERTA (PAY-13) ou SUPERSEDED_PAID / DOUBLE | tela atual "em conferência" | banner vermelho + detalhe da tentativa |
| criação com resultado incerto | RECONCILE_REQUIRED / CLAIMED antigo | "não conseguimos confirmar a cobrança; aguarde" (sem novo pagamento) | banner + botão "Reconciliar com o provedor" (consulta por referência) |
| cobrança precisa ser substituída | deleted/expirada | "gerar nova cobrança" | idem |

## 15. PAY-13c

`RECONCILE_REQUIRED`, `SUPERSEDED`+RECEIVED e RECEIVED∧ABERTA tornam **toda** exceção financeira consultável no banco (`WHERE initiationState='RECONCILE_REQUIRED' OR (status IN ('RECEIVED','CONFIRMED') AND sale.status='ABERTA') …`) — lista administrativa durável sem outbox novo. O push continua fire-and-forget; PAY-13c cai de "não durável" para "notificação não durável, estado durável" (severidade reduzida; permanece OPEN).

## 16. Plano de testes RED (futuro, com schema58 em staging)

1. initiate ×10 concorrente → 1 claim, `providerCalls = 1`, 9 recebem a mesma tentativa/409 seguro.
2. falha definitiva 4xx → FAILED_BEFORE_CREATE; nova iniciação cria tentativa 2; `providerCalls` 2 no total, 1 por tentativa.
3. timeout após envio → RECONCILE_REQUIRED; nova iniciação → 409, `providerCalls` 0.
4. provedor 2xx + TX2 falha (mock lança) → CLAIMED antigo; nova iniciação → 409; recovery por `externalReference` → ACTIVE com o id devolvido; `providerCalls` de criação 0 no recovery.
5. recovery com 0 resultados → FAILED_BEFORE_CREATE; depois retry permitido.
6. retry negado após ambíguo (RECONCILE_REQUIRED) mesmo com `asaasPaymentId IS NULL`.
7. substituição segura: ACTIVE stale → DELETE mock ok → SUPERSEDED + nova ACTIVE; webhook de A (RECEIVED) → exceção `SUPERSEDED_PAID`, Sale intocada.
8. OVERDUE sem DELETE confirmado → reemissão negada; com `deleted: true` → permitida.
9. CANCELLED/deleted → reemissão só após `PAYMENT_DELETED` registrado; pagamento tardio de deletada → exceção.
10. A e B pagas → exactly-once na conclusão, segunda = `DOUBLE_EXTERNAL_RECEIPT`, 0 refund automático.
11. legado: webhook para linha LEGACY (`externalReference = sale.id`) conclui/PAY-10 como hoje; `#80`-like OVERDUE cancelada → PAY-10.
12. índice parcial: 2ª tentativa corrente para a mesma Sale falha no banco mesmo com JS burlado (`prisma.$executeRaw`).
13. OrderRequest (sinal): mesmas regras (índice parcial por `orderRequestId`).

## 17. Fronteiras

PAY-11 (downgrade de RECEIVED por evento posterior): intocado; o schema não piora — `status` continua sendo o único campo do provedor e a claim DATA-006 permanece. PAY-12 (estorno após recebimento) e DATA-030 (alocação contábil de recebimentos externos): interfaces em §11, não implementados. SEC-DEP-02: fora. Sem migration, sem runtime, sem produção, sem chamada mutativa ao provedor neste GO.

## 18. Recon de produção (read-only)

runtime `1b0081f` (`lock 38d121c7…`), restarts 0, schema 57/0 pendentes; OnlinePayment 3 (RECEIVED 2, OVERDUE 1, PENDING 0), stale-high 0, stale-low 0, multi por venda 0, ABERTA com cobrança 0; constraints/índices conforme §1. 0 mutações.

## 18b. Adjudicação (GO SCHEMA58 + PAY-13a, 2026-09-09 — doc 155)

- **Alternativa B permanece o alvo de longo prazo**, mas o rollout é **faseado**: o schema58 implementa apenas a **claim durável 1:1** (PAY-13a) — `asaasPaymentId` nullable + `@unique` nativo, `initiationState` local {CLAIMED, ACTIVE, FAILED_BEFORE_CREATE, RECONCILE_REQUIRED} (sem `LEGACY`, sem `SUPERSEDED`), `claimedAt`, `providerBoundAt`, `externalReference`, `initiationError`; `saleId`/`orderRequestId` continuam UNIQUE e as relações 1:1.
- **Backfill**: as 3 linhas produtivas ficam `ACTIVE` (todas têm cobrança real), `claimedAt = providerBoundAt = createdAt`, `externalReference = saleId` (valor histórico); fatos financeiros intactos.
- **PAY-13b futuro** = sincronização/substituição: **preferência por `PUT` (update-in-place) de `value`/`dueDate` em PENDING/OVERDUE** (permitido pela doc oficial); `DELETE + nova tentativa` (e a eventual migração 1:N com `SUPERSEDED`) reservados para quando o update-in-place não for semanticamente adequado/suportado. **Política de QR**: após qualquer `PUT`, `GET payment` (validar `value`) → `GET /pixQrCode` de novo → persistir → só então expor; enquanto sincroniza, o QR em cache é inutilizável na UI. Nada disso está implementado.

## 19. Veredito

- **schema58 required = SIM** (PAY-13a e PAY-13b não são resolvíveis com segurança em schema 57).
- **Alternativa B** recomendada (várias tentativas por venda na própria `OnlinePayment`, `saleId`/`orderRequestId` sem UNIQUE + índices parciais de tentativa corrente, `asaasPaymentId` nullable com único parcial + CHECK, `initiationState` local separado do `status` do provedor, `externalReference = OnlinePayment.id` para novas tentativas, `supersededById`).
- **PAY-13a = DESIGNED / BLOCKED BY SCHEMA (schema58)** · **PAY-13b = DESIGNED / BLOCKED BY SCHEMA (schema58)**; PAY-13c severidade reduzida pelo estado durável, OPEN.
- **Próximo GO sugerido:** "SCHEMA58 — PAY-13a/13b MIGRATION + INITIATION CLAIM (staging)": migration aditiva + backfill + constraints, runtime TX1/HTTP/TX2, recovery por `externalReference`, supersede com DELETE confirmado, mapeamento de `PAYMENT_DELETED/RESTORED/UPDATED`, testes §16; decisão prévia necessária: política de substituição (DELETE vs `PUT value`) e política do QR já emitido.
