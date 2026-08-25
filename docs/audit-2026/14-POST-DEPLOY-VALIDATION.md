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

## DATA-006 / DATA-007 — pagamento online · PENDENTE
Aguardando o **primeiro pagamento online real** para validar read-only:
- OnlinePayment (status / `paidAt` / `asaasPaymentId`);
- Sale CONCLUIDA + `closedAt` + `closedById` **nulo** (esperado para online);
- exatamente uma baixa de estoque coerente com o modelo dos itens;
- exatamente um EARN de fidelidade quando aplicável (com cliente);
- webhook processado **1×**, sem duplicação concorrente.
