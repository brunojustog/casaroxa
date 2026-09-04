# 121 — FASE F1.1 · TERMINAL SALE COMPLETION INVARIANT (DATA-031)

> Patch produtivo isolado em `fix/sale-terminal-completion` (worktree `F:\tmp\rcx-f11`), base exata **99f92a6** (prod atual, schema 57).
> Commit de runtime: **df9603a** (4 arquivos: `sales.service.ts`, `actions/sales.ts`, `ai/tools.write.ts`, teste). Schema 57 → 57, migrations 0, `package.json`/lock delta 0.
> Não deployado. Não toca `reopenSale`, `cancelSale`, `concludeSaleCore`, PAY-10/PAY-12/DATA-030, `OperationalOrder` (UX), F2. Data: 2026-09-04.

## 1. Finding

**DATA-031** (FINDINGS.md, doc 120 §18): *OperationalOrder COMPLETE on standalone Sale does not perform canonical Sale completion effects* — em prod, o mesmo estado
`ABERTA × ENTREGUE` é atingível por qualquer writer de progress terminal. Relacionados, **não corrigidos aqui**: **UX-OPORD-01** (consistency do read model; só UX),
**DATA-021** (reopenSale), **DATA-025** (matriz de progress — a F1.1 fecha só o estágio terminal), PAY-12, DATA-030.

Invariante corrigido (unidirecional): `Sale.progress = ENTREGUE ⇒ Sale.status ≠ ABERTA` pelos caminhos corrigidos. **Não** se impõe `CONCLUIDA ⇒ ENTREGUE`
(encomendas concluem com progress NOVO/SAIU_ENTREGA — semântica própria, doc 120 §5).

## 2. Alcançabilidade em produção

`Sale.progress` tem **um único escritor**: `setSaleProgress` (`src/server/services/sales.service.ts`). Callers reais em 99f92a6 (lista do código, `grep setSaleProgress`):

| Caller | Superfície | Auth | Ator antes |
|---|---|---|---|
| `setSaleProgressAction` (`actions/sales.ts`) | KDS (`KdsBoard.tsx:130`, `advance(orderId, nextProgress)`) e `/vendas/[id]` (`SaleProgressBar.tsx:40,52` — chips de todas as etapas, inclusive ENTREGUE, para qualquer status) | `requireAuth()` (ADMIN ou OPERADOR) | descartado |
| tool IA `update_sale_progress` (`ai/tools.write.ts:200`) | chat (`readOnly:false`, `destructive:false`, sem `requiresRole`) | `ctx.userId` obrigatório para write tools | descartado |
| orchestrator `advanceOperationalOrder` (`sale:` COMPLETE) | **só UX** (não existe em prod) | `requireRole(["ADMIN","OPERADOR"])` | descartado |

Qualquer request fabricado a `setSaleProgressAction`/tool com `progress: ENTREGUE` numa venda ABERTA produzia `ABERTA×ENTREGUE` sem closedAt/SAIDA/EARN.

## 3. Recon histórico (prod, read-only, 18:37Z, revision 99f92a6)

| Métrica | Valor |
|---|---|
| `status=ABERTA ∧ progress=ENTREGUE` total | **0** |
| standalone / linked OR / SalesEvent / com OnlinePayment | 0 / 0 / 0 / 0 |
| stock present/absent · EARN present/absent · closedAt present/absent (nas inconsistentes) | 0/0 · 0/0 · 0/0 |
| ABERTA por progress | NOVO 1 |
| CONCLUIDA×ENTREGUE · CANCELADA×ENTREGUE | 28 · 0 |

**historical remediation required = NO.** Nenhuma linha corrigida. `F1.1-R` não é necessária hoje; a F1.1 corrige o futuro.

## 4. Writers terminais e a fronteira

`setSaleProgress` é a **boundary de defesa** (§4 do GO): a proteção mora no service, não nos callers. Todos os callers passam por ela; UI/capabilities seguem advisory.

## 5. Reprodução RED (teste `tests/integration/f1-1-terminal-completion.test.ts`, contra 99f92a6)

```
Tests  8 failed | 5 passed (13)
× service direto ABERTA/NOVO → ENTREGUE        (status ABERTA, closedAt null, SAIDA 0, EARN 0)
× KDS / server action (OPERADOR)                (idem; anônimo já era negado)
× AI tool update_sale_progress                  (idem)
× request sem ator                              (idem)
× venda CANCELADA → ENTREGUE                    (resolvia: progress avançava)
× venda VINCULADA → ENTREGUE direto             (resolvia: progress avançava, OR intacta)
× terminal ×2                                   (ABERTA×ENTREGUE)
× terminal ×5                                   (ABERTA×ENTREGUE)
✓ PRONTO não terminal · já CONCLUIDA alinha · COMPLETE×cancel (gate) · regressão OR · notificações
```

Capturado antes: `status=ABERTA · progress=ENTREGUE · closedAt=null · closedById=null · stock Δ=0 · loyalty Δ=0 · notificações=0`.

## 6. Primitive canônica

`concludeSaleCore(tx, saleId, { byUserId })` **inalterada** (claim `status=ABERTA → CONCLUIDA + closedAt + closedById`, SAIDA por ficha, `recomputeSaleTotals`,
`applyEarnForSale` 1×/Sale, outbox `LOYALTY_REDEEM` na tx; idempotente). Não foi necessária wrapper nova: o setter delega **ao redor** da primitive (§8 do GO satisfeito:
callers de `concludeSaleCore` — PDV `concludeSale`, `setOrderRequestStatus(ENTREGUE)`, `handlePaymentWebhook` — não mudam).

## 7. Atomicidade (implementação, `sales.service.ts` `setSaleProgress`)

Dentro da `prisma.$transaction` já existente, após o no-op de idempotência (`progress === input.progress`) e **antes** do claim de progress:

```ts
if (input.progress === SaleProgress.ENTREGUE) {
  if (sale.status === SaleStatus.CANCELADA) throw new BusinessError("Venda cancelada não pode ser marcada como entregue.");
  if (sale.orderRequest) throw new BusinessError("Esta venda pertence a uma encomenda — conclua a entrega pela encomenda.");
  if (sale.status === SaleStatus.ABERTA) {
    const res = await concludeSaleCore(tx, saleId, { byUserId: opts.byUserId ?? null });
    if (!res.concluded && res.closed.status !== SaleStatus.CONCLUIDA)
      throw new BusinessError("A venda mudou de estado durante a entrega. Recarregue e tente novamente.");
  }
}
// … claim DATA-010: updateMany({ where: { id, progress: sale.progress }, data: { progress: ENTREGUE, … } })
```

Resultado lógico: **conclusão canônica + progress terminal, ou nada** (uma tx; falha em qualquer ponto = rollback, inclusive "Adicione ao menos 1 item" do core).
`select` do setter passou a incluir `status`. Assinatura: `setSaleProgress(saleId, input, opts?: { byUserId?: string | null })`.

## 8. KDS · 9. Server action · 10. AI tool (matriz RED → GREEN, resultados reais)

| path | BEFORE (99f92a6) | AFTER (df9603a) |
|---|---|---|
| service direct (`setSaleProgress(ENTREGUE)`) | ABERTA×ENTREGUE | canonical (CONCLUIDA·ENTREGUE·closedAt·closedById=ator·SAIDA 1·EARN 1) |
| KDS (= `setSaleProgressAction`, OPERADOR, PRONTO→ENTREGUE) | ABERTA×ENTREGUE | canonical, `closedById = operador`; anônimo negado (RBAC server-side) |
| server action fabricado sem sessão | negado (já) | negado |
| AI tool `update_sale_progress` (ctx OPERADOR) | ABERTA×ENTREGUE | canonical, `closedById = ctx.userId`; hardenings AI-01/AI-02 intactos (tool segue `destructive:false`, sem rota privilegiada) |
| service sem ator (request fabricado) | ABERTA×ENTREGUE | canonical com `closedById = null` (documentado; nunca falsificado) |
| cancelled Sale → ENTREGUE | possível (progress avançava — DATA-025) | **denied** (`BusinessError`; status/progress/closedAt intactos; via action e tool também) |
| linked Sale direct → ENTREGUE | bypass (progress avançava; OR intacta) | **denied** (dono = encomenda); estágios não terminais (ex.: SAIU_ENTREGA, bridge B3.1) seguem permitidos |
| already CONCLUIDA → ENTREGUE | só progress | só progress; `closedAt`/`closedById` originais preservados; SAIDA/EARN/outbox **0 duplicados**; ENTREGUE→ENTREGUE no-op |

## 11. Standalone Sale (após)

`status=CONCLUIDA · progress=ENTREGUE · closedAt=set · closedById=ator disponível (action: user.id DB-current; tool: ctx.userId; service direto: opcional) ·
stock exactly once · loyalty exactly once · totais recomputados`.

## 12. Fronteira da Sale vinculada

Conclusão continua pertencendo a `setOrderRequestStatus(ENTREGUE) → concludeSaleCore` (matriz `allowed`, claim DATA-010B). O setter genérico **rejeita** ENTREGUE
(fail-closed com erro semântico) em vez de delegar — evita que KDS/action/IA burlem a fonte operacional. Regressão (§16): OR PRONTA→ENTREGUE → OR ENTREGUE, Sale CONCLUIDA,
SAIDA 1, EARN 1, `closedById=ator`, `Sale.progress` **inalterado (NOVO)** — não se tenta satisfazer `PROGRESS_MAP` neste slice.

## 13. Concorrência

- terminal ×2 e ×5 simultâneos: 0 rejeições; CONCLUIDA/ENTREGUE; SAIDA 1; EARN 1; `closedAt` único; `closedById` ∈ atores. Reusa o claim DATA-001 do core (perdedores
  recebem `concluded=false` com CONCLUIDA → só tentam alinhar progress; claim de progress também dedupa).
- COMPLETE × cancelSale (venda não paga, 3 rodadas, resultado real):
  ```
  complete=fulfilled cancel=rejected → CONCLUIDA/ENTREGUE closedAt=set cancelledAt=null saidas=1 ajustes=0 earn=1 rev=0 bal=-1
  complete=rejected  cancel=fulfilled → CANCELADA/NOVO   closedAt=null cancelledAt=set saidas=0 ajustes=0 earn=0 rev=0 bal=0
  complete=rejected  cancel=fulfilled → CANCELADA/NOVO   closedAt=null cancelledAt=set saidas=0 ajustes=0 earn=0 rev=0 bal=0
  ```
  Exatamente um vence; o perdedor recebe erro humano ("mudou de estado"); nunca ABERTA×ENTREGUE, nunca efeito duplicado, nunca campos terminais mistos. **Sem nova dependência de redesenho de `cancelSale`.**

## 14. Fronteira de pagamento

PAY-10/PAY-12/refund/void/caixa **não tocados**. `pay-10-late-payment` reexecutado (§16). Se a venda tiver `OnlinePayment`, nada muda: o webhook continua concluindo pelo
core (claim), e o setter terminal só age em ABERTA — um pagamento que chegue depois de uma conclusão pelo KDS cai no caminho idempotente já existente.

## 15. Notificações (antes → depois no caminho terminal)

| | antes | depois |
|---|---|---|
| `sendText` direto | 0 | 0 |
| SALE_READY / ORDER_REQUEST_READY / ON_DELIVERY | 0 (ENTREGUE não gera) | 0 (sem duplicação; PRONTO anterior inalterado) |
| `LOYALTY_REDEEM` (outbox) | 0 | **condicional** — mudança comportamental explícita: ao concluir canonicamente, se o cliente atingir 100 pontos, o core enfileira o cupom FID (mesma tx, dedup por unique). Idêntico ao que já acontece no PDV/encomenda/webhook. |
| push / CAPI | 0 | 0 |

## 16. Regressões (gates reais)

| Gate | Resultado |
|---|---|
| `f1-1-terminal-completion` | RED 8/13 → **GREEN 13/13** |
| `tsc --noEmit` · `next lint` · `npm audit` (prod, prod+dev) | 0 · 0 · 0 |
| targeted integration (DATA-001, DATA-009, DATA-010A ×2, DATA-018, DATA-019 ×2, PAY-10, submission/salesevent idempotency, R1 ×2, RBAC ×2, AI-01) | 16 arquivos: **15/16 · 105/106** — única falha `data-019-invariants` 18 (família outbox OPS/TEST-02); DATA-001, DATA-009, DATA-010A, DATA-018, DATA-019-cancel-loyalty, PAY-10, idempotências, R1, RBAC, AI-01 = GREEN |
| suíte de segurança completa (AUTH-01/02, RBAC, IDOR, PAY, AI-02/03, cron) | **22 arquivos · 189 testes GREEN** |
| integração completa | 38 arquivos: **37/38 · 239/240** — única falha `opsext-02-sending-before-io` (família OPS/TEST-02; `data-019-invariants` passou nesta rodada). Isolados: F1.1 **3/3 GREEN** (6/6 cada); baseline 99f92a6 **1 falha em 2** rodadas isoladas → o não-determinismo existe sem o patch; diff na família outbox = 0. **NOT FULL GREEN, waiver = OPS/TEST-02 only** |
| Node 20 clean-room build (docker --no-cache, GIT_COMMIT=df9603a) | **BUILD_EXIT=0** · Image ID `sha256:5d5b8d9b1830f4a3f12f76b5c3580541a2170ef5013873f1590cb55c42ed65f5` · tag `casa-roxa-gestao:f11-20260904-data031-df9603a` · `/app/COMMIT` df9603a · node v20.20.2 · lock `08bde82c…` (= prod) · 57 migrations · prebuild audit 0 · bundle: guardas F1.1 presentes (cancelada 2, encomenda 2, corrida 2) · EtherHiding só benignos (FAXINEIRO, Next `isBot`, SheetJS, jsPDF). Build-gate, **não** artefato de deploy (sem tar; RC próprio quando houver GO) |

## 17. reopen — non-goal

`reopenSale` **não foi tocado** (`reopen changed = NO`). Recomendação registrada: *effects-bearing completed/cancelled Sale → reopen is NOT approved as future correction
primitive*; caminho preferido = **correction / compensating reversal** (cancel atômico + nova venda). Um `updateMany` condicional em volta do atual não resolveria estoque
(`deleteMany`), loyalty (EARN preso), cupom, pagamento (RECEIVED ignorado) nem OR (ENTREGUE órfã). Exceção futura possível: venda **draft/sem efeitos**, só se uma fase
posterior provar segurança. Cupom (DATA-024) também preservado como finding.

## 18. OperationalOrder — follow-up (não implementado)

`OperationalOrder changed = NO` (prod nem o usa). Próximo slice **F1.1-UX / OperationalOrder consistency**, *UX projection blocker before UX rollout*:
(a) standalone `ABERTA×ENTREGUE` não pode ser OK (após F1.1 o domínio não produz mais esse estado, mas linhas legadas/UX ainda seriam classificadas OK);
(b) conclusão canônica de encomenda não pode ser DIVERGENT só por `PROGRESS_MAP` (NOVO/SAIU_ENTREGA ≠ ENTREGUE); (c) capabilities não revalidadas / `role` morto.
Sincronização consciente do patch F1.1 para `ux/target-architecture` também pendente (o orchestrator `sale:` COMPLETE passará a concluir via o setter corrigido).

## 19. Testes / gates

Fixtures `f11-` (usuários, ingrediente com ENTRADA própria, produto+ficha, cliente com telefone `5597…`), deltas locais de estoque/loyalty/outbox por `saleId`; zero
contagens globais. OPS/TEST-02 permanece finding separado (família outbox `data-019`).

## 20. Implicações de deploy

Sem schema/migration/deps; rollback = APP → 99f92a6 (reintroduz DATA-031). Mudanças de comportamento visíveis: (1) "Entregue" no KDS/`/vendas/[id]`/chat numa venda
pura **conclui a venda** (estoque baixa, pontos creditam, entra em caixa/relatórios) — antes só mudava a etiqueta; (2) "Entregue" em venda cancelada ou de encomenda →
erro humano; (3) possível cupom FID ao concluir. UI não alterada (chips continuam; o servidor decide). **RC required = YES** (deploy só com RC próprio + GO).

```
DATA-031 — FIXED (branch fix/sale-terminal-completion · df9603a · não deployado)
```
