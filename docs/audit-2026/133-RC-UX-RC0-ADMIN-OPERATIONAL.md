# 133 — RC UX-RC0 · Admin/Operational Release Candidate (A0 · A · B1 · B2 · B2.5 · B3 · B3.1 · F1.1-UX · lib/operational-day) sobre prod exata `1a40c3a`

**Data:** 2026-09-05 (build da branch, provas, testes) → 2026-09-08 (gate de browser hidratado, artefato Node 20, doc) · **Modo:** RC build + validação (staging `:5544`, fixtures sintéticas `rc0b-*`; **0 mutações em prod, 0 deploy, 0 schema**) · **Prod:** `1a40c3a` (schema 57) · **RC:** runtime `0de1f38` · testes `8201e63` · harness `76f7d2e` · docs (este) · **Fonte UX:** `ac19cc1` (runtime) / `41ba155`+`6ee4d8d` (testes) / `9f92b05` (freeze) · **Veredito:** ver §21.

Este documento cobre os 21 itens exigidos pelo GO (§45). Nomes de clientes/telefones que aparecem nas evidências são **fixtures sintéticas** (`rc0b-*`, telefones `55149000000xx`) criadas e removidas em staging; nenhum dado real.

## 1. Base exata de produção

| Item | Valor |
|---|---|
| Branch/worktree | `rc/ux-rc0` em `F:\tmp\rcx-rc0`, criada de `1a40c3a` (árvore limpa) — `merge-base(1a40c3a, rc/ux-rc0-initial) = 1a40c3a` |
| Prod | `1a40c3a` = `release-20260905-f12-1a40c3a` (swap 2026-09-05 14:13Z, doc 126), schema 57, Node 20.20.2, lock `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275` |
| RC runtime | `0de1f38` (`0de1f389d45bad31575e88e91e3e1685793d9bd8`) — **único commit deployável**; `package-lock.json` idêntico a prod (SHA acima) |
| RC testes/evidência | `8201e63` — 22 arquivos: 9 `tests/components/*` + `vitest.components.config.ts`, 8 `tests/integration/*`, 2 `src/domain/*.test.ts` (versão `41ba155`), `package.json`/lock (**só devDependencies**) |
| RC harness | `76f7d2e` — `tests/integration/data-019-invariants.test.ts` #18 com escopo temporal (§12) |
| Estratégia | A (aprovada): prod exata + port consciente do INCLUDE. B (promoção direta de `ac19cc1`) rejeitada. |

## 2. Manifest do INCLUDE (47 arquivos, fechado antes da cópia; nenhum arquivo sem categoria)

| Cat. | Arquivos | Modo |
|---|---|---|
| A0 | `components/ui/{confirm-dialog,dialog,loading-button,skeleton,spinner,status-badge,toast}.tsx`, `components/providers/AppToaster.tsx`, `lib/status-registry.ts` | copy |
| A | `components/layout/{MobileNav,NavTree}.tsx`, `components/layout/nav-config.ts` (+`nav-config.b2.test.ts`), `components/layout/{Header,Sidebar}.tsx`, `app/(app)/layout.tsx`, `app/(auth)/login/{LoginForm,page}.tsx` | copy / copy-shared (diff completo revisado; sem hunk público) |
| A | `middleware.ts` | **manual** (§4) |
| B1 | `domain/operational-order.ts` (+test), `server/services/operational-order.service.ts` | copy |
| operational-day | `lib/operational-day.ts` (+test) | copy |
| B2 | `app/(app)/pedidos/{page,loading,PedidosFilters}.tsx`, `app/(app)/agenda/{page,loading}.tsx`, `components/pedidos/{OrderList,AgendaDayGroup}.tsx`, `lib/{operational-registry,operational-order-url(+test),pedido-format}.ts` | copy |
| B2.5 | `schemas/operational-order.schema.ts`, `server/actions/operational-orders.ts`, `server/services/operational-order-orchestrator.service.ts`, `domain/operational-capabilities.ts` (+test), `lib/operational-action-labels.ts` | copy |
| B3 | `app/(app)/hoje/{page,loading}.tsx`, `components/pedidos/{TodayCard,OrderActions,RefreshButton}.tsx` | copy |
| B3.1 | `app/(app)/pedidos/[kind]/[id]/page.tsx` | copy |
| F1.1-UX | contido nos arquivos B1/B3/B3.1 acima (versão `ac19cc1` = pós-F1.1-UX) | — |

Distribuição: `src/lib` 8 · `components/ui` 7 · `components/layout` 6 · `components/pedidos` 5 · `domain` 4 · `app/(app)/pedidos` 3+1 · `server/services` 2 · `app/(auth)/login` 2 · `hoje` 2 · `agenda` 2 · `server/actions` 1 · `schemas` 1 · `providers` 1 · `app/(app)/layout` 1 · `middleware` 1.

## 3. Provas INCLUDE/EXCLUDE (gates)

| Prova | Comando (resumo) | Resultado |
|---|---|---|
| PROD-DIFF | `git diff --name-only 1a40c3a 0de1f38` | **47 arquivos = manifest §2, exatamente** (3406+/244−); `package.json`, `package-lock.json`, `prisma/` → 0 |
| UX-INCLUDE | `git diff ac19cc1 0de1f38 -- <cada INCLUDE>` | **46/47 byte-idênticos a `ac19cc1`**; único diff = `src/middleware.ts` (§4) |
| PUBLIC-EXCLUDE | `git diff 1a40c3a 0de1f38 -- app/(site)/page.tsx app/(site)/emporio/page.tsx app/(site)/monte-seu-combo components/public/builder components/public/checkout/CheckoutClient.tsx server/services/public-menu.service.ts domain/public-commerce.ts domain/purchase-context* lib/purchase-context-store.ts app/api/public/google-catalog/route.ts components/public/encomenda/EncomendaClient.tsx` | **0 linhas** — todos = prod `1a40c3a`; `/monte-seu-combo` **não existe** no RC (rota ausente; §19 marker `monte_seu_combo_route=0`) |
| Taxonomia | `git diff 1a40c3a 0de1f38 -- prisma/ src/lib/catalog-taxonomy* src/lib/enums*` | **0** — schema 57, `CASA_CHURRASCO`/subcategoria de prod intactos, 0 reclassificação, **0 migration** |

## 4. Integrações manuais

Somente `src/middleware.ts`. Delta RC vs UX `ac19cc1` (hunks completos):

```
-  "/monte-seu-combo",      (ADMIN_PREFIXES / isSitePath — NÃO portado)
-  "/monte-seu-combo",      (segunda ocorrência — NÃO portado)
   "/vendas",               (apenas reordenação de linha; conteúdo igual)
```

Integrado (igual à UX): `"/hoje"`, `"/pedidos"`, `"/agenda"` em `ADMIN_PREFIXES` e `OPERATOR_ALLOWED_PREFIXES`; fallback do OPERADOR fora da whitelist `→ /hoje` (era `/vendas`). Preservado de prod: `/pre-vendas` na whitelist (acessível; ligado em `/agenda` → "Gerenciar pré-vendas"), guards de host público/admin, `noindex`, auth redirect `/login?callbackUrl=`, rotas fora do INCLUDE. Landing por papel (`login/page.tsx`, `LoginForm.tsx`): OPERADOR → `/hoje`, ADMIN → `/dashboard` (copy integral de `ac19cc1`; validado em browser §13).

`Header/Sidebar/(app)/layout` marcados copy-shared: o diff `1a40c3a → ac19cc1` desses arquivos contém apenas navegação/A0 (nenhuma linha pública); copiados integralmente e re-verificados no diff PROD-DIFF.

## 5. Piso de segurança/dados

`git diff --stat 1a40c3a 0de1f38 -- <27 paths do piso>` = **0** para todos: `sales.service` (DATA-001/009/010a/013/019/031/032, F1.1/F1.2, KDS), `order-request.service` (DATA-018/056, R1), `payment.service` (PAY-01..04/09/10), `public-order.service` + `submission-idempotency` (DATA-056), `outbound-notification.service` (OPS/EXT-02, R1 dedup), `user.service`/`actions/users`/`user.schema`/`UserForm` (SEC-01, AUTH-01/02), `customer.service`/`actions/customers`, `loyalty.service` (DATA-008/009/019), `ai-action.service`/`chat.service`/`ai/tools*` (AI-01/02/03), `auth*`/`auth-helpers`/`rate-limit`, `actions/{sales,order-requests,inventories,stock}` (UX-RBAC-01/02), `api/public/{webhook,order,order-request}`, `api/cron`, `sale.schema`/`PaymentClient`.

| Invariante | prod `1a40c3a` | RC `0de1f38` | Paridade | Evidência |
|---|---|---|---|---|
| PAY-10 | sim | sim | byte-idêntico | diff 0; suíte security 22/189; marker `pay10_preserved` no artefato (§18) |
| SEC-01 | sim | sim | byte-idêntico | diff 0; marker `sec01_preserved` (`current-password`) |
| DATA-031 (`byUserId` DB-current) | sim | sim | byte-idêntico + orquestrador propaga `{ byUserId: actor.userId }` | diff 0; `opord-orchestrator-authz` 4/4; `b31-delivery-bridge` 5/5 |
| DATA-032 (boundary de conclusão) | sim | sim | byte-idêntico; nova UI só chama `advanceOperationalOrderAction` | diff 0; deny "Venda ainda não paga" no browser (§15) |
| DATA-019 | sim | sim | byte-idêntico | `data-019-invariants` 16/16 (isolado ×2 e na suíte completa) |
| DATA-018 (OR ENTREGUE → concludeSaleCore, exactly-once) | sim | sim | byte-idêntico | §15 COMPLETE: SAIDA 1 / EARN 1 por venda; replay sem duplicata |
| submission idempotency (DATA-056) | sim | sim | byte-idêntico | `rc-submission`/`ux-fase-d1` na suíte completa |
| R1 READY dedup | sim | sim | byte-idêntico | `uxmsg-r1-orchestration` 10/10; MARK_READY → exatamente 1 `ORDER_REQUEST_READY` (§15) |
| RBAC | sim | sim | byte-idêntico + `requireRole(["ADMIN","OPERADOR"])` na única action nova | `opord-orchestrator-authz`; middleware §4; browser OPERADOR §13 |
| PAY-01..04 | sim | sim | byte-idêntico | security suite |
| AI approval/security | sim | sim | byte-idêntico | security suite (AI-01/02/03) |

## 6. B2.5 — orquestrador (única mutation path nova)

`advanceOperationalOrderAction(raw)` (`server/actions/operational-orders.ts`) → `requireRole(["ADMIN","OPERADOR"])` → Zod `{ canonicalId, action ∈ OPERATIONAL_ACTIONS }` → `advanceOperationalOrder(canonicalId, action, { userId, role })`. O serviço **relê o estado no DB** e delega **somente** às primitives produtivas: `approveOrderRequest` (CONFIRM), `setOrderRequestStatus` (START_PRODUCTION/MARK_READY/COMPLETE em OR; mapa de transições do serviço de encomendas = autoridade), `setSaleProgress(..., { byUserId })` (START_DELIVERY na Sale vinculada; progresso de venda standalone). Nenhuma segunda implementação de lifecycle; nenhuma transição decidida no cliente (capabilities são projeção, não autoridade — §15 prova deny server-side com botão presente).

Ações: `OPERATIONAL_ACTIONS = [CONFIRM, START_PRODUCTION, MARK_READY, START_DELIVERY, COMPLETE]` — sem CANCEL/REOPEN/CORRECT/REGISTER_PAYMENT (§11). `actor.userId` obrigatório (`Ação de pedido exige operador autenticado.`).

Matriz de transições (staging, fixtures `rc0b-*`, ator = usuário ADMIN sintético; hora UTC):

| Ação | Origem | Via | Estado resultante | Replay | Efeitos colaterais | Notificação |
|---|---|---|---|---|---|---|
| CONFIRM | ER-2272 PENDENTE (sem Sale) | browser desktop | OR **APROVADA** 12:17:19Z; Sale #3959 criada ABERTA/NOVO, R$ 20,00 | CONFIRM em OR APROVADA/PRONTA → deny `Apenas encomendas pendentes podem ser aprovadas.` | 1 Sale + itens (approveOrderRequest) | 0 outbox |
| START_PRODUCTION | ER-2273 APROVADA (Sale #3950) | browser desktop | OR **EM_PRODUCAO** 12:18:03Z; Sale inalterada | PRONTA→EM_PRODUCAO → deny `Transição PRONTA → EM_PRODUCAO não permitida.` | nenhum | 0 outbox |
| MARK_READY | ER-2274 EM_PRODUCAO (Sale #3951) | browser desktop | OR **PRONTA** 12:18:36Z | — | nenhum | **1** `ORDER_REQUEST_READY` (WHATSAPP, PENDING; staging sem credencial → nunca enviado) |
| START_DELIVERY | ER-2275 PRONTA DELIVERY (Sale #3952 paga) | browser desktop | OR **permanece PRONTA** (updatedAt inalterado 19:04:49Z de 05/09); Sale #3952 ABERTA/**SAIU_ENTREGA** 12:19:08Z | ×2 em ER-2274 (§7): converge | nenhum (SAIU_ENTREGA não conclui) | 0 outbox novo (R7 ver §7) |
| COMPLETE (linked, após START_DELIVERY) | ER-2275 PRONTA + Sale SAIU_ENTREGA | browser desktop + ConfirmDialog | OR **ENTREGUE** 12:19:45Z; Sale #3952 **CONCLUIDA** closedAt set (progress permanece SAIU_ENTREGA — eixo de progresso não é canônico para vinculada; read model = OK por invariante terminal) | COMPLETE ×2 → OK sem alteração (updatedAt/efeitos inalterados) | **SAIDA 1 · EARN 1** (exatamente uma vez) | 0 |
| COMPLETE (linked pickup) | ER-2276 PRONTA PICKUP (Sale #3953 paga) | browser desktop + ConfirmDialog | OR **ENTREGUE**; Sale #3953 CONCLUIDA | — | SAIDA 1 · EARN 1 | 0 |
| COMPLETE (standalone pago) | Sale #3954 PRONTO, R$ 20 pago | browser desktop + ConfirmDialog | Sale **CONCLUIDA/ENTREGUE** 12:21:08Z | — | SAIDA 1 · EARN 1 | 0 |
| COMPLETE (standalone não pago) | Sale #3955 PRONTO, R$ 0 pago | browser desktop + ConfirmDialog | **DENY** toast `Venda ainda não paga (faltam R$ 20,00). Registre o pagamento no PDV ou em Vendas antes de marcar como entregue.`; Sale inalterada (ABERTA/PRONTO, 0 movimentos) | — | nenhum | 0 |

## 7. B3.1 — bridge START_DELIVERY e replay

- Vinculada: `START_DELIVERY` → `setSaleProgress(sale, SAIU_ENTREGA, { byUserId })`; **OR permanece PRONTA** (nenhuma segunda sincronização); read model deriva `EM_ENTREGA`/OK da combinação (UI "Saiu para entrega", próxima ação única "Entregar"). OR sem Sale → deny `Encomenda sem venda vinculada — aprove a encomenda antes de sair para entrega.` (marker `bridge` no artefato).
- Replay `START_DELIVERY ×2` (ER-2274/Sale #3951, via orquestrador com o mesmo ator): #1 aplica SAIU_ENTREGA (`updatedAt` 12:24:58.631Z); #2 retorna OK e **nada muda** (`updatedAt` idêntico, OR idêntica, 0 efeitos, outbox inalterado = só o READY do MARK_READY). Converge; sem duplicata destrutiva; sem efeito de lifecycle duplicado.
- **R7 (notificação direta ORDER_ON_DELIVERY)**: comportamento herdado de prod em `setSaleProgress` — inalterado neste RC (não corrigido, conforme GO §16). Em staging não há `WHATSAPP_API_URL/TOKEN`: o envio direto falha de forma segura (log), sem outbox e sem destinatário real. Registrado separadamente; nenhum cliente real contatado.
- COMPLETE após START_DELIVERY (§6, ER-2275): OR ENTREGUE, Sale CONCLUIDA, estoque e fidelidade exatamente uma vez — DATA-018 preservado.

## 8. DATA-032-R (histórico)

- Projeção dos 10 casos classe A com os estados **registrados em prod** (doc 127 §44: `Sale.progress = NOVO` nos 10; doc 129: A07 OR `EM_PRODUCAO → ENTREGUE` em 2026-09-05 16:10:33Z) através do domínio do RC (`rc0-a-projection.mts`, script descartado): ver bloco abaixo. Re-leitura direta de prod **não foi possível neste GO** (SSH para o host expirou — firewall Hetzner com IP dinâmico após reinício da estação); a projeção usa exatamente os estados persistidos adjudicados nos docs 127/129, que não mudaram por este RC (0 mutações em prod).
- `hardcoded historical IDs = 0` (grep `cmtfun*`/`ER-40`/`#128` em `src` sem testes: 0), `data-specific hacks = 0`, `automatic remediation = 0` (`divergence.autoRepair === false` constante; capabilities `[]` em DIVERGENT; nenhum caminho de reparo no orquestrador).

```
A01 (Sale 70/ER-19)        OR=PRONTA      Sale=CONCLUIDA → status=PRONTO consistency=DIVERGENT kind=SALE_CONCLUDED_ORDER_OPEN reviewRequired=true autoRepair=false actions=[] blocked=true
A02 (85/ER-20)             OR=PRONTA      Sale=CONCLUIDA → status=PRONTO consistency=DIVERGENT kind=SALE_CONCLUDED_ORDER_OPEN reviewRequired=true autoRepair=false actions=[] blocked=true
A03 (89/ER-21)             OR=PRONTA      Sale=CONCLUIDA → status=PRONTO consistency=DIVERGENT kind=SALE_CONCLUDED_ORDER_OPEN reviewRequired=true autoRepair=false actions=[] blocked=true
A04 (90/ER-22)             OR=EM_PRODUCAO Sale=CONCLUIDA → status=EM_PRODUCAO consistency=DIVERGENT kind=SALE_CONCLUDED_ORDER_OPEN reviewRequired=true autoRepair=false actions=[] blocked=true
A05 (91/ER-23)             OR=EM_PRODUCAO Sale=CONCLUIDA → status=EM_PRODUCAO consistency=DIVERGENT kind=SALE_CONCLUDED_ORDER_OPEN reviewRequired=true autoRepair=false actions=[] blocked=true
A06 (92/ER-24)             OR=EM_PRODUCAO Sale=CONCLUIDA → status=EM_PRODUCAO consistency=DIVERGENT kind=SALE_CONCLUDED_ORDER_OPEN reviewRequired=true autoRepair=false actions=[] blocked=true
A07 (128/ER-40) pós-R2     OR=ENTREGUE    Sale=CONCLUIDA → status=ENTREGUE consistency=OK kind=- reviewRequired=- autoRepair=- actions=[] blocked=false
A08 (125/ER-37)            OR=PRONTA      Sale=CONCLUIDA → status=PRONTO consistency=DIVERGENT kind=SALE_CONCLUDED_ORDER_OPEN reviewRequired=true autoRepair=false actions=[] blocked=true
A09 (127/ER-39)            OR=PRONTA      Sale=CONCLUIDA → status=PRONTO consistency=DIVERGENT kind=SALE_CONCLUDED_ORDER_OPEN reviewRequired=true autoRepair=false actions=[] blocked=true
A10 (129/ER-41)            OR=PRONTA      Sale=CONCLUIDA → status=PRONTO consistency=DIVERGENT kind=SALE_CONCLUDED_ORDER_OPEN reviewRequired=true autoRepair=false actions=[] blocked=true
```
⇒ **A07 = canonical linked terminal / OK · 9 R2 = DIVERGENT / review required / capabilities `[]` / autoRepair=false** (saída literal do script, domínio `0de1f38`).

Fixture equivalente em staging (ER-2277: OR PRONTA × Sale CONCLUIDA há 12 dias) validada em browser: detalhe com diagnóstico humano, **sem botões** (§13). Observação registrada (§21-R): uma chamada **direta** ao orquestrador `COMPLETE` nesse registro (fora da UI, por script) é aceita pela primitive produtiva `setOrderRequestStatus` (PRONTA→ENTREGUE permitida) e converge a OR para ENTREGUE **sem efeitos** (Sale já CONCLUIDA: 0 SAIDA/0 EARN novos) — comportamento idêntico ao de prod via `/encomendas`; a UI nova não expõe esse caminho (capabilities `[]`). Não é reparo automático; fica como nota de design para F2 (orquestrador poderia negar por divergência).

## 9. UX-OPORD-01

Fix preservado (`domain/operational-order.ts` = `ac19cc1`): standalone `ABERTA × progress ENTREGUE` → **DIVERGENT** `SALE_OPEN_PROGRESS_DELIVERED` (fixture #3957: `/hoje` bucket "Revisão necessária (1)", detalhe com mensagem humana, 0 botões; chamada direta `COMPLETE` = no-op sem mutação, `updatedAt` inalterado); vinculada canônica `ENTREGUE × CONCLUIDA` → **OK** (ER-2278, ER-2275/2276 após COMPLETE); vinculada histórica → **DIVERGENT/review** (ER-2277). OperationalOrder continua read model: `divergence` só diagnostica; ações decididas no servidor.

## 10. UX-KDS-01 (não corrigido — follow-up não bloqueante)

`getKdsOrders` (prod, `sales.service.ts`) mantém no KDS até 24 h vendas CONCLUIDA com `progress ≠ ENTREGUE`. Pré-existente em prod; mostra trabalho extra (não falta); mutação financeira em ENTREGUE posterior é idempotente; `/hoje` não replica (usa read model + `listToday`). **Risco operacional registrado: possível re-preparo.** Nota operacional de release: a superfície operacional **preferencial** da nova UX é `/hoje`; o KDS não é removido nem alterado por este RC.

## 11. Fronteiras PAY-12 / reopen / DATA-033

| Fronteira | Verificação | Resultado |
|---|---|---|
| PAY-12 | `OPERATIONAL_ACTIONS` sem CANCEL; grep `cancelSaleAction|cancelSale(` nos 47 arquivos INCLUDE | **0 usos** (apenas comentários "CANCEL/REOPEN não passam por aqui"); capabilities nunca expõem cancelamento; **PAY-12 exposure delta = 0** |
| reopen | grep `reopenSaleAction|reopenSale(`; capability REOPEN | **0 usos / ausente** |
| DATA-033 | grep `addSalePaymentAction`; superfícies de entrada de pagamento nas páginas novas | **0 usos; delta de superfície de pagamento = 0** (novas telas só linkam "Abrir atendimento" → telas prod existentes). DATA-033 permanece OPEN. |

## 12. Testes (staging `casa_roxa_staging` :5544; DB limpo antes das suítes de integração; fixtures de browser criadas depois)

| Suíte | Config | Arquivos | Testes | Falhas |
|---|---|---|---|---|
| unit | `vitest.config.ts` | 12 | 107 | 0 |
| components (happy-dom) | `vitest.components.config.ts` | 8 | 46 | 0 |
| targeted (security floor + INCLUDE): security suite, PAY-10, SEC-01, DATA-031, DATA-032, DATA-001, DATA-018, DATA-019, submission idempotency, SalesEvent idempotency, R1, UX-RBAC-01/02, AI security, `opord-orchestrator-authz`, `b31-delivery-bridge`, `hoje`, `pedidos-agenda`, `operational-order`, `f1-0-standalone-complete`, `f1-1-ux-projection`, `uxmsg-r1-orchestration` | `vitest.integration.config.ts` | 22 | 173 | 0 (1 flake de ordem corrigida no harness — abaixo) |
| security | `vitest.security.config.ts` | 22 | 189 | 0 |
| **integração completa** | `vitest.integration.config.ts` | **47** | **323** | **0 — full green, sem waiver** |
| `data-019-invariants` isolado | — | 1 | 16 | 0 (×2) |
| OperationalOrder (unit `operational-order.test` + `operational-capabilities.test`, integração `operational-order` + `f1-1-ux-projection`): canonical, standalone inválido, linked canônico, linked histórico | incluídos acima | — | — | 0 |

Assertivas escopadas (§23 do GO): `data-019-invariants` #18 contava **globalmente** `OutboundNotification LOYALTY_REVERSAL` (sensível à ordem quando outras suítes rodam antes) → `76f7d2e` limita a `createdAt >= t0` do teste (invariante "rollback ⇒ 0 notificação" preservada). Testes portados de `6ee4d8d` já usam ids de fixture/deltas locais (`rc-submission` stock temporal, `uxmsg-r1` pago antes de COMPLETE).

## 13. Browser desktop (hidratado, pane visível — 2026-09-08 09:13–09:25 BRT; dev server do RC em `:3100`, `.env.local` = staging + `AUTH_URL http://localhost:3100`; sessão por JWT local `authjs.session-token`, sem digitar senha)

Viewport natural do pane 937×914 (`document.hidden=false`, `innerWidth=937`); a emulação 1024/1280 foi descartada porque o pane a redimensiona e desalinha o mapeamento de cliques (cliques não chegavam ao botão) — evidência exige clique real. Screenshots capturados em cada passo (na conversa; descrição abaixo).

| Passo | Evidência |
|---|---|
| login | `/login` sem sessão: formulário "Entrar" renderizado (screenshot) |
| landing ADMIN | cookie ADMIN sintético → `/login` redireciona **`/dashboard`**; header "RC0 ADMIN · ADMIN" (screenshot) |
| navegação | Sidebar grupo "Pedidos & Atendimento" → Hoje / PDV-Nova venda / Pedidos / Agenda; cliques reais em Hoje, Pedidos, Agenda (navegação client-side, screenshots) |
| `/hoje` | contadores Aguardando 2 · Em produção 1 · Prontos 4 · Em entrega 0 · Atrasados 7 · Concluídos 0 · **Revisão 1**; bucket "Revisão necessária (1)" com #3957 e texto "nenhuma ação automática é oferecida"; cards com ação primária correta por estado (Confirmar / Iniciar produção / Marcar pronto / Saiu para entrega / Entregar); rodapé "7 pedidos ativos · 7 itens"; **sem duplicatas** (cada registro uma vez); histórica ER-2277 (12 d) **fora** do trabalho ativo |
| `/pedidos` | 10 registros `rc0b-*` (7 OR + 3 Sale standalone) com status/pagamento/origem; #3957 com ícone de divergência; filtros período/status/pagamento/origem renderizados |
| `/agenda` | vazio ("Nenhum pedido agendado…") → após mover ER-2273 para amanhã (fixture): "1 pedido agendado · 1 item · 1 dia", grupo "Quarta-feira, 9 de setembro" |
| detalhe canônico | `/pedidos/order-request/…` ER-2276: Pronto · Pago · Encomenda; ação única **Entregar**; itens, cliente, retirada, pagamento, histórico |
| detalhe divergente (histórico) | ER-2277: alerta "A venda foi concluída, mas a encomenda não foi marcada como entregue. Registro com estados divergentes — revisão manual necessária; nenhuma ação automática." + "Há uma inconsistência entre os registros — resolva no atendimento antes de avançar." · **0 botões** |
| detalhe divergente (standalone) | #3957: "O estado desta venda não corresponde ao andamento do pedido: consta como entregue, mas a venda não foi concluída. Revisão manual necessária — nenhuma ação automática." · 0 botões |
| `/vendas` (ADMIN) | acessível (`Vendas`, KPIs, lista incluindo #3959 criada pelo CONFIRM) — deixou de ser landing, não de existir |
| logout | clique real em "Sair" (header) → `/login` com formulário (cookie de sessão invalidado) |
| não autenticado | `/hoje` sem sessão → **`/login?callbackUrl=%2Fhoje`** (middleware) — screenshot do formulário |
| landing OPERADOR | cookie OPERADOR sintético → `/login` redireciona **`/hoje`**; header "RC0 OPERADOR · OPERADOR"; sidebar reduzida (Visão Geral, Pedidos & Atendimento: Hoje/PDV/Pedidos/Agenda, Produção, Estoque, Clientes, Financeiro, Vendas & Encomendas, IA) — screenshot |
| RBAC OPERADOR (middleware) | `/vendas` → acessível (whitelist, como em prod); `/pedidos` → acessível (10 registros); `/ingredientes` → redirect `/hoje`; `/pre-vendas` → redirect `/hoje` (OPERADOR não tem `/pre-vendas` na whitelist — comportamento de prod, que redirecionava para `/vendas`) |
| mutation como OPERADOR | clique real em "Iniciar produção" no card ER-2272 de `/hoje` → toast "Pedido em produção.", card re-renderizado "Em produção / Marcar pronto"; DB: ER-2272 EM_PRODUCAO 13:44:36Z (`requireRole(["ADMIN","OPERADOR"])` aceita OPERADOR; ator = usuário OPERADOR) |
| `/pre-vendas` (ADMIN) | após Sair + cookie ADMIN: `/pre-vendas` renderiza "Pré-vendas" (acessível; ligado em `/agenda`) |

## 14. Browser mobile 375×812 (preset mobile do pane: UA Android, touch, DPR 2; pane visível; sessão ADMIN)

**Limitação da ferramenta registrada:** com a emulação mobile do pane (tradução mouse→touch), os cliques reais do `computer` **expiram** (30 s, página responsiva, `document.hidden=false`) e o teclado sintético não gera `click` no botão focado. Navegações reais (`navigate`), hidratação, screenshots e leitura de layout funcionam. Para as interações mobile (abrir o menu, abrir/confirmar o ConfirmDialog) usei `element.click()` **na página hidratada** (handler React real → server action real → RSC refresh) — não é leitura de DOM/RSC nem simulação de resultado; é o mesmo caminho de código, disparado por evento DOM em vez de ponteiro. Os mesmos fluxos foram provados com ponteiro real no desktop (§13/§15). A 768 px (preset tablet, sem touch) o layout já mostra a sidebar (`md`), então o drawer só existe na faixa emulada por touch.

| Item | Evidência (375×812) |
|---|---|
| navegação | botão "Abrir menu" (header) → drawer `role=dialog` "Menu de navegação" com "Nova venda (PDV)", grupo Pedidos & Atendimento (Hoje, PDV / Nova venda, Pedidos, Agenda), demais grupos colapsáveis, "Fechar"; screenshot; link "Pedidos" no drawer navega e fecha o drawer |
| `/hoje` | contadores em grade 3 colunas (Aguardando/Em produção/Prontos/Em entrega/Atrasados/Concluídos + Revisão), bucket "Revisão necessária (1)" (#3957), cards "Atrasados" com badge e ação primária; `scrollWidth = 375` (sem overflow horizontal); screenshot |
| `/pedidos` | lista em **cards** (não tabela) — 10 registros, filtros empilhados, busca; `scrollWidth = 375`; screenshot |
| `/agenda` | cabeçalho + "1 pedido agendados · 1 item · 1 dia", grupo "Quarta-feira, 9 de setembro", card ER-2273; screenshot |
| detalhe divergente | `/pedidos/sale/…` #3957: alerta de divergência legível, **0 botões**, cards empilhados (Itens → Cliente → Retirada → Pagamento → Histórico); screenshot |
| detalhe canônico | `/pedidos/order-request/…` ER-2274 (após bridge: "Saiu para entrega · Pago"): botão **Entregar** 86×40 px em (41,251) — dentro do viewport; screenshot |
| diálogo | ConfirmDialog "Confirmar entrega?" como **bottom sheet** (0,610 – 375×202): botões "Entregar" (20,708 335×40) e "Cancelar" (20,756 335×40) + "×" — todos dentro de 375×812, área de toque ≥ 40 px; screenshot |
| mutation mobile | confirmar → toast "Pedido entregue.", página re-renderizada "Entregue · Pago" sem ações; DB: ER-2274 **ENTREGUE** 13:42:27Z, Sale #3951 **CONCLUIDA**, closedAt set, **SAIDA 1 · EARN 1** (após o replay START_DELIVERY ×2 de §7 — nenhum efeito duplicado) |

Sem overflow impeditivo, ação escondida ou diálogo inutilizável.

## 15. Browser mutations (staging, fixtures sintéticas, sem destinatário real)

Todas por clique real no botão da UI (detalhe canônico), com toast e re-render RSC observados, e efeito conferido no Postgres de staging logo após (§6 tabela): CONFIRM ER-2272 → APROVADA + Sale #3959; START_PRODUCTION ER-2273 → EM_PRODUCAO (toast "Pedido em produção."); MARK_READY ER-2274 → PRONTA (toast "Pedido marcado como pronto."; 1 `ORDER_REQUEST_READY` PENDING); START_DELIVERY ER-2275 → Sale SAIU_ENTREGA, OR PRONTA (toast "Pedido saiu para entrega."; badge "Saiu para entrega"); COMPLETE ER-2275 via ConfirmDialog "Confirmar entrega?" → ENTREGUE + CONCLUIDA + SAIDA 1 + EARN 1 (toast "Pedido entregue."); COMPLETE ER-2276 (retirada) idem; COMPLETE #3954 (standalone pago) → CONCLUIDA/ENTREGUE + SAIDA 1 + EARN 1; **DENY** COMPLETE #3955 (não pago) com toast humano, sem mutação.

Deny adicionais (orquestrador com o mesmo ator, script `rc0-replay.mts`): transição inválida ×2 (mensagens humanas acima), sem ator (`Ação de pedido exige operador autenticado.`), ação desconhecida (`Ação FOO não se aplica a encomendas.`), divergente standalone (no-op), terminal replay (no-op). Nenhuma mensagem exibe detalhe técnico (stack/ids).

Mutations em mobile: §14 (COMPLETE ER-2274 após bridge). Mutation como OPERADOR: §13 (START_PRODUCTION ER-2272 por clique real em `/hoje`).

## 16. Prova de dependências

- `package.json` `dependencies` do RC runtime `0de1f38` = prod (diff 0); `package-lock.json` de `0de1f38` SHA `08bde82c…` = prod.
- `npm ls --omit=dev --depth=0`: 28 pacotes em prod, 28 no RC, diff 0.
- devDependencies **apenas no commit de testes `8201e63`** (fora do deployável): `@testing-library/react ^16.3.3`, `@testing-library/user-event ^14.6.6`, `happy-dom ^20.12.0`. O artefato é construído do worktree destacado em `0de1f38` (lock = prod) ⇒ **nenhuma dependência de runtime nova**.

## 17. Build Node 20 (clean-room)

Worktree destacada `F:	mp
cx-rc0-build` em `0de1f38` (árvore limpa verificada pelo script; lock = prod), `DOCKER_BUILDKIT=1 docker build --no-cache` (Dockerfile de prod: `node:20` → `npm ci` → `prebuild` (`npm audit` = **found 0 vulnerabilities**) → `next build`), 2026-09-08 12:26Z–12:53Z. Resultado: `BUILD_EXIT=0`, "Compiled successfully in 50s", "Generating static pages (52/52)". Não inferido: log completo em `F:	mp
cx-rc0-artifacts\build-release-20260908-uxrc0-0de1f38.log` (Node **v20.20.2** lido de dentro da imagem).

Incidente de infra durante o congelamento: o Docker Desktop reiniciou durante o `docker save` original (tar truncado de 357 MB, "unexpected EOF"). A **imagem** ficou íntegra (Image ID idêntico antes/depois); o `docker save` foi **refeito da mesma imagem** (sem rebuild, conforme GO §42), com verificação `tar -tf` = OK (27 entradas).

## 18. Identidade do artefato (congelado — não rebuildar)

| Campo | Valor |
|---|---|
| tag | `casa-roxa-gestao:release-20260908-uxrc0-0de1f38` (formato do GO `release-<data>-uxrc0-<runtimeSHA>`; a data é a do build real, 2026-09-08, e não 2026-09-05 como grafado no GO redigido naquele dia) |
| source base | `1a40c3a` |
| deployable runtime revision | `0de1f38` (`0de1f389d45bad31575e88e91e3e1685793d9bd8`) |
| Node | v20.20.2 |
| lock SHA256 | `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275` (= prod) |
| Image ID | `sha256:178ba0d58949bd54b5ce06705c9802a2d2d875beb8ef82e30a0d26880438db7f` |
| OCI labels | `org.opencontainers.image.revision=0de1f38` · `created=2026-09-08T12:26:18Z` · `br.casaroxa.lock-sha256=08bde82c…` |
| `/app/COMMIT` | `commit=0de1f38 lock_sha256=08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275 build_date=2026-09-08T12:26:18Z` |
| migrations na imagem | 57 dirs, última `20260903140000_data057_casa_churrasco_subcategory` (= prod) |
| tar | `F:	mp
cx-rc0-artifacts\casa-roxa-gestao-release-20260908-uxrc0-0de1f38.tar` |
| tar SHA256 | `7354b613498423be33aab8865547ce45cd7ce461263a743083ce3bf021a89b73` |
| tar bytes | 414 265 344 |
| markers no bundle | `hoje_route=1 pedidos_route=1 agenda_route=1 review_bucket_key=1` (`counts.revisao`) · `orchestrator_deny=1` · `bridge=1` · `f12_linked_guard=2` · `f12_settle_msg=2` · `sec01_preserved=4` · `pay10_preserved=2` · **`monte_seu_combo_route=0`** |

## 19. EtherHiding (scan no artefato congelado, dentro do container)

| Padrão | arquivos | não-FAXINEIRO | Classificação |
|---|---|---|---|
| `bsc-dataseed`, `binance.org`, `ethers.`, `web3.`, `atob(unescape`, `currentScript.remove`, `checkUA`, `navigator.webdriver…eval`, `0x[40 hex]` | 0 | 0 | — |
| `eth_call` | 4 | 0 | benigno — assinaturas do vigia FAXINEIRO |
| `clearfake/EtherHiding` | 3 | 0 | benigno — FAXINEIRO |
| `String.fromCharCode(…))` | 3 | 2 | benigno — `importar/page.js` (SheetJS) e `api/export/pdf/route.js` (jsPDF) |
| `isBot` | 119 | 117 | benigno — Next.js `isBot` |
| scripts externos em HTML | 0 | — | — |
| libs cripto em `node_modules` | 0 | — | — |

**malicious = 0.**

## 20. Implicações de deploy/rollback

- Deploy = swap de imagem apenas (schema 57 = prod; **0 migrations**; `prisma migrate deploy` no-op). Rollback = re-swap para `release-20260905-f12-1a40c3a` (mesmo schema) — sem migração reversa, sem dado a reverter: as páginas novas só leem (`/pedidos`, `/agenda`, `/hoje`) e a única mutation nova delega às primitives já em prod (dados escritos por ela são indistinguíveis dos gerados por `/encomendas`/`/vendas`).
- Middleware: OPERADOR passa a cair em `/hoje` (antes `/vendas`); `/vendas` e `/pre-vendas` continuam acessíveis. Nenhuma rota pública muda.
- Runbook igual ao de F1.2 (doc 126): recovery dump pré-swap, `docker load` do tar, smoke `/hoje` + `/pedidos` + `/login` por papel; nenhum passo de dados.
- Riscos residuais: UX-KDS-01 (re-preparo possível — operar por `/hoje`), R7 notificação direta em START_DELIVERY (herdado), DATA-033/PAY-12 fora do escopo (superfície não ampliada), observação §8 (orquestrador aceita COMPLETE direto em OR PRONTA histórica — só via chamada programática).

## 21. Veredito

> **Atualização 2026-09-08 (doc 134 — pre-deploy hard gate):** a ressalva **R-b abaixo foi adjudicada como bloqueante e corrigida dentro do RC**: em `0de1f38` a boundary `advanceOperationalOrderAction` aceitava `COMPLETE` fabricado em registro DIVERGENT (provado via HTTP); o runtime `2aaed9a` (= `0de1f38` + orquestrador com `assertNotDivergent`, DB-current) nega server-side. O artefato `release-20260908-uxrc0-0de1f38` deste documento está **SUPERSEDED**; identidade nova no doc 134 §9. Mobile com ponteiro real (R-a) e precheck de prod (R-g) também no doc 134.

**UX-RC0 READY FOR DEPLOY REVIEW** — artefato congelado `casa-roxa-gestao:release-20260908-uxrc0-0de1f38` (§18). Todos os gates verdes: provas INCLUDE/EXCLUDE/piso/deps (§3–5, §16), B2.5/B3.1 com transições, replay e efeitos exatamente uma vez (§6–7), DATA-032-R/UX-OPORD-01 preservados (§8–9), fronteiras PAY-12/reopen/DATA-033 com delta 0 (§11), testes completos sem waiver e estáticos 0/0/0 (§12), browser hidratado desktop com pane visível — login, landings por papel, navegação, páginas, detalhes, mutations por clique real e denies (§13, §15) —, mobile 375×812 (§14, com a limitação de ponteiro do pane documentada; interações disparadas na página hidratada), build Node 20 clean-room e EtherHiding malicious = 0 (§17–19). **Nenhum deploy executado.**

Registro para o deploy review (não bloqueantes):
- **R-a** Pane mobile: cliques de ponteiro não executáveis sob emulação touch (ferramenta); evidência mobile de interação via `element.click()` hidratado — se o revisor exigir ponteiro real em 375 px, repetir em dispositivo/Chrome real antes do swap (custo baixo; fluxo idêntico ao desktop).
- **R-b** Orquestrador aceita `COMPLETE` **direto** (programático) em OR PRONTA histórica com Sale CONCLUIDA (converge para ENTREGUE sem efeitos; UI não oferece o botão) — §8; candidato a "deny por divergência" em F2.
- **R-c** Detalhe standalone divergente (#3957) mostra um contêiner de ações vazio (borda sem conteúdo) — cosmético.
- **R-d** Vinculada concluída via COMPLETE mantém `Sale.progress` = SAIU_ENTREGA/NOVO (eixo não canônico para vinculada; read model OK por invariante terminal) — comportamento de prod, apenas registrado.
- **R-e** UX-KDS-01 (§10) e R7 (§7) permanecem como estão; DATA-033 e PAY-12 OPEN, sem ampliação de superfície.
- **R-f** Tag com data real do build (2026-09-08) em vez de 2026-09-05 grafado no GO (§18).
- **R-g** Re-leitura de prod para A01–A10 não executada neste GO (SSH indisponível: firewall Hetzner/IP dinâmico) — projeção sobre os estados registrados em docs 127/129 (§8).
