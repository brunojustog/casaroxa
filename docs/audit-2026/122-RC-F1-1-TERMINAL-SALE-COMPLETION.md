# 122 — RC F1.1 · TERMINAL SALE COMPLETION INVARIANT (release candidate sobre 99f92a6)

> RC produtivo mínimo de **DATA-031** (doc 121). **Nenhum re-port, nenhum novo SHA de runtime.** Referência RC: branch `rc/f1-1-terminal-completion`
> (= `fix/sale-terminal-completion`; docs-only acima do runtime). Data: **2026-09-04**. Não deployado. `reopenSale`, `OperationalOrder`, PAY-12, F2 intocados.

```
production base      = 99f92a6  (prod 20:09Z: /app/COMMIT 99f92a6 · release-20260904-sec01-99f92a6 · schema 57 · restarts 0)
deployable revision  = df9603a  (runtime)
docs-only tips       = 4d518cf (doc 121) → doc 122 (este)
```

## 1. Base e diff exatos

`git merge-base 99f92a6 df9603a` = `99f92a6643f3fdadb4108edfa9a6eb8f39b216e2` = 99f92a6 (um commit de runtime acima da produção). `99f92a6..df9603a`:

| Arquivo | Δ |
|---|---|
| `src/server/services/sales.service.ts` (`setSaleProgress`: fronteira terminal → `concludeSaleCore` na mesma tx; fail-closed CANCELADA/vinculada; `opts.byUserId`) | +46 |
| `src/server/actions/sales.ts` (`setSaleProgressAction` propaga `user.id` DB-current) | +5 −1 |
| `src/server/ai/tools.write.ts` (`update_sale_progress` propaga `ctx.userId`) | +16 −8 |
| `tests/integration/f1-1-terminal-completion.test.ts` | +300 |

`prisma` / `package.json` / `package-lock.json` delta = **0 linhas** · migrations = 0 · `reopenSale` diff = 0 · `concludeSaleCore` diff = 0 · `OperationalOrder` em prod = inexistente (0 arquivos).

## 2. Invariante autoritativo

`Sale.progress = ENTREGUE ⇒ Sale.status ≠ ABERTA` pelos entrypoints protegidos (service, action/KDS/`/vendas`, tool IA). **Não** se impõe o inverso
(`CONCLUIDA ⇒ ENTREGUE`): encomendas concluem pelo caminho canônico com `progress` NOVO/SAIU_ENTREGA (§7, §11 do doc 120).

## 3. Recon histórico de produção (read-only, 20:09Z, revision 99f92a6, schema 57)

| `status=ABERTA ∧ progress=ENTREGUE` | valor |
|---|---|
| total · standalone · linked OR · SalesEvent · com OnlinePayment | **0** · 0 · 0 · 0 · 0 |
| closedAt null/set · stock present/absent · EARN present/absent | 0/0 · 0/0 · 0/0 |
| distribuição atual | ABERTA/NOVO 1 · CONCLUIDA/NOVO 94 · CONCLUIDA/CONFIRMADO 1 · CONCLUIDA/PREPARANDO 1 · CONCLUIDA/SAIU_ENTREGA 1 · CONCLUIDA/ENTREGUE 28 · CANCELADA/NOVO 8 (134) |

**historical remediation required = NO** (F1.1-R não necessária). Nenhuma linha tocada.

## 4. RED → GREEN

| Cenário | 99f92a6 (RED) | df9603a (GREEN) |
|---|---|---|
| direct service `setSaleProgress(ENTREGUE)` | ABERTA×ENTREGUE, closedAt null, SAIDA 0, EARN 0 | CONCLUIDA·ENTREGUE·closedAt·closedById·SAIDA 1·EARN 1 |
| action / KDS (OPERADOR) | idem | canonical, `closedById` = operador; anônimo negado |
| AI tool `update_sale_progress` | idem | canonical, `closedById` = `ctx.userId` |
| request sem ator | idem | canonical, `closedById = null` |
| cancelled Sale → ENTREGUE | progress avançava (DATA-025) | **denied**, zero mutação (service/action/tool) |
| linked Sale → ENTREGUE direto | progress avançava, OR intacta | **denied** (dono = encomenda); estágios não terminais seguem |
| terminal ×2 · ×5 | ABERTA×ENTREGUE | 1 conclusão, SAIDA 1, EARN 1, 0 rejeições |
| (já GREEN antes) PRONTO não terminal · já CONCLUIDA alinha · COMPLETE×cancel gate · regressão OR · notificações | ✓ | ✓ |

`Tests 8 failed | 5 passed (13)` → `Tests 13 passed (13)`.

## 5. Writers terminais (recheck no RC, `grep` do código)

`Sale.progress` continua com **um único escritor**: `sales.service.ts` (`setSaleProgress`, claim de progress). Callers: `setSaleProgressAction` (KDS `/cozinha` via
`KdsBoard.advance`, `/vendas/[id]` via `SaleProgressBar`), tool IA `update_sale_progress`. Nenhuma exceção descoberta. Estágios não terminais: comportamento anterior
preservado (claim DATA-010, `SALE_READY` no outbox para PRONTO de venda pura, `ORDER_CONFIRMED`/`ON_DELIVERY` diretos). ENTREGUE: semântica nova explícita (§4).

## 6. Validação standalone em browser real (staging 5544, app da worktree :3100, sessão OPERADOR cunhada por JWT, fixtures sintéticas `f11rc-`)

| Caminho | Ação na UI | Resultado no banco |
|---|---|---|
| **KDS `/cozinha`** (desktop e tablet 768×1024) — venda #3558 standalone ABERTA em "Em entrega" | botão **Entregue** → sem alerta, card sai do painel (3 → 2 ativos) | CONCLUIDA · ENTREGUE · closedAt 20:12:25Z · **closedById = operador** · SAIDA 1 · EARN 1 (saldo 100→99, cliente 0→20 pts) · 0 outbox · 0 WhatsApp |
| **`/vendas/3559`** — standalone ABERTA/NOVO com `SalePayment` DINHEIRO 20,00 | chip **Avançar para: Entregue** → página passa a "Concluída", "concluída 04/09/2026 17:12 por F11 Operador", chip Entregue ativo | CONCLUIDA · ENTREGUE · closedById = operador · SAIDA 1 · EARN 1 · totalPaid 20 (saldo 98, 40 pts) |
| **`/vendas/3560`** — CANCELADA | a UI **não renderiza** a barra de etapas para venda cancelada (sem botão); negação server-side coberta pelo teste (action/tool → erro humano) | intacta: CANCELADA/NOVO, SAIDA 0, EARN 0 |

## 7. Encomenda vinculada — superfície canônica acessível hoje

Superfície real em 99f92a6/df9603a: **`/encomendas/[id]`** → `OrderRequestActions` → `setOrderRequestStatusAction` (EM_PRODUCAO → PRONTA → **"Marcar como entregue"** com
`window.confirm`) → `setOrderRequestStatus(ENTREGUE)` → `concludeSaleCore`. (`/pedidos`/orchestrator **não** existem em prod.)

| Passo (browser) | Resultado |
|---|---|
| `/vendas/3561` (Sale vinculada, ABERTA) → chip **Entregue** | **bloqueado** com erro humano *"Esta venda pertence a uma encomenda — conclua a entrega pela encomenda."*; banco intacto (ABERTA/NOVO, OR PRONTA, SAIDA 0) |
| `/encomendas/ER-2217` (PRONTA) → **Marcar como entregue** | OR **ENTREGUE**; "Venda vinculada: #3561 · status CONCLUIDA"; banco: Sale CONCLUIDA · progress **NOVO** · closedAt 20:14:50Z · **closedById = operador** · SAIDA 1 · EARN 1 (saldo 97, 60 pts) |

Fluxo operacional de encomenda **continua utilizável e semanticamente igual** (§17: stock 1×, loyalty 1×, OR ENTREGUE). `PROGRESS_MAP` não tocado.
Observações pré-existentes (fora do RC): (a) `/vendas/[id]` de Sale vinculada ainda oferece "Concluir venda" (`concludeSaleAction` → core direto; DATA-018 family, não é writer de progress); (b) KDS lista vendas CONCLUIDA com progress ≠ ENTREGUE — a Sale de encomenda concluída (#3561, progress NOVO) continua visível em "Recebido" até sair da janela; comportamento anterior à F1.1.

## 8. Ator

| Caller terminal | humano/sistema | ator disponível? | `closedById` |
|---|---|---|---|
| `setSaleProgressAction` (KDS, `/vendas/[id]`) | humano | sim (`requireAuth` DB-current) | **user.id** (provado no browser: operador) |
| tool IA `update_sale_progress` | humano via chat | sim (`ctx.userId`, obrigatório para write tools) | **ctx.userId** (teste) |
| `setSaleProgress` chamado direto sem `opts` | sistema/fabricado | não | **null** (documentado, não falsificado) |
| `setOrderRequestStatus(ENTREGUE)` (encomenda) | humano | sim | user.id (inalterado) |
| `handlePaymentWebhook` | sistema | não | null (inalterado) |

Nenhum caminho humano perde o ator.

## 9. Concorrência (reexecutado no RC)

terminal ×2 / ×5: 0 rejeições · CONCLUIDA/ENTREGUE · SAIDA 1 · EARN 1 · closedAt único (claim DATA-001 do core + claim de progress).
COMPLETE × cancelSale (venda standalone **não paga**, 3 rodadas): exatamente um vence — `complete=fulfilled/cancel=rejected → CONCLUIDA/ENTREGUE saidas=1 earn=1 ajustes=0` ou
`complete=rejected/cancel=fulfilled → CANCELADA/NOVO saidas=0 earn=0`; perdedor recebe erro semântico ("mudou de estado"). Nunca ABERTA×ENTREGUE, nunca duplicação, nunca
campos terminais mistos. Resultado depende do timing **só na escolha do vencedor**, nunca na segurança do estado final → sem STOP.

## 10. Delta de notificações (terminal setter antes × conclusão canônica depois)

| Canal | antes (setter) | depois (canônico) |
|---|---|---|
| WhatsApp `sendText` direto | 0 (ENTREGUE não está no `if/else`) | **0** (browser: 0 `WhatsAppMessageLog` para as 3 vendas) |
| outbox `SALE_READY` / `ORDER_REQUEST_READY` | 0 em ENTREGUE (READY já dedup B2.5) | **0** novos (o único `ORDER_REQUEST_READY` das fixtures veio do PRONTA da encomenda, antes) |
| outbox `LOYALTY_REDEEM` | 0 | **condicional** (só ao atingir 100 pts; unique por redeem) — nas fixtures: 0 (60 pts) |
| push admin · Meta CAPI | 0 | 0 |

```
newly introduced notifications = LOYALTY_REDEEM condicional (mesma regra de PDV/encomenda/webhook) — mudança comportamental explícita, justificada: é a conclusão canônica
suppressed notifications      = 0
duplicate notifications       = 0
```
R1/READY dedup e semântica do outbox preservados (testes `uxmsg-r1-*` GREEN).

## 11. Delta de relatórios (fixture staging: 3 conclusões de R$ 20,00; medição antes → depois pelas queries reais)

| Query (arquivo) | antes | depois | classificação |
|---|---|---|---|
| DRE do dia `aggregateSalesInRange` (`financial.service.ts`, `status=CONCLUIDA ∧ occurredAt`) | revenue 0 · salesCount 0 · net 0 · discount 0 · cogs 0 | revenue **60** · salesCount **3** · net **20** · discount **40** · cogs 3 | inclusão esperada (status virou CONCLUIDA) |
| `computeCashSales` do dia (`cash.service.ts`, `SalePayment DINHEIRO` × `sale.status=CONCLUIDA`) | 0 | **20** (só #3559, que tinha `SalePayment`) | inclusão esperada (DATA-030: vínculo temporal) |
| `CashSession` / `CashMovement` | 1 sessão aberta · 0 movimentos | **1 · 0** (inalterado) | **CashSession mutation delta = 0** |
| dashboard "vendas hoje/30d" (`closedAt`) · `getRevenueLast30Days` | — | +3 vendas (closedAt = agora) | inclusão esperada |

**Delta contábil explicado (pré-existente, não introduzido pela F1.1):** `recomputeSaleTotals` (dentro de `concludeSaleCore`) grava `totalPaid = Σ SalePayment`,
`totalNet = paid − fees` e `totalDiscount = revenue − paid` quando positivo. Uma venda concluída **sem `SalePayment`** (KDS #3558, encomenda #3561) entra no DRE com
receita 20 / líquido 0 / "desconto" 20 — exatamente como já acontece hoje para encomendas entregues e vendas pagas online (doc 120 §13). A F1.1 **amplia a população**:
venda pura não paga entregue pelo KDS/`/vendas`/IA passa a entrar nesse padrão (antes ficava ABERTA e fora de tudo). `unexpected accounting delta = 0` (nenhum efeito sem
explicação no código); nota operacional para o deploy review: venda de balcão deve ter o pagamento registrado (PDV) — "Entregue" não registra pagamento.

## 12. PAY-10 / PAY-12

`pay-10-late-payment` GREEN no RC: venda CANCELADA + RECEIVED tardio → Sale CANCELADA, pagamento RECEIVED, sem ressurreição/estoque/loyalty/sucesso falso. PAY-12 = **OPEN**
(F1.1 não autoriza cancelar venda paga).

## 13. Fronteira do reopen

`reopenSale` diff = 0. *effects-bearing reopen = NOT APPROVED as correction primitive*; caminho = correction/compensating reversal. Nada "melhorado" no RC.

## 14. OperationalOrder — follow-up

Runtime change = 0 (prod não tem o read model). Findings preservados: standalone `ABERTA×ENTREGUE` classificado OK (agora projection/backward-data) e conclusão canônica
vinculada DIVERGENT via `PROGRESS_MAP` → **F1.1-UX**, *UX projection blocker before UX rollout* + sincronização consciente do patch para `ux/target-architecture`.

## 15. Test harness

| Gate | Resultado |
|---|---|
| targeted (sem waiver): F1.1 13/13 · PAY-10 · DATA-001 · DATA-018 · DATA-019 ×2 · R1 ×2 · RBAC ×2 · AI-01 · idempotências ×2 | 1ª rodada 12/13 · 89/90 — única falha `rc-submission-idempotency › mixed cart future` por **contaminação das fixtures de browser** (o teste assere `sale.count() === 0` GLOBAL; minhas 3 vendas `f11rc-` estavam no banco). Após limpeza: **isolado 2/2 · 29/29 GREEN** (junto com os dois arquivos de outbox). Todos os demais dirigidos (F1.1 13/13, PAY-10, DATA-001/018/019 ×2, R1 ×2, RBAC ×2, AI-01, salesevent idempotency) **GREEN na 1ª rodada** |
| suíte de segurança (AI-02 ×4, AI-03, AUTH-01/02, IP-spoof, PAY-01..04/09, rate-limit, cron) | **22 arquivos · 189 testes GREEN** |
| integração completa | 1ª rodada (com fixtures de browser ainda no banco) 36/38 — 9 falhas no worker de outbox (linha `ORDER_REQUEST_READY` PENDING das fixtures + contagens globais). Banco limpo: **37/38 · 239/240**, única falha `opsext-02-sending-before-io`. Assinatura provada no **baseline 99f92a6**: mesmo grupo de 3 arquivos ×3 → run 1 29/29, run 2 1 falha (worker claim), run 3 **9 falhas idênticas** (worker + sending-before-io); sobre df9603a ×2 → 5 falhas / 29/29. Diff na família outbox = 0. **NOT FULL GREEN, waiver = OPS/TEST-02 only** (assinatura comprovada no baseline) |
| `tsc` · `lint` · `npm audit` (prod, prod+dev) | 0 · 0 · 0 |

Fixtures escopadas (`f11-` nos testes, `f11rc-` no browser, telefones `5597…`/`5598…`), deltas locais; zero contagem global. OPS/TEST-02 separado.

## 16. Artefato (build canônico: worktree destacada em df9603a, `docker build --no-cache`, `node:20-slim`, `npm ci` + `npm run build` na imagem)

| Identidade | Valor |
|---|---|
| source base / deployable revision / OCI revision / `/app/COMMIT` | 99f92a6 / df9603a / df9603a / df9603a (docs 4d518cf **não** aparece) |
| Node | `v20.20.2` (`node:20-slim@sha256:2cf067cf…`) |
| lock SHA256 | `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275` (label = fonte = prod) |
| npm audit (prebuild) | `found 0 vulnerabilities` (prod e prod+dev também 0 no worktree) |
| Image ID | `sha256:552b85f4f00a38599f97f187b562596f6253bbdba8499e1a3856849aa63c899b` |
| tag | `casa-roxa-gestao:release-20260904-f11-df9603a` (created `2026-09-04T20:21:51Z`) |
| tar | `F:\tmp\rcx-f11-artifacts\casa-roxa-gestao-release-20260904-f11-df9603a.tar` · 412 875 264 bytes |
| tar SHA256 | `c8fb6ff15d28ea87da0065ff9c68f6a27c38fc56d4b08efc5140727beb5ee2e4` |
| migrations no artefato | 57 · última `20260903140000_data057_casa_churrasco_subcategory` |
| bundle | guardas F1.1: "marcada como entregue" 2 · "pertence a uma encomenda" 2 · "durante a entrega" 2 · preservados: `current-password` (SEC-01) 4 · `PAY-10` 2 |

EtherHiding no artefato (scan por marcador no container): `bsc-dataseed`/`binance.org`/`ethers.`/`web3.`/`atob(unescape`/`currentScript.remove`/`checkUA`/`webdriver…eval`/`0x[40 hex]` = 0 · `eth_call` 4 e `clearfake|EtherHiding` 3 = só FAXINEIRO · `fromCharCode(…))` 3 (2 não-FAXINEIRO = SheetJS `importar/page.js`, jsPDF `api/export/pdf/route.js`) · `isBot` 115 (runtime Next) · script externo 0 · libs cripto 0 → **malicious = 0** (perfil idêntico aos docs 109/112/116/118/119).

## 17. Rollback

Sem schema/data migration → `APP → 99f92a6` (imagem `release-20260904-sec01-99f92a6` no host), DB permanece 57. **Rollback reintroduz DATA-031.** Sem rollback de dados.

## 18. Veredito

| Critério | |
|---|---|
| base exata / diff 3 arquivos runtime / sem re-port / schema-deps 0 | ✔ |
| histórico prod = 0 (sem F1.1-R) | ✔ |
| RED 8/13 → GREEN 13/13 | ✔ |
| standalone KDS + `/vendas` (browser) canônico com ator humano | ✔ |
| vinculada: direto negado (humano, sem mutação) · fluxo `/encomendas` acessível e canônico | ✔ |
| ator · concorrência ×2/×5/×cancel · notificações (0 duplicadas) · relatórios explicados · caixa sem mutação | ✔ |
| PAY-10 GREEN · PAY-12 OPEN · reopen 0 · OperationalOrder 0 | ✔ |
| gates dirigidos sem waiver | ✔ (rc-submission-idempotency verde após remover contaminação ambiental; nenhuma falha F1.1) |
| artefato exato + EtherHiding 0 maliciosos | ✔ |

```
RC F1.1 READY FOR DEPLOY REVIEW
deployable RC revision = df9603a · Image ID sha256:552b85f4… · tar c8fb6ff1… · docs tip = commit seguinte (não é a OCI revision)
nota para o review: "Entregue" em venda pura NÃO PAGA passa a entrar no DRE como receita com líquido 0 / "desconto" (semântica pré-existente de recomputeSaleTotals, idêntica à encomenda entregue) — registrar pagamento no PDV antes/depois
```
