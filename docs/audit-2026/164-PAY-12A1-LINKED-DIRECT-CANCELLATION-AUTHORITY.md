# 164 — PAY-12a.1 · Autoridade da encomenda no cancelamento direto (gate final antes do RC PAY-12a)

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` (rc `rc/data-034-033`) · **Commit:** `2199da8` (sobre PAY-12a `6c444b5`) · **Produção:** runtime `a69814d`, schema 58 (intocada; sem deploy) · **PAY-13a:** DEPLOYED / CANARY PENDING · **Schema delta:** 0 · **Migrations:** 58 · **Mutações em produção por este GO:** 0.

Escopo: fechar o caminho inverso ao PAY-12a. O doc 163 corrigiu **W3** (encomenda → cancela Sale pelo core). Este GO prova e corrige **W1/W2** (cancelamento direto da Sale vinculada), garantindo que nenhum writer autorizado termine em `Sale CANCELADA + OrderRequest ativa`. Não deploya, não implementa refund, não altera schema, não toca PAY-13a/b.

## 1. Reprodução do W1 vinculado (§1) — bug confirmado

No candidato `6c444b5`, `cancelSale` era `prisma.$transaction(tx ⇒ { checks; cancelSaleCore(tx,…) })`. `cancelSaleCore` **não lê nem escreve OrderRequest** (só estoque, fidelidade, reserva — verificado por inspeção e pelos testes). Logo, cancelar diretamente uma Sale vinculada a uma encomenda PRONTA:

| Antes (W1 linked, `6c444b5`) | valor |
|---|---|
| Sale final | CANCELADA |
| OrderRequest final | **PRONTA (inalterada)** → **DIVERGÊNCIA** |
| stock reversal | 1 (AJUSTE `SALE_CANCEL`) |
| loyalty reversal | 1 (REVERSAL, DATA-019) |
| `cancelledById` | ator |

A divergência `Sale CANCELADA + OrderRequest PRONTA` é reachável pela UI: `SaleStatusBar` renderiza o botão "Cancelar" **mesmo para vendas de encomenda** (só o botão *Concluir* é escondido para vínculo, doc DATA-032), chamando `cancelSaleAction → cancelSale`. Também pela tool de IA `cancel_sale` (por número/id, qualquer venda).

## 2. Correção (§6–§7) — alternativa B, autoridade da encomenda

`cancelSale` passou a detectar o vínculo antes de qualquer efeito:

```
link = Sale.orderRequest (id, status)
se Sale já CANCELADA → BusinessError (contrato W1 preservado)
se link ∈ {PENDENTE, APROVADA, EM_PRODUCAO, PRONTA} (ativo):
    delega → setOrderRequestStatus(link.id, "CANCELADA", userId)   [orchestrator existente]
    → cancela OrderRequest → Sale (via cancelSaleCore) na ordem de locks OrderRequest→Sale
senão (sem vínculo ou encomenda terminal):
    transação direta → cancelSaleCore  [caminho canônico existente]
```

- **Alternativa B** escolhida (não a A "negar") porque preserva a UX atual: o botão "Cancelar" de `/vendas/[id]` e a tool de IA continuam funcionando, mas agora convergem OrderRequest + Sale atomicamente, sem exigir que o operador vá à tela de encomendas. **Sem terceiro fluxo** (reusa `setOrderRequestStatus` + `cancelSaleCore`), **sem inversão de locks** (a delegação usa a ordem estabelecida OrderRequest → Sale), **sem duplicação de lógica**.
- **Encomenda terminal** (ENTREGUE/CANCELADA/RECUSADA) não tem autoridade ativa → cancelamento direto canônico. `Sale CANCELADA + OrderRequest ENTREGUE` (reversão pós-entrega) **não** é a divergência proibida (§4 mira estados *operacionais ativos/não-terminais*); é permitida como correção administrativa e já ocorre em produção (#131/ER-42).
- Delegação usa `await import("./order-request.service")` (import dinâmico) para evitar ciclo de módulos, mesmo padrão de `releaseSalesEventReservation`.
- Nota de UX: ao cancelar uma Sale vinculada ativa por `/vendas`, o `cancelReason` gravado é "Encomenda cancelada" (a encomenda é a autoridade); o motivo digitado no `/vendas` não é propagado (o orchestrator não recebe motivo). Aceitável e auditável.

## 3. Resultados medidos (staging)

| Caso | Sale | OrderRequest | estoque | fidelidade | ator | divergência |
|---|---|---|---|---|---|---|
| **W1 linked** (PRONTA + Sale CONCLUIDA) → `cancelSale` | CANCELADA | **CANCELADA** | AJUSTE 1 | REVERSAL 1 | ✓ | **0** |
| **W1 linked open** (APROVADA + Sale ABERTA) → `cancelSale` | CANCELADA | CANCELADA | 0 | 0 | ✓ | 0 |
| **W2 AI** (`cancel_sale` tool, EM_PRODUCAO + CONCLUIDA) | CANCELADA | CANCELADA | AJUSTE 1 | — | ✓ | 0 |
| **terminal** (ENTREGUE) → `cancelSale` | CANCELADA | ENTREGUE (intacta) | AJUSTE 1 | — | ✓ | 0 (terminal ≠ ativo) |
| **W3** (encomenda → cancelar) | CANCELADA | CANCELADA | AJUSTE 1 | REVERSAL 1 | ✓ | 0 |

`operational authority` = OrderRequest (para vínculo ativo). `final lock order` = OrderRequest → Sale (sem inversão em nenhum writer).

## 4. Concorrência (§9) — ×10

`cancelSale(saleId)` direto ‖ `setOrderRequestStatus(orId, "CANCELADA")` no mesmo par vinculado, 10 rodadas: ambos convergem para o claim DATA-010B da OrderRequest (o direto delega ao mesmo orchestrator). **stock reversal = 1, loyalty reversal = 1, estados finais convergentes (Sale + OrderRequest CANCELADA), deadlock = 0** em todas as rodadas. `Sale CANCELADA + OrderRequest ativa` = 0 ao final.

## 5. Hard invariant (§4) e W3 (§10)

Após esta correção, **nenhum writer autorizado** (W1 `/vendas` cancel, W2 IA, W3 encomenda, W4 reject-PENDENTE, W5 cleanup-reserva) consegue produzir `Sale CANCELADA + OrderRequest não-terminal`: W1/W2 delegam à autoridade; W3 já cancela ambos (doc 163, inalterado — regressão verde); W4 só toca PENDENTE (sem Sale com efeitos); W5 só cancela Sale ABERTA de reserva expirada sem pagamento capturável (nunca via encomenda). Teste `anyDivergent()` = 0 em todos os cenários.

## 6. UI/server boundary (§8)

Callers reais de `cancelSale`: `cancelSaleAction` (`/vendas/[id]` via `SaleStatusBar`; `/pdv` via `PdvClient` — vendas LOJA, nunca vinculadas) e a tool de IA `cancel_sale` (`tools.write.ts`). Todos passam por `cancelSale`, agora com a autoridade embutida no serviço — **nenhum endpoint/action contorna** a autoridade da encomenda. `SaleStatusBar` segue mostrando o botão "Cancelar" para vendas de encomenda, mas o efeito agora é convergente (poderia futuramente linkar à encomenda; fora deste escopo).

## 7. PAY-12 exceção (§11) — inalterada

`classifyCancelledReceipt`, banner `/vendas/[id]` e badge `/vendas` idênticos ao doc 163. Nenhuma mudança em pagamentos, refund, caixa ou relatórios. PAY-12 permanece MITIGATED / refund-reconciliation primitive OPEN.

## 8. Produção (§12–§13) — read-only

- **Divergência histórica ativa** (`Sale CANCELADA + OrderRequest não-terminal`): **0**. Inverso (`OrderRequest CANCELADA + Sale viva`): 0. Único par CANCELADA+encomenda: **#131 / ER-42 com OrderRequest ENTREGUE** (terminal, `cancelledById` presente) — reversão pós-entrega, dentro do boundary permitido; não reparar.
- **Canário:** `OnlinePayment` desde `CANARY_ENABLE_AT` = **0** (total 3). Runtime `a69814d`/58, restarts 0, migrations 58. Sem cobrança natural → PAY-13a segue DEPLOYED / CANARY PENDING; nenhum STOP.

## 9. Gates (§15)

| Gate | Resultado |
|---|---|
| PAY-12a suite (agora 10 testes: canônico + autoridade direta) | 10/10 |
| full integration | 56 arquivos / **445** (0 falhas; regressões DATA-010A/019/018/031-032, PAY-10/13/13a, UX-KDS, OperationalOrder, outbox verdes) |
| unit / components / security | 14/148 · 8/46 · 22/189 |
| tsc / lint | 0 / 0 |
| npm audit (prod e dev) | 0 / 0 (next 15.5.24 · sharp 0.35.4 · js-yaml 4.3.2) |
| expected fails / waiver | 0 / 0 |
| runtime delta vs `6c444b5` | 1 arquivo (`sales.service.ts`, +42/−3) |
| schema delta / migrations / prod mutations | 0 / 0 / 0 |

## 10. Veredito

- **W1 linked old** = Sale CANCELADA + OrderRequest PRONTA (divergência). **W1 linked final** = converge OrderRequest → CANCELADA via autoridade da encomenda.
- **PAY-12a final verdict** = **FIXED IN STAGING** — cancelamento canônico e convergente por todos os writers (W1/W2/W3); autoridade OrderRequest → Sale respeitada; idempotente e concorrência-segura; invariante `Sale CANCELADA + OrderRequest ativa` impossível; 0 divergência histórica em produção.
- **PAY-12** = MITIGATED / refund-reconciliation primitive STILL OPEN (inalterado).
- **RC recommended** = **SIM** — runtime-only sobre `a69814d` (delta acumulado PAY-12a + PAY-12a.1 = 7 arquivos, schema 0, sem migration nova pois prod já é 58), gates verdes, 0 divergência em prod, canário ainda pendente (não bloqueia este slice, que não altera iniciação). Próximo GO recomendado: **"PAY-12a RC BUILD"** (clean-room, artefato único sobre `a69814d`, sem migration) → depois deploy sob GO. **PARAR. Não construir RC. Não deployar.**
