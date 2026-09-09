# 148 — PAY-13 · Cobrança online PENDING obsoleta (stale) — caracterização read-only

**Data:** 2026-09-09 · **Branch:** `fix/data-034-033` (sobre `e617a62`, doc 147) · **Escopo:** caracterização, sem fix, sem mutação de produção, sem chamada mutativa ao provedor · **Runtime delta:** 0 · **Schema delta:** 0 · **Prod mutations:** 0

> Regra do GO: PARAR após caracterizar. Não implementar o fix. Não cancelar/atualizar/criar cobrança no provedor. Não alterar produção. Não corrigir PAY-12/DATA-030. Não iniciar DATA-033-R.

## §1 Baseline (read-only, 2026-09-09T11:30:21Z)

| Item | Valor |
|---|---|
| Imagem em prod | `casa-roxa-gestao:release-20260908-data033-51b2de3`, restarts 0 |
| `/app/COMMIT` | `commit=51b2de3 lock_sha256=08bde82c…d275 build_date=2026-09-08T20:53:58Z` |
| Migrations | 57 aplicadas, 0 pendentes (schema 57) |
| Vendas / pagamentos | 167 Sale · 160 SalePayment (obs. #2 do doc 147) |
| OnlinePayment | total **3** (RECEIVED 2, OVERDUE 1; todos com `saleId`; raffle 0; orderRequest 0); billing PIX 2, CREDIT_CARD 1 |
| PENDING (qualquer alvo) | **0** |

Base de código analisada: worktree `F:\tmp\rcx-kds2` em `e617a62` (runtime idêntico a prod `51b2de3`; delta = docs/tests).

## §2 Modelo `OnlinePayment` (schema 57)

Campos: `id`, `saleId @unique`, `raffleId`, `orderRequestId @unique`, `asaasPaymentId @unique`, `asaasCustomerId`, `customerId`, `billingType` (PIX / CREDIT_CARD / BOLETO), `value Decimal(14,2)`, `status` (enum abaixo), `invoiceUrl`, `pixPayload`, `pixQrCodeBase64`, `dueDate`, `paidAt`, `lastEventRaw Json`, `createdAt`, `updatedAt`.

**Não existem**: valor esperado na criação separado do valor cobrado, `expiredAt`/`cancelledAt`/`invalidatedAt`, `replacedById`, `reconciliationState`, `externalReference` local (é enviado ao Asaas = `sale.id`, mas não persistido), event-id do webhook. `saleId @unique` ⇒ **no máximo 1 OnlinePayment por Sale**, para sempre (inclusive após OVERDUE/CANCELLED/FAILED).

## §3 Máquina de estados

`mapAsaasStatus` (`asaas.service.ts:288`): RECEIVED / RECEIVED_IN_CASH → RECEIVED; CONFIRMED → CONFIRMED; OVERDUE → OVERDUE; REFUND* → REFUNDED; CHARGEBACK* / DUNNING* → FAILED; PENDING / AWAITING_RISK_ANALYSIS / desconhecido → **PENDING** (default).

Transições efetivas no código (`handlePaymentWebhook`, `payment.service.ts:797`):

- **PENDING é não terminal**: qualquer evento posterior o sobrescreve.
- Evento "recebido" (RECEIVED/CONFIRMED): claim atômica `updateMany where status notIn [RECEIVED, CONFIRMED]` (DATA-006) → `paidAt = now`, `lastEventRaw = payload`; count 1 ⇒ `isReceivedNow` ⇒ `concludeSaleCore` na mesma tx. **OVERDUE → RECEIVED é permitido** (pagamento tardio de cobrança vencida conclui a venda).
- Evento não recebido (OVERDUE/CANCELLED/REFUNDED/FAILED/PENDING): `update status = newStatus` incondicional — inclusive **rebaixando RECEIVED** (= PAY-11, já OPEN; não é finding novo).
- Não há expiração local: `dueDate` é informativo; nenhum cron muda status por `dueDate` (o cron `cleanup-reservations` só trata reservas de SalesEvent). OVERDUE só chega via webhook.
- Nenhum caminho local leva a CANCELLED/REFUNDED: só o provedor.

Resposta ao GO: **PENDING é terminal? NÃO.** Estados: PENDING, RECEIVED, CONFIRMED, OVERDUE, REFUNDED, FAILED, CANCELLED (7).

## §4 Caminho de criação (`initiateOnlinePayment`, `payment.service.ts:195–382`)

1. Lê a Sale com `onlinePayment` incluído (**sem transação, sem lock**); nega se cancelada; valida propriedade (PAY-03/PAY-09 na rota `/api/public/payments/initiate`).
2. **Se já existe `sale.onlinePayment` (qualquer status)** → reusa: se PENDING e `billingType` diferente → `updateAsaasPaymentBillingType` (PUT `/v3/payments/{id}` só `billingType`); se PENDING PIX sem QR → refetch do QR. Devolve `value: Number(p.value)` **antigo**. Não recalcula `basePayable`, não compara, não cria nova cobrança — mesmo se OVERDUE/CANCELLED/FAILED.
3. Senão: `value = Number(computeBasePayable({ totalRevenue, couponDiscount }).toFixed(2))` (DATA-034, linha 311); mínimo R$ 5,00; `dueDate = now + Settings.asaasPaymentTtlHours`; `createAsaasPayment` (POST `/v3/payments`, `externalReference = sale.id`); depois `prisma.onlinePayment.create` com o `value` enviado.
4. Chamada externa e insert local **não são atômicos** entre si nem com a leitura da Sale.

Resposta ao GO: **valor da cobrança criada = basePayable atual (Σ itens − cupom) no instante da leitura; valor persistido local = o mesmo número (test §4 confirma 100 = 100).**

## §5 Writers que alteram o payable enquanto a cobrança está PENDING

| Writer | Lock Sale (DATA-033) | Consulta OnlinePayment? | Efeito na cobrança |
|---|---|---|---|
| `addSaleItem` (`sales.service.ts:466`) | `ensureEditable` (sem `FOR UPDATE`) | não | base sobe → **STALE_LOW** |
| `updateSaleItem` (:554) | sim (:564) + guarda retroativa (só `SalePayment`) | não | base desce → **STALE_HIGH** |
| `removeSaleItem` (:516) | sim (:523) + guarda retroativa | não | base desce → STALE_HIGH |
| `couponDiscount` | gravado só na criação (`public-order.service.ts:362`) | — | sem writer pós-criação |
| `recomputeSaleTotals` | — | não | nunca toca OnlinePayment |
| `cancelSale` (:960) | — | não | cobrança permanece (PAY-12 já cobre o caso RECEIVED) |

Nenhum writer verifica, invalida, atualiza ou sinaliza a OnlinePayment. A guarda retroativa de DATA-033 protege apenas `Σ SalePayment` (pagamento manual), **não** o valor prometido ao provedor.

## §6 STALE_HIGH (100 → 70) — reprodução controlada (staging)

Teste `tests/integration/pay-13-stale-pending-charge.test.ts` (asaas mockado; 0 chamadas reais):

- PENDING 100 → `updateSaleItem` reprecifica para 70 → edição **aceita**; Sale base 70; OnlinePayment **continua 100 PENDING**; 0 chamadas de atualização ao provedor.
- Variante por remoção: PENDING 130 (100+30) → remove item 30 → base 100, cobrança 130.
- `initiate` repetido após a edição devolve a **mesma** cobrança com `value 100` (sem chamada ao provedor, sem atualização).

## §7 STALE_LOW (100 → 130)

- PENDING 100 → `addSaleItem` +30 → base 130; cobrança continua 100. O cliente pode pagar **menos** que a venda e, pelo §8, a venda conclui mesmo assim.

## §8 Webhook contra cobrança obsoleta

`handlePaymentWebhook` **ignora `payload.payment.value`** para qualquer decisão (só o guarda em `lastEventRaw`); `concludeSaleCore` não tem gate de quitação (a F1.2 `assertSaleSettledForCompletion` é do fluxo manual/PDV, não do webhook).

| Cenário | Resultado observado |
|---|---|
| stale-high pago: PENDING 100, base 70, webhook RECEIVED 100 | Sale **CONCLUIDA**, 0 SalePayment, `totalPaid 0`, `totalDiscount` derivado 70, OnlinePayment RECEIVED value 100 / `lastEventRaw` 100; **sem exceção PAY-10, sem push admin** (venda estava ABERTA) |
| stale-low pago: PENDING 100, base 130, webhook RECEIVED 100 | Sale **CONCLUIDA** igualmente; `totalDiscount` 130; nenhuma exceção |
| RED (`it.fails`): pagamento de cobrança com `value ≠ basePayable` deveria gerar exceção administrativa | falha como esperado (comportamento futuro documentado) |

Consequências: o excesso (stale-high, +30) fica só no provedor — não vira SalePayment, não entra no caixa (DATA-030), não aparece em relatório; o déficit (stale-low, −30) é absorvido silenciosamente como "desconto" derivado. O fato externo é preservado (bom) mas invisível (ruim).

## §9 Múltiplas cobranças PENDING para a mesma venda

Impossível localmente (`saleId @unique` + reuso em `initiate`). A cobrança A permanece a única e "válida" com o valor antigo. **Não** há caminho para o cliente obter um QR novo após edição, vencimento ou cancelamento no provedor: `initiate` com OnlinePayment OVERDUE/CANCELLED devolve a cobrança antiga (teste §10 "OVERDUE existente"). Isso é um dead-end de UX/operacional (o operador precisaria criar cobrança fora do sistema).

## §10 Idempotência da iniciação

- Sequencial ×2 → 1 chamada ao provedor (reuso). OK.
- **Concorrente ×2** (`Promise.all`) → `providerCalls=2 fulfilled=1 rejected=1`: duas cobranças criadas **no provedor**, uma só persistida (P2002 em `saleId`), a segunda chamada falha depois da chamada externa. Cobrança órfã no Asaas com `externalReference = sale.id`; se o cliente pagar a órfã, o webhook não encontra `asaasPaymentId` local → `processed:false "Payment não encontrado localmente"` → dinheiro recebido sem venda concluída. **Subfinding PAY-13a** (novo, OPEN). Não há idempotency key nem claim local antes da chamada externa. O manual (`docs/manual/admin-encomendas.md:113`) já prevê "cancela uma manualmente no painel do Asaas" para encomendas — sintoma do mesmo padrão.
- Não há trava contra duplo clique no `PaymentClient` além do estado local; a rota pública é a superfície do PAY-13a.

## §11 Recon de produção (read-only, 11:30Z)

| Métrica | Valor |
|---|---|
| OnlinePayment total | 3 (sale 3 · raffle 0 · orderRequest 0) |
| PENDING | 0 (sale 0; vencidos por `dueDate` 0) |
| Classificação value × basePayable atual | **MATCH 3/3** — STALE_HIGH 0 · STALE_LOW 0 |
| `#37` | RECEIVED PIX 98,50 = base 98,50; CONCLUIDA; `totalPaid` 98,50; op 08-08 14:25:00 → pago 14:26:15; último item 14:24:46 (antes da cobrança) |
| `#80` | OVERDUE CREDIT_CARD 56,90 = base 56,90; Sale **CANCELADA** (08-21); cobrança nunca paga; `initiate` devolveria essa cobrança se a venda não estivesse cancelada |
| `#104` | RECEIVED PIX 9,90 = base 9,90; CONCLUIDA; **`totalPaid 0,00`** (conclusão pelo webhook sem SalePayment — é o `online_received_without_salepayment=1` do doc 147, contexto DATA-030, não PAY-13) |
| Vendas com >1 OnlinePayment | 0 |
| Vendas ABERTA com OnlinePayment | 0 |
| Histórico de mismatch | 0 (nas 3, `event_value = value = base`; nenhum item criado após `op_created`) |

Conclusão: PAY-13 **não tem ocorrência histórica em prod**; exposição atual = 0. Risco é prospectivo (checkout público em uso).

## §12 Capacidade do provedor (só pelo código do repositório)

`asaas.service.ts` exporta: `createAsaasCustomer`, `updateAsaasCustomer`, `createAsaasPayment` (POST), `updateAsaasPaymentBillingType` (PUT só `billingType`), `payAsaasPaymentWithCreditCard`, `getAsaasPixQrCode`, `getAsaasPayment` (GET), `ping`. `asaasCall` aceita GET/POST/PUT/DELETE genericamente, mas **não existe** função de cancelar (DELETE), atualizar valor (PUT `value`), estornar (refund) ou substituir.

| Capacidade | Status pelo código |
|---|---|
| Atualizar valor da cobrança PENDING | **UNKNOWN** (PUT existe só para `billingType`) |
| Cancelar cobrança | **UNKNOWN** (nenhuma chamada DELETE no repo) |
| Expirar antecipadamente | **UNKNOWN** |
| Substituir (cancelar + criar) | **UNKNOWN** (composição das duas acima) |
| Estornar | **UNKNOWN** |

Qualquer semântica que dependa de cancelar/atualizar exige verificação da API (fora do repositório) antes de ser escolhida — e teste contra sandbox, nunca prod.

## §13 Concorrência

- **edição × iniciação** (`Promise.all`): ambas passam; a cobrança nasce com o base que `initiate` leu **fora de qualquer lock** → `charge=100 base=70.00 stale=true` (stale desde o nascimento). O lock `FOR UPDATE` da Sale (DATA-033) **não cobre** `initiate` (não há tx nem lock nesse caminho).
- **edição × webhook** (×3): o `FOR UPDATE` de `updateSaleItem` serializa contra a claim de `concludeSaleCore` (ambas tocam a linha da Sale). Resultado sempre binário: ou a edição passa (revenue 70) e o webhook conclui stale, ou o webhook conclui primeiro e a edição é negada ("não pode ser editada"). Nunca meio-termo. O lock da Sale **cobre** a atomicidade, mas não a correção do valor.
- Resposta ao GO: o lock DATA-033 cobre edição×webhook (atomicidade), **não** cobre edição×initiate nem valida o valor em nenhum dos dois.

## §14 Ordem de locks

- Webhook: OnlinePayment (claim `updateMany`) → Sale (claim `concludeSaleCore`, `status ABERTA`) → SaleItem/StockMovement/Loyalty/Outbox.
- Editores/pagamento manual: Sale (`FOR UPDATE`) → SaleItem/SalePayment.
- `initiate`: sem transação (leitura da Sale → HTTP externo → insert OnlinePayment); não participa da ordem.
- Consistente com a ordem auditada no doc 146 (OrderRequest/OnlinePayment → Sale → SaleItem/SalePayment → Stock → Customer/Loyalty/Coupon → Outbox). **Sem ciclo.** Um fix que passe a ler/travar OnlinePayment dentro dos editores deve travar OnlinePayment **antes** da Sale para manter a ordem.

## §15 PAY-10 preservado

PAY-10 (venda não ABERTA recebe pagamento → fato preservado, zero sucesso ao cliente, push admin) permanece intacto: a claim de `concludeSaleCore` continua a única autoridade. O caso PAY-13 é o **complemento**: venda ABERTA recebe pagamento de valor **errado** — e hoje passa pelo caminho "feliz" (WhatsApp de sucesso ao cliente, sem push admin). O princípio "fato financeiro sempre registrado, efeitos decididos pelo resultado" se estende naturalmente: acrescentar "e pelo valor".

## §16 Relação com PAY-12 / DATA-030 / DATA-033

- **DATA-033/034** (cap manual): o cap nega pagamento manual de 100 sobre base 70 enquanto o webhook de 100 concluiria (teste §23). Superfícies distintas; o provedor não passa pelo cap — por desenho (fato externo). PAY-13 é o buraco que sobrou.
- **DATA-030** (online fora do caixa): stale-high/low agrava — o excesso/déficit não é sequer computável, porque OnlinePayment não gera SalePayment. Qualquer fix de PAY-13 que vire "exceção administrativa" precisa de onde registrar (mesmo requisito de DATA-030). Não corrigir aqui.
- **PAY-12** (cancelar venda paga online): ortogonal; `#80` mostra o espelho (CANCELADA com OVERDUE, sem problema).
- **PAY-11** (downgrade de RECEIVED): observado de novo em §3; permanece OPEN, fora de escopo.

## §17 Superfícies de UI com cobrança PENDING

- **Checkout público (`PaymentClient.tsx`)**: chama `initiate` na troca de método, faz polling em `/api/public/payments/by-id/{id}/status`, mostra `value`/`pixPayload` da resposta. Se a venda foi editada depois, o cliente vê e paga o valor **antigo**; nada o avisa.
- **`/vendas/[id]` (admin)**: mostra linha informativa "Pagamento online: STATUS · R$ X via TIPO" (`page.tsx:158–163`) e o banner PAY-10 se `lateAfterCancel`. **Não** compara com o base, **não** avisa stale, **não** bloqueia o editor de itens. Recomendação de UI mínima (sem fix): avisar quando `onlinePayment.status = PENDING` e `value ≠ base`.
- **Encomendas (`/encomendas`)**: sinal usa `depositRequiredCents` (fluxo separado, 0 ocorrências em prod); manual documenta cancelamento manual no Asaas para duplicata.

## §18 Opções semânticas

| Opção | Correção financeira | Falha de API | Concorrência | Idempotência | UX | Auditabilidade | Rollback | Provedor fora |
|---|---|---|---|---|---|---|---|---|
| **P1 Congelar**: com PENDING, negar edição de itens/cupom | ✔ valor sempre = base | n/a (sem chamada) | simples (mesmo lock da Sale; ler OnlinePayment antes) | n/a | ✘ operador não consegue corrigir pedido enquanto QR está vivo; precisa "invalidar" manual (que não existe) | ✔ | trivial | ✔ |
| **P2 Invalidar + recriar**: edição marca cobrança como inválida localmente; próximo `initiate` cria nova | ✔ | precisa cancelar no provedor (UNKNOWN); sem cancelar, cobrança antiga continua pagável → precisa reconciliação | claim local antes da chamada externa (resolve PAY-13a junto) | exige key/claim | ✔ cliente recebe QR novo | ✔ se houver `invalidatedAt` | médio | cobrança antiga fica viva |
| **P3 Atualizar in place**: PUT `value` no provedor a cada edição | ✔ se API permitir (UNKNOWN) | edição fica acoplada a HTTP externo (dentro/fora da tx?) | difícil (HTTP dentro do lock ou janela stale) | exige | ✔ | fraca (histórico de valores só em log) | difícil | ✘ edição bloqueada |
| **P4 Permitir + reconciliar**: aceitar stale; webhook compara `event.value` × base e desvia para exceção administrativa (não conclui / conclui com marcação) | ✔ detecta, não previne | n/a | usa claim atual | usa claim atual | cliente pode pagar valor errado e receber "sucesso" ou "aguarde" | ✔ (exceção explícita) | trivial | ✔ |

Análise: P3 é a pior (acopla edição a I/O externo; capacidade UNKNOWN). P1 sozinha bloqueia o operador sem saída (§9 mostra que não há como reemitir). P2 é a semântica "certa" a longo prazo, mas depende de cancelar no provedor (UNKNOWN) e de schema. **P4 é a única que fecha o buraco financeiro sem provedor e sem schema** e é pré-requisito de qualquer outra (a cobrança antiga pode ser paga em qualquer opção).

## §19 Decisão de schema e fix recomendado (NÃO implementar neste GO)

**Schema required = NÃO** para o mínimo viável. `expectedAmountAtCreation` é redundante (= `value`, §4); `invalidatedAt`/`replacedById` só fazem sentido com P2; `reconciliationState` só se DATA-030 for atacado junto. Não criar agora.

**Semântica recomendada: P4 agora + P1 parcial (aviso) — fechamento financeiro sem provedor:**

1. **Webhook (P4)**: em `isReceivedNow`, comparar `Decimal(payload.payment.value ?? local.value)` com `computeBasePayable` da Sale **dentro da tx, após a claim**. Se igual → fluxo atual. Se diferente → preservar o fato (RECEIVED/paidAt/lastEventRaw), **não** chamar `concludeSaleCore`, `console.warn [PAY-13]`, push admin ("Pagamento online de R$ X para venda de R$ Y — requer reconciliação"), zero mensagem de sucesso ao cliente (mesmo contrato de PAY-10; `PaymentClient` já sabe mostrar "aguarde"). Excesso/déficit ficam explícitos para decisão humana. Reusa a exceção derivável de PAY-10 (`OnlinePayment ∈ {RECEIVED, CONFIRMED} ∧ Sale ≠ CONCLUIDA`), então `/vendas/[id]` já tem banner.
2. **Editores (P1 leve)**: `updateSaleItem`/`removeSaleItem`/`addSaleItem` leem OnlinePayment (antes do lock da Sale, ordem §14); se PENDING → **permitir**, mas a resposta carrega aviso e `/vendas/[id]` mostra "Cobrança online de R$ X desatualizada (venda R$ Y)". Não negar (evita o dead-end de §9).
3. **`initiate`**: se `onlinePayment` existe, PENDING e `value ≠ base` → negar com mensagem clara ("Cobrança desatualizada; peça ao atendimento") em vez de devolver o QR antigo. Não recriar (P2 fica para depois, junto com capacidade de cancelar).
4. **PAY-13a**: claim local antes da chamada externa (`onlinePayment.create` provisório com `asaasPaymentId` temporário único, ou advisory lock por `saleId`) para garantir ≤ 1 chamada de criação por venda. Runtime only.
5. **Evolução (GO separado, fora deste)**: verificar na API Asaas cancel/update de cobrança; se existir, P2 com `invalidatedAt`/`replacedById` (schema) e reemissão para OVERDUE/CANCELLED.

Testes: promover o `it.fails` de §8 para GREEN; adicionar PAY-13a (`providerCalls === 1` em ×2 concorrente); regressão PAY-10 (venda cancelada continua sem sucesso ao cliente); DATA-033 suite intacta.

Runtime esperado do fix: `payment.service.ts` (webhook + initiate), `sales.service.ts` (aviso), `/vendas/[id]/page.tsx` (banner). Schema 0. Migrations 0.

## Anexos

- Teste: `tests/integration/pay-13-stale-pending-charge.test.ts` — **13 passed · 1 expected fail (14)**, execução 2026-09-09; saídas de corrida: `PAY-13a race: providerCalls=2 fulfilled=1 rejected=1`; `PAY-13 edit×initiate: charge=100 base=70.00 stale=true`.
- Recon prod: script `pay13-recon.sh` (só `SELECT`; log em scratchpad), 11:30:21Z–11:30:23Z.
- Chamadas mutativas ao provedor: **0** (mock em staging; nenhuma em prod). Mutações em prod: **0**.
