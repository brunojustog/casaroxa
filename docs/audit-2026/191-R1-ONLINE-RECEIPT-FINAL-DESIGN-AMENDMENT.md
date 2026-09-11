# 191 — R1 ONLINE RECEIPT · FINAL DESIGN AMENDMENT — fee/net provenance + settlement validation order

**Data:** 2026-09-11 · **Produção (read-only):** runtime `2d11f5c`, schema **61**, `PaymentReconciliationCase` 41 BACKFILL / 0 LIVE · **Base:** docs [189](189-ONLINE-RECEIPT-MODEL-CHARACTERIZATION.md)/[190](190-R1-ONLINE-RECEIPT-DESIGN.md) · **Escopo:** DESIGN AMENDMENT ONLY — 0 código/migration/prod. `implementation authorized = NO`.

> **Este amendment SUPERSEDE o doc 190 §9/§13** no ponto fee/net: **descarta o fallback "estimativa (defaultFee) como no cartão manual"** e adota **fee/net UNKNOWN (nullable), nunca fabricado**. O resto do doc 190 permanece válido.

## §1 Canary — PASS
recon `origin=LIVE` = **0** (total 41) · PAY-13a = **0** · PAY-13b1 = **0**.

## §2 Ordem exata (código real)
**A) Webhook de sucesso** (`payment.service.handlePaymentWebhook`, 1 TX):
```
1. localizar OnlinePayment por asaasPaymentId; lock/reler OnlinePayment (+ Sale)  [ordem OnlinePayment→Sale]
2. persistir o fato do provedor: status=RECEIVED/CONFIRMED, paidAt, lastEventRaw (update/updateMany, ~1163–1183)
3. PAY-13 amount validation: comparar OnlinePayment.value × payable exigido (readCurrentPayableLocked)
   3a. mismatch  → PROVIDER_AMOUNT_MISMATCH case; Sale permanece ABERTA (fail-closed); FIM (não conclui)
   3b. late em CANCELADA (PAY-10) → CANCELLED case; FIM (não conclui)
4. se ok → concludeSaleCore(tx, sale.id, {})   ← única porta de conclusão
```
**B) `concludeSaleCore`** (sales.service ~810–890):
```
b1. find sale; se status ≠ ABERTA → return {concluded:false} (idempotente; NÃO chama readPayableState/assertSaleSettled)
b2. claim atômico updateMany(id, status=ABERTA → CONCLUIDA)   ← DECISÃO de conclusão
b3. se claim.count==0 → return (perdedor da corrida)
b4. [vencedor] computeIngredientConsumption → stockMovement.create (SAIDA)
b5. recomputeSaleTotals (totalPaid = Σ SalePayment.amount)
b6. [doc 184] detecção MANUAL_RECEIPT_UNVERIFIED (só source=MANUAL — §26 doc 190)
b7. applyEarnForSale (fidelidade)
b8. closed = findUniqueOrThrow; outbox de resgate
b9. return
```
**`assertSaleSettledForCompletion` é chamado SÓ em `completeSaleManually` (:992) e no path manual "marcar como entregue" (:1390) — NUNCA em `concludeSaleCore` nem no webhook.**

**Onde o provider receipt entra (R1):** passo **b4.5** — imediatamente após o claim vencedor (b2/b3) e **antes** de `recomputeSaleTotals` (b5), para que b5 recalcule `totalPaid` já incluindo o recibo. Toda a decisão de aceite (webhook passos 2–3 + claim b2) ocorre **antes**.

## §3 Invariante duro
Antes de criar `SalePayment source=PROVIDER`, todas as verificações que decidem "valor do provedor é válido" e "a venda pode concluir" usam estado **PRE-PROVIDER-RECEIPT**: o PAY-13 (webhook passo 3) roda **antes** de `concludeSaleCore`, e o claim (b2) não depende de `SalePayment`. ⇒ **o recibo do provedor NUNCA faz `assertSaleSettledForCompletion`/PAY-13 passar para si mesmo** — a autorização de aceite é estabelecida independentemente e antes.

## §4 assertSaleSettledForCompletion (respostas obrigatórias)
- **Onde é chamado hoje:** só `completeSaleManually` (:992) e o path manual de entrega de encomenda (:1390).
- **Sucesso online chama?** **NÃO.** O webhook chama `concludeSaleCore` diretamente, que **não** invoca `assertSaleSettledForCompletion`.
- **Com SalePayment=0, por que #104 conclui?** Porque a conclusão online é decidida pelo **claim atômico** `ABERTA→CONCLUIDA` em `concludeSaleCore` (b2), **gated a montante pelo PAY-13 do webhook** (value × payable) — não por `Σ SalePayment`/`assertSaleSettled`. Logo #104 concluiu com 0 SalePayment (sem checagem de settlement local).
- **R1 muda isso?** **NÃO.** R1 **não** passa a exigir `assertSaleSettledForCompletion` no online; apenas **adiciona** o recibo PROVIDER como consequência contábil **após** o claim. A porta de aceite continua sendo PAY-13 (webhook) + claim.

## §5 Snapshot pré-recibo (imutável na TX)
Capturado no webhook, **antes** de `concludeSaleCore`:
```
preReceiptTotalPaid       = Σ SalePayment.amount (só pré-existentes/manuais)
preReceiptSettlementTarget= basePayable − explicitDiscount (DATA-033/034)
preReceiptCurrentPayable  = preReceiptSettlementTarget − preReceiptTotalPaid
acceptedProviderAmount    = OnlinePayment.value
```
A autorização é `acceptedProviderAmount == valor exigido` avaliada **contra esse snapshot** (PAY-13). O recibo PROVIDER é criado depois com `amount = acceptedProviderAmount`.

## §6 Split (com a ordem real)
target 100, manual paid 40 → `preReceiptCurrentPayable = 60`; provider received 60 → PAY-13 valida `60 == 60` (contra o snapshot, antes do insert) → conclui → **b4.5 cria provider SP 60** → b5 `recomputeSaleTotals` → `totalPaid = 100`, `currentPayable = 0`. **Nota de implementação:** o PAY-13 atual deve comparar `value` contra o **remanescente** (`preReceiptCurrentPayable`), não o target cheio — o checkout online hoje paga o valor cheio; split-online é caminho a validar na implementação.

## §7 Valor errado
target 100, manual 40, `preReceiptCurrentPayable = 60`; provider received 100 → PAY-13 (passo 3, **pré-recibo**) detecta `100 ≠ 60` → **mismatch → PROVIDER_AMOUNT_MISMATCH case, Sale ABERTA (fail-closed), NÃO chama concludeSaleCore → NENHUM provider SP → NÃO conclui.** Nenhum passo posterior existe que possa criar o recibo (o insert está dentro de concludeSaleCore, que nunca é chamado no mismatch). Auto-validação impossível.

## §8 Fee/net — schema atual (tipos/defaults reais)
| campo | nullable | default | reports que usam |
|---|---|---|---|
| feePercent | não | 0 | (derivado; relatório de formas) |
| feeAmount | não | 0 | relatório formas de pagamento (coluna "Taxas") |
| netAmount | **não** | — | relatório formas ("Líquido"); recomputeSaleTotals (totalNet) |
| receivedAmount | **sim** | — | troco (PDV/caixa) |
`amount` (bruto) é o único campo usado pelo **settlement** (totalPaid/payable/DATA-034); `feeAmount`/`netAmount` são **reporting-only** (lucratividade/formas).

## §9 Fontes Asaas de fee/net
| fato | fonte | persistido local? | disponível no RECEIVED? | autoritativo? | opcional? |
|---|---|---|---|---|---|
| gross | `AsaasPayment.value` = `OnlinePayment.value` | **SIM** (coluna) | **SIM** | sim | não |
| fee | — (não existe no tipo `AsaasPayment`) | **NÃO** | não (só talvez cru em `lastEventRaw`) | — | — |
| net (`netValue`) | Asaas expõe `netValue` na API, **mas o tipo `AsaasPayment` NÃO o modela e o código NUNCA o lê** | **NÃO** | **não confiável** (só cru em lastEventRaw, não parseado) | provisório | **sim (pode faltar)** |
⇒ hoje o sistema **não** tem fee/net do provedor de forma tipada/confiável. Só `gross` + `billingType`.

## §10 Sem estimativa-como-fato — DECISÃO
Como `netValue` **não** é confiável/tipado e `fee` inexiste, **não** representar fee/net do provedor por estimativa `defaultFee` (isso seria estimativa indistinguível de fato — proibido). **Decisão = A (nullable-unknown):**
- Tornar **`feeAmount` e `netAmount` NULLABLE** (widening NOT NULL → nullable; existing rows permanecem non-null, sem backfill).
- Provider receipt: `feeAmount = NULL`, `netAmount = NULL` (**UNKNOWN**), `amount = gross` (exact).
- Reports tratam `NULL` como **"taxa/líquido não informado"** (contam o **bruto**; excluem de somas de taxa/líquido ou exibem "—"). `recomputeSaleTotals.totalNet` usa `COALESCE`/ignora NULL (net desconhecido não vira "net = bruto" silencioso).
- **Enriquecimento futuro (opcional, fora do 1º slice):** se/quando o webhook passar a parsear `netValue` (adicionando ao tipo `AsaasPayment` + coluna), um provider receipt pode receber fee/net **exatos** (`feeAmount = value − netValue`) — aí non-null com proveniência de provedor.
- **Provenance enum (Opção B)** é desnecessário no 1º slice: `NULL = desconhecido`, `non-null = informado` (a imprecisão pré-existente do cartão manual — estimativa non-null sem flag — **não** é alterada por este GO; §12).

## §11 Precisamos de fee/net na criação?
**NÃO para settlement** — `amount` (gross) basta para a verdade de liquidação (totalPaid/payable/DATA-034 usam só `amount`). fee/net é reporting. ⇒ criar o recibo com `amount` exato e `fee/net = NULL` (unknown) é **completo e verdadeiro** para o settlement; fee/net pode ser preenchido depois só com evidência (netValue) apropriada.

## §12 Estimativa do cartão manual NÃO é precedente automático
O cartão manual grava `feeAmount` **estimado** (`defaultFeePercentForMethod`) — uma **estimativa operacional** non-null, sem flag. Isso **não** autoriza repetir a aproximação para o provedor: (a) o provedor pode ter net **exato** (netValue) que o manual nunca tem; (b) gravar estimativa como se fosse a taxa real do provedor seria estimativa-como-fato. ⇒ **não equivalentes**; provider fee/net desconhecido = **NULL**, não estimativa. (A imprecisão pré-existente do cartão manual fica registrada como débito menor, fora do escopo deste GO.)

## §13 Consequências nos reports (por opção)
Com **A (nullable)**: relatório de formas de pagamento — provider rows contam em **gross received** (correto, corrige o undercount), e em **fees/net** aparecem como "—"/excluídas (não falsear net); lucratividade não ganha um net fictício; dashboards de "a receber" (usam `totalPaid`=Σ amount) ficam corretos. **Nunca** corrigir o undercount de gross criando erro silencioso em net/fees. (Com fee=0/net=gross — rejeitado — o relatório mostraria taxa 0 e lucro inflado para vendas online: exatamente o erro a evitar.)

## §14 Contexto do provedor é INTERNO
`concludeSaleCore` **não** aceita `source`/`onlinePaymentId`/`amount` livres de qualquer caller. O contexto do recibo do provedor entra como um parâmetro **interno** opcional, ex.:
```
concludeSaleCore(tx, saleId, { byUserId?, acceptedProviderSettlement?: { onlinePaymentId, amount, method } })
```
`acceptedProviderSettlement` é construído **somente** pelo fluxo webhook/PAY-13 já validado+locked (passos 2–3), após provar posse (OnlinePayment.saleId == saleId), estado (RECEIVED/CONFIRMED) e `amount == acceptedProviderAmount` do snapshot §5. Se presente, `concludeSaleCore` chama `ensureProviderSalePayment` em b4.5; se ausente, nenhum provider receipt.

## §15 Callers manuais não forjam provider receipt
`completeSaleManually` (:992), admin, ações de operador, paths de OrderRequest → chamam `concludeSaleCore` **sem** `acceptedProviderSettlement` ⇒ **não conseguem** criar `source=PROVIDER`. Prova: só o webhook constrói o objeto (a partir de um fato real do provedor). Manual sem fato do provedor = impossível forjar.

## §16 Conflito
Identidade do recibo do provedor = **fatos de dinheiro**: `{source=PROVIDER, saleId, amount, method, onlinePaymentId}`. Em colisão de `onlinePaymentId`:
- Se os fatos de dinheiro **casam** → no-op idempotente.
- Se **divergem** (sale/amount/method diferentes) → **FAIL CLOSED / reconciliation** (não criar 2º recibo, não mascarar).
- **fee/net NÃO fazem parte da identidade** (são reporting/UNKNOWN) ⇒ diferença de fee/net **nunca** cria 2º recibo e **nunca** falha; se um enriquecimento futuro trouxer `netValue` exato, pode **UPDATE** os campos fee/net do recibo existente (enriquecimento idempotente), não novo recibo.

## §17 #104 histórico
Não implementar. Qualquer criação histórica futura segue as **mesmas** regras: `amount` = gross verídico, `source=PROVIDER`, link exato à OnlinePayment, **fee/net = NULL** (não inventar taxa histórica com default moderno) — salvo se `netValue` histórico existir de forma confiável.

## §18 Schema conceitual final (pós-amendment)
```
enum SalePaymentSource { MANUAL, PROVIDER }

SalePayment.source          SalePaymentSource  NOT NULL DEFAULT 'MANUAL'   -- writer novo explícito (§44 doc 190)
SalePayment.onlinePaymentId String?            -- FK OnlinePayment ON DELETE RESTRICT
SalePayment.feeAmount       Decimal?           -- AGORA nullable (NULL = desconhecido)   [muda vs hoje NOT NULL default 0]
SalePayment.netAmount       Decimal?           -- AGORA nullable (NULL = desconhecido)   [muda vs hoje NOT NULL]
SalePayment.feePercent      Decimal?           -- idem (NULL quando fee desconhecido)     [muda vs hoje NOT NULL default 0]
-- amount, method, receivedAmount, notes, createdAt: inalterados

CHECK sp_source_shape: (source='MANUAL' AND onlinePaymentId IS NULL)
                    OR (source='PROVIDER' AND onlinePaymentId IS NOT NULL)
UNIQUE parcial: (onlinePaymentId) WHERE onlinePaymentId IS NOT NULL
FK: onlinePaymentId → OnlinePayment(id) ON DELETE RESTRICT ON UPDATE CASCADE
```
**Por que fee/net NÃO podem permanecer NOT NULL de forma verdadeira:** um provider receipt tem `amount` exato mas fee/net **desconhecidos**; manter NOT NULL forçaria `0`/`gross` (estimativa-como-fato). Tornar nullable é a mudança mínima que permite representar "desconhecido" sem mentir. Rows manuais existentes permanecem non-null (sem backfill; a nulabilidade só relaxa a constraint). Provenance enum (B) fica como opção futura se quisermos distinguir estimado-vs-exato também no manual (débito pré-existente, fora daqui).

## §19 Slice de implementação (menor, staging)
`schema support (source + onlinePaymentId + fee/net nullable + CHECK + UNIQUE + FK)` + `ensureProviderSalePayment` (contexto interno §14, amount=gross, fee/net=NULL) + `addSalePayment` grava `source=MANUAL` explícito + `removeSalePayment` bloqueia PROVIDER + detector MANUAL filtra `source=MANUAL` + ajuste de reports/recompute p/ fee/net NULL + regressões DATA-033/034/PAY-13/PAY-10/PAY-13b1 + matriz (doc 190 §46). **SEM** #104 backfill, #37 link, PaymentAdjustment, refund, PAY-13b2.

## §20 Decisões finais
```
exact settlement validation order = webhook[1 lock OP→Sale / 2 persist provider fact / 3 PAY-13 (3a mismatch fail-closed / 3b PAY-10) / 4 concludeSaleCore] → concludeSaleCore[b1 guard ABERTA / b2 claim CONCLUIDA / b3 loser / b4 stock / (b4.5 ensureProviderSalePayment) / b5 recomputeSaleTotals / b6 detector MANUAL / b7 loyalty / b8 outbox / commit]
assertSaleSettledForCompletion position = SÓ manual (completeSaleManually :992, entrega :1390); NUNCA online/concludeSaleCore
online success current behavior = conclui via claim atômico gated por PAY-13; NÃO usa assertSaleSettled/Σ SalePayment (por isso #104 conclui com 0 SalePayment)
pre-receipt snapshot = {preReceiptTotalPaid, preReceiptSettlementTarget, preReceiptCurrentPayable, acceptedProviderAmount} capturado no webhook antes de concludeSaleCore
self-validation prevented = SIM (PAY-13 no passo 3 + claim b2 são pré-recibo; recibo criado em b4.5)
fee exact source = nenhuma confiável hoje (fee não existe no tipo AsaasPayment)
net exact source = Asaas netValue existe na API mas NÃO é tipado nem lido; só cru/não-confiável em lastEventRaw
fee/net availability = INDISPONÍVEL de forma confiável no RECEIVED (só gross + billingType)
fee/net provenance strategy = A (nullable-unknown): provider fee/net = NULL; NUNCA estimativa-como-fato; enriquecimento futuro via netValue parseado (opcional)
provider receipt gross truth = amount = OnlinePayment.value (exact) — suficiente para settlement
provider actor truth = N/A (SalePayment sem campo de ator); origem = source=PROVIDER + nota
provider method truth = map(billingType): PIX→PIX, CREDIT_CARD→CARTAO_CREDITO, BOLETO→OUTRO
concludeSaleCore provider context design = param interno acceptedProviderSettlement, construído SÓ pelo webhook pós-PAY-13 (posse+estado+amount validados)
manual callers can forge PROVIDER receipt = NÃO (chamam sem acceptedProviderSettlement)
conflict metadata behavior = identidade = {source,saleId,amount,method,onlinePaymentId}; match=no-op, divergência de dinheiro=fail-closed; fee/net fora da identidade (diferença nunca forka/falha; pode UPDATE por enriquecimento)
final schema shape = §18 (fee/net/feePercent NULLABLE; source+onlinePaymentId+CHECK+UNIQUE+FK RESTRICT)
design blocker remaining = NENHUM (fee/net resolvido por nullable-unknown; settlement usa só gross)
schema ready = SIM
implementation authorized = NO
recommended implementation slice = §19
```

## Produção
**0 mutações** (só canary + leitura de código/schema).

**PARAR. Não implementar. Não criar migration.**
