# 07 — Mapa de side-effects da conclusão de venda (entregável B)

> Pré-requisito do DATA-007: entender o domínio **antes** de propor correção. Não substituir um `update` por `concludeSale` às cegas.
> Fonte: leitura de código (read-only). Citações `arquivo:linha`.

## Funções
- **Canônica (balcão/imediato):** `concludeSale(saleId, userId)` — `sales.service.ts:628-695`. Tudo em **um `prisma.$transaction`** (aberto em :631); só o WhatsApp fica fora (I/O externo nunca dentro de tx).
- **Online (webhook Asaas):** `handlePaymentWebhook(payload)` — `payment.service.ts:746-830`. **Dois `update` soltos, sem transação.**
- Cartão transparente `paySaleWithCreditCard` (`payment.service.ts:641-732`) **reusa** o webhook (chama `handlePaymentWebhook` em :722-726) → herda as mesmas lacunas.

## Side-effects do balcão (`concludeSale`), em ordem
| # | Efeito | Local | Na tx? |
|---|---|---|---|
| 0 | Validações (existe, status==ABERTA, ≥1 item) → `BusinessError` | `sales.service.ts:632-642` | sim |
| 1 | **ESTOQUE** — explode item→ficha→ingredientes (e combo→produtos→fichas) e cria **1 `StockMovement` SAIDA por ingrediente** (`referenceType="SALE"`, `referenceId=saleId`) | `:644-658` (explosão :567-626) | **sim** |
| 2 | `recomputeSaleTotals` (revenue/cost/paid/fees/net/discount) | `:660` | sim |
| 3 | **STATUS** → `CONCLUIDA`, `closedAt`, **`closedById=userId`** | `:661-668` | sim |
| 4 | **FIDELIDADE** — `applyEarnForSale`: credita `floor(revenue−couponDiscount)` pontos, cria `LoyaltyTransaction` EARN; a cada 100 pts gera `Coupon` FIXED R$10 + REDEEM | `:672`; `loyalty.service.ts:36-129` | **sim** |
| 5 | **WhatsApp** — só se fidelidade gerou cupom de resgate: `sendText` `LOYALTY_REDEEM` | `:677-692` | **não** (fire-and-forget) |

**Balcão NÃO faz:** caixa (CashSession/CashMovement — venda em dinheiro não entra na gaveta automático), KDS/SalesEvent/progress, push, e-mail, relatórios (on-read), rifa, **consumo de cupom** (o `couponDiscount` já vem gravado antes), logs/AiUsageLog.

## Caminho online (webhook) quando `PAYMENT_CONFIRMED`/`RECEIVED` para uma Sale
| Passo | Local | Tx |
|---|---|---|
| `findUnique(OnlinePayment)` (com sale+customer, raffle, orderRequest) | `payment.service.ts:755-762` | — |
| flags `wasReceived`/`isReceivedNow`/`isExpiredNow` (do valor LIDO) | `:766-775` | — |
| `OnlinePayment.update` (status, paidAt, lastEventRaw) | `:777-784` | update solto |
| **STATUS** Sale → CONCLUIDA + closedAt (**sem `closedById`**), só se `sale.status==ABERTA` | `:788-796` | update solto, **separado** |
| **WhatsApp** `PAYMENT_RECEIVED` se `customer.phone` | `:797-806` | fire-and-forget |

## Tabela comparativa — o núcleo do DATA-007
| Side-effect | Balcão | Online (webhook) | Diverge? |
|---|---|---|---|
| Status → CONCLUIDA | Sim (+closedById) | Sim (**sem closedById**) | parcial |
| **Baixa de estoque (SAIDA)** | **Sim** | **NÃO** | **SIM — crítico** |
| **Fidelidade/pontos/cupom-resgate** | **Sim** | **NÃO** | **SIM — crítico** |
| recompute totais | Sim | Não | sim |
| Caixa | Não | Não | não |
| KDS/SalesEvent | Não | Não | não |
| WhatsApp | Só em resgate | Sempre (PAYMENT_RECEIVED) | sim (por design) |
| Push / E-mail / Relatórios | Não | Não | não |
| Consumo de cupom | Não | Não | não |
| `lastEventRaw` log | Não | Sim | sim |
| **Atomicidade** | 1 `$transaction` | **2 updates soltos, sem tx** | **sim** |

**DATA-007 confirmado:** pedido pago online (PIX via webhook ou cartão via `paySaleWithCreditCard`) fica CONCLUIDA **sem baixar estoque e sem creditar fidelidade**. `concludeSale` é o **único** caminho que dispara estoque+fidelidade; o webhook não o chama nem replica.

## Implicação para a correção (não aplicar ainda)
Unificar a conclusão online no caminho do `concludeSale` **não é** trocar um `update` por outro: `concludeSale` exige `userId` (autor), roda validações (status==ABERTA, ≥1 item) e assume contexto transacional. Opções a avaliar no LOTE 1:
1. Extrair um `concludeSaleCore(tx, saleId, {byUserId?})` chamável pelos dois caminhos, tornando `closedById` opcional (venda online não tem operador) e envolvendo o webhook numa `$transaction`.
2. Idempotência de estoque/fidelidade por venda (já existe guarda de EARN por `saleId` em `loyalty.service.ts:56-60`; estoque precisaria de guarda equivalente por `referenceId=saleId`) — evita baixa dupla se ambos os caminhos rodarem.
3. Tratar rifa/encomenda (ramos não-Sale do webhook) sem regressão.

## Idempotência do webhook (base do DATA-006)
- **`asaasPaymentId @unique`** (`schema.prisma:1698`) → 1 registro por cobrança.
- **Guarda de transição:** efeitos só sob `isReceivedNow` (`payment.service.ts:768-771`) + `sale.status==ABERTA` (:788). ⇒ duplicata **sequencial** = no-op (idempotente).
- **Ponto fraco (DATA-006):** leitura das flags e os dois `update` rodam **fora de `$transaction` e sem lock de linha** → dois webhooks **concorrentes** leem `wasReceived=false` antes de qualquer escrita e executam os efeitos 2×. Ver `tests/integration/data-006-webhook-concurrent.test.ts`.
