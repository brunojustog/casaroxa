# 14 — Validação produtiva pós-deploy (produção)

Deploy: `release-20260825-322e573` no ar desde 2026-08-25T19:34:30Z.
Verificações **read-only** sobre transações **reais** de produção.

## DATA-001 — conclusão atômica de venda de balcão · **PASS**
**Venda #103** · `saleId=cmt93fcbz0001phi5d9069xwj` · fonte LOJA (balcão) · criada 20:04:08Z · fechada 20:06:18Z.

| Critério | Observado |
|---|---|
| Status final | **CONCLUIDA** |
| `closedAt` | 20:06:18Z |
| `closedById` | Bruno (ADMIN) — operador válido |
| **Estoque** | Os `StockMovement` (`referenceType=SALE`, `referenceId=saleId`) e suas quantidades **corresponderam exatamente ao modelo de estoque esperado para os itens da venda, sem duplicidade.** *(Não se assume "1 movimento por item" como regra global — o número de baixas segue a composição/ficha de cada item.)* Nesta venda: itens Provolone Desidratado (1 un) e Queijo Palito (0,246 kg) → baixas coerentes com o esperado, cada uma única (teste de duplicidade por ingrediente = vazio). |
| Duplicidade | Nenhuma |
| Fidelidade (EARN) | **Não validada nesta venda** — a venda **não tinha cliente vinculado**, então EARN não se aplica. |
| Erros nos logs | Nenhum |

**Conclusão:** a venda concluiu uma única vez, com baixas de estoque coerentes com o modelo esperado e sem duplicação — comportamento garantido pelo DATA-001. **Primeira validação produtiva do fluxo de balcão: PASS.**

## DATA-006 / DATA-007 — pagamento online de ponta a ponta · **PASS**
**Venda #104** · `saleId=cmt93zri0000ophi544wc7vx6` · fonte SITE · criada 20:20:00Z · fechada 20:20:36Z.
Pagamento: `OnlinePayment=cmt93zti4000sphi5be25htbt` · `asaasPaymentId=pay_02p7ma7bbzwrmjf5`.

| Critério | Observado |
|---|---|
| OnlinePayment | status **RECEIVED**, `paidAt` 20:20:36Z, `asaasPaymentId` presente |
| Sale | **CONCLUIDA** via webhook (`closedAt` = `paidAt` = 20:20:36Z) |
| `closedById` | **nulo** — esperado para online (sem operador) ✅ |
| **DATA-007 · estoque** | `StockMovement` (`referenceType=SALE`) e quantidades **corresponderam exatamente ao modelo de estoque esperado para os itens, sem duplicidade** (item: Bolacha Leite Ninho c/ Goiaba 150g, 1 un → 1 baixa coerente). Antes do fix, venda online paga **não** baixava estoque. |
| **DATA-007 · fidelidade** | **1 EARN** (9 pontos), cliente vinculado. Antes do fix, online **não** creditava fidelidade. |
| **DATA-006 · webhook (operação normal)** | **exatamente 1** OnlinePayment para a venda; **1** baixa e **1** EARN → webhook processado **uma única vez, sem duplicidade**. Isto confirma o **funcionamento normal em produção**. A **resistência à concorrência** (webhooks simultâneos) foi comprovada pelo **teste concorrente em staging** (`data-006-webhook-concurrent.test.ts`) — **não** provocamos concorrência artificial em produção. |
| Erros nos logs | Nenhum |

**Conclusão:** a venda online concluiu uma única vez pelo caminho unificado (`concludeSaleCore`), com baixa de estoque coerente com o modelo esperado e crédito de fidelidade únicos. **DATA-007: validação produtiva completa (PASS).** **DATA-006: operação normal em produção confirmada sem duplicidade** (resistência à corrida validada em staging).

---

## Resumo
| Finding | Validação | Onde |
|---|---|---|
| DATA-001 | **PASS** — balcão, conclusão atômica sem baixa dupla | produção (venda #103) |
| DATA-007 | **PASS** — online baixa estoque + fidelidade (caminho unificado) | produção (venda #104) |
| DATA-006 | **Operação normal confirmada sem duplicidade** em produção (#104); **resistência à concorrência** validada em **staging** (teste concorrente) | prod #104 + staging |

> **LOTE 1 encerrado operacionalmente** (DATA-001..007): correções no ar em produção, migração aplicada, e validação produtiva das rotas críticas (balcão + online) concluída. DATA-002/003/004/005 continuam cobertos pelos testes de integração verdes no gate de release.
