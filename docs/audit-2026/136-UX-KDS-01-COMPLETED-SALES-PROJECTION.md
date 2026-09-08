# 136 — UX-KDS-01 · Vendas concluídas permanecendo no KDS — adjudicação semântica e fix de projeção

**Data:** 2026-09-08 · **Modo:** READ-ONLY characterization (prod `2aaed9a`, schema 57) → adjudicação → fix de **projeção** em staging (1 arquivo de runtime, 0 schema, 0 migration, 0 mutação de dados) · **Branch:** `fix/ux-kds-01` (worktree `F:\tmp\rcx-kds`, sobre `rc/ux-rc0`) · **Deploy:** NÃO (aguarda GO) · **Veredito:** §13.

## 1. Semântica do KDS (definição adjudicada)

O KDS (`/cozinha`, `KdsBoard`, `GET /api/admin/kds`) representa **A — trabalho físico ainda pendente da cozinha**, não o lifecycle financeiro da Sale. Evidências no código e no uso:

- As colunas são as etapas físicas do eixo `Sale.progress` (Recebido → Confirmado → Preparando → Pronto → Em entrega) e a única ação é `setSaleProgressAction` (avançar etapa). Não há ação financeira; o único sinal financeiro é o badge informativo "⚠ Aguardando pagamento" (`paid` = online RECEIVED/CONFIRMED **ou** `status = CONCLUIDA`).
- F1.1 (DATA-031) manteve deliberadamente os dois eixos independentes: `Sale.status` (ABERTA/CONCLUIDA/CANCELADA = lifecycle financeiro/efeitos) e `Sale.progress` (etapa operacional). `concludeSaleCore`/`completeSaleManually` **não escrevem `progress`**; `setSaleProgress(ENTREGUE)` em venda ABERTA delega a conclusão à primitive; em venda já CONCLUIDA apenas alinha o progress (idempotente, sem efeitos).
- Em prod, o KDS nunca foi usado para vendas de PDV (0 de 78 PDV concluídas tiveram `progressUpdatedAt`), e só 31/158 concluídas tiveram progress avançado alguma vez — o KDS é operado para pedidos que passam pela cozinha (site/WhatsApp/encomenda), não para o balcão.

Consequência: a projeção deve responder "a cozinha ainda deve algo neste pedido?", e a resposta **não** é dedutível apenas de `status = CONCLUIDA`.

## 2. Query atual (prod `2aaed9a`, `sales.service.ts › getKdsOrders`, confirmada no bundle `/app/.next/server/chunks/3754.js`)

```
status ∈ {ABERTA, CONCLUIDA} AND progress ≠ ENTREGUE AND occurredAt ≥ now − 24 h   (orderBy occurredAt asc)
```

Defeito: toda venda CONCLUIDA com `progress` não avançado (o caso normal de PDV, `/vendas` e encomendas) fica no painel por 24 h como se fosse trabalho, com botão de avanço de etapa (o "Entregue" nela é inofensivo — só alinha progress — mas induz re-preparo).

## 3. Recon de produção (read-only, 2026-09-08 15:46Z–15:52Z; baseline `2aaed9a`, 57 migrations, 0 pendentes)

| Métrica | Valor |
|---|---|
| CONCLUIDA total (all-time) | 158 — progress NOVO 112 · CONFIRMADO 14 · PREPARANDO 1 · SAIU_ENTREGA 1 · ENTREGUE 30 (PRONTO 0) |
| CONCLUIDA últimos 7 d | 44 — NOVO 29 · CONFIRMADO 13 · ENTREGUE 2 |
| CONCLUIDA últimas 24 h | 0 (segunda-feira, loja fechada) |
| KDS atual (query de prod, agora) | total 0 · ABERTA 0 · CONCLUIDA 0 |
| KDS ao longo dos últimos 7 d (mesma query, janela 7 d) | 42 CONCLUIDA teriam aparecido: PDV NOVO 22 · WHATSAPP CONFIRMADO 13 · WHATSAPP NOVO 5 · LOJA NOVO 1 · vinculada OUTRO NOVO 1; ABERTA 0 |
| Snapshot do sábado 06/09 (janela 05/09 13Z → 06/09 13Z) | 16 concluídas no painel: PDV NOVO 7 · WHATSAPP CONFIRMADO 5 · WHATSAPP NOVO 4 |
| ABERTA hoje | 1 (LOJA/PDV, NOVO, de 18/08 — fora da janela; não aparece) |
| Progress alguma vez avançado | CONCLUIDA: 31 sim / 127 nunca; PDV: 0 de 78 |
| Online (`OnlinePayment`) | RECEIVED → CONCLUIDA/ENTREGUE 1 · RECEIVED → CONCLUIDA/NOVO 1 · OVERDUE → CANCELADA 1 |
| R2 (9) no KDS | 0 (todos fora da janela; progress NOVO); em `/hoje` = bucket "Revisão" (doc 135 §7) |
| Tempo até conclusão (7 d) | PDV: mediana 36 s após `occurredAt` (máx 645 s) — concluída no caixa; WhatsApp/OUTRO: mediana 2 h 48 min — concluída manualmente após entrega |

Os números de 05/09 (100/133, 29/31, 7 no painel) mudaram (158 concluídas; 112 NOVO; 16 no snapshot de sábado) — reconsultados, não assumidos.

## 4. Fluxos de conclusão → `progress` remanescente → deve seguir no KDS?

| Fluxo (escritor real) | `status` depois | `progress` depois | Trabalho físico pendente? | No KDS? |
|---|---|---|---|---|
| **PDV** (`PdvClient` → `concludeSaleAction` → `completeSaleManually`; `openedInPdv=true`) | CONCLUIDA no fechamento do caixa (mediana 36 s após a venda) | NOVO (nunca avançado) | Não — pago e entregue no balcão | **Não** |
| **Conclusão manual** `/vendas/[id]` (`SaleStatusBar` → `completeSaleManually`; origem WhatsApp/LOJA) | CONCLUIDA quando quitada/entregue (mediana 2 h 48 min) | NOVO ou CONFIRMADO (13 criadas já CONFIRMADO por escritor não-KDS; `progressUpdatedAt` nulo) | Não — o operador conclui na entrega/quitação (F1.2: conclusão manual exige quitação) | **Não** |
| **Pagamento online** (`payment.service` webhook Asaas → `concludeSaleCore`, PAY-10) | CONCLUIDA **no recebimento** (antes do preparo) | NOVO (a cozinha avança depois) | **Sim** — preparar, embalar, entregar | **Sim** (enquanto progress ≠ ENTREGUE) |
| **Encomenda vinculada** (`setOrderRequestStatus(ENTREGUE)` → `concludeSaleCore`, DATA-018) | CONCLUIDA na entrega da encomenda | NOVO/… (eixo não canônico para vinculada; doc 131) | Não — a encomenda já foi entregue | **Não** |
| **KDS/`setSaleProgress(ENTREGUE)`** em venda pura ABERTA quitada (F1.1) | CONCLUIDA | ENTREGUE | Não | Não (já excluído por `progress ≠ ENTREGUE`) |
| Chat IA `update_sale_progress` (`setSaleProgress`) | idem acima | conforme etapa | conforme etapa | conforme etapa |

## 5. Existe CONCLUIDA que ainda exige trabalho? (blocker semântico)

**Sim, um caso legítimo:** pedido do site pago online (PIX/cartão) — o webhook conclui a venda economicamente (PAY-10) **antes** de a cozinha preparar; a venda fica CONCLUIDA com `progress = NOVO` e ainda precisa preparar/embalar/entregar. Filtrar apenas `status = ABERTA` (H1) **esconderia** esses pedidos — inaceitável. Marcador determinístico desse caso: `OnlinePayment.status ∈ {RECEIVED, CONFIRMED}` na venda (`closedById` nulo, conclusão sem ator = webhook). Em prod hoje: 1 venda nesse estado histórico (CONCLUIDA/NOVO com RECEIVED), fora da janela.

Casos que **não** exigem trabalho: PDV (concluído no caixa, entregue na hora — 0 de 78 jamais avançou etapa), conclusão manual em `/vendas` (o operador conclui ao entregar/quitar; F1.2 exige quitação), encomenda vinculada concluída por ENTREGUE. Nenhum fluxo real conclui uma venda de balcão **antes** do preparo físico: no PDV o `concludeSaleAction` ocorre no fechamento do caixa (após itens/pagamento), e a cozinha não usa o KDS para o balcão.

Encomendas (§9 do GO): para vinculadas, a fonte operacional correta é a `OrderRequest`/OperationalOrder (B1–B3), não `Sale.progress` — o KDS hoje mostra a Sale vinculada ABERTA na coluna "Recebido" mesmo com a encomenda EM_PRODUCAO/PRONTA, e o botão "Entregue" nela falha com o guard de vinculada (F1.2). Isso é um defeito **distinto** (registrado como **UX-KDS-02**, OPEN, não bloqueante: `/hoje` é a superfície preferencial para encomendas); este fix não altera a arquitetura B1/B2/B3 nem o comportamento das vinculadas ABERTA — apenas remove as vinculadas **concluídas** (correto).

## 6. Hipóteses

| H | Regra | Correção | Blast radius | Dados/migração | F1.1 | Vinculadas | Online | PDV |
|---|---|---|---|---|---|---|---|---|
| H1 | KDS só `status = ABERTA` | **errada**: esconde pedidos pagos online ainda por preparar (§5) | baixo | 0 | ok | ok | ✗ | ok |
| **H2** | KDS por etapa operacional, excluindo combinações terminalmente concluídas: ABERTA (progress ≠ ENTREGUE) **ou** CONCLUIDA **por pagamento online** (RECEIVED/CONFIRMED) com progress ≠ ENTREGUE | **correta** para todos os fluxos reais (§4) | baixo (1 função, só leitura) | 0 | preserva os dois eixos | vinculadas ABERTA inalteradas; concluídas saem | ✓ | ✓ |
| H3 | KDS via OperationalOrder/read model | correta e mais completa (resolveria também UX-KDS-02), mas altera arquitetura B1–B3 e o contrato do KDS (colunas por `progress`) — fora do escopo deste GO | médio | 0 | ok | ✓ | ✓ | ✓ |
| H4 | conclusão canônica também alinha `progress = ENTREGUE` onde correto (PDV/manual) | mexe em lifecycle (`concludeSaleCore`/`completeSaleManually`) para limpar tela; F1.1 proibiu inferir ENTREGUE de CONCLUIDA; exigiria decidir por fluxo e não cobre histórico sem mutação | alto | mutação futura de dados + histórico inconsistente | ✗ | — | — | — |

**Selecionada: H2** (fix de projeção, preferência §12 do GO). H3 fica recomendada para UX-KDS-02/F2.

## 7. Regra selecionada

```
KDS mostra Sale s  ⇔  s.progress ≠ ENTREGUE
                      ∧ s.occurredAt ≥ now − 24 h
                      ∧ ( s.status = ABERTA
                        ∨ ( s.status = CONCLUIDA ∧ s.onlinePayment.status ∈ {RECEIVED, CONFIRMED} ) )
```

CANCELADA nunca entra (já não entrava). Nada muda no lifecycle, nos writers, nos enums ou no schema. Histórico não é tocado (§12).

## 8. Implementação

Arquivo único de runtime: `src/server/services/sales.service.ts` (`getKdsOrders`: `where` + docstring) — diff +15/−4. Rota `/api/admin/kds` e `KdsBoard` inalterados (ações continuam `setSaleProgressAction`; para a venda concluída por pagamento online, "Entregue" → `setSaleProgress(ENTREGUE)` em CONCLUIDA apenas alinha o progress, sem efeitos — comportamento pré-existente de F1.1). Nenhuma nova ação (cancel/reopen/complete inseguro): 0.

## 9. Testes

`tests/integration/ux-kds-01-projection.test.ts` (8 testes): ABERTA+NOVO/PREPARANDO/PRONTO aparecem; ABERTA×ENTREGUE (divergente) e CANCELADA não; CONCLUIDA+NOVO (PDV) / NOVO (manual WhatsApp) / PREPARANDO / PRONTO / SAIU_ENTREGA / ENTREGUE não aparecem; CONCLUIDA por online RECEIVED/CONFIRMED com NOVO/PREPARANDO aparecem e com ENTREGUE não; online PENDING + ABERTA aparece, PENDING + CONCLUIDA manual não; vinculada OR PRONTA + ABERTA aparece (comportamento atual), OR ENTREGUE + CONCLUIDA não; janela 24 h e R2-equivalente histórica não aparecem; a query não muta nada (snapshot idêntico após 3 leituras).

**RED em `2aaed9a` (prod): 3 falhas / 5 passam** (as três de "concluída não aparece"). **GREEN com o fix: 8/8.**

Suítes (worktree `F:	mp
cx-kds`, staging `:5544`, sem waiver): targeted 15 arquivos / 119 (1 falha de ordem em `data-019-invariants` #19 — outbox worker; passa isolada) · unit 12 / 107 · components 8 / 46 · security 22 / 189 · **integração completa re-executada limpa: 49 arquivos / 337 testes verdes** (a 1ª rodada teve 1 falha de ordem em `data-019-cancel-loyalty` #16 — worker de outbox; isolada 11/11 e em par com o teste novo 19/19; nenhuma relação com o KDS) · tsc 0 · lint "No ESLint warnings or errors" · audit 0.

## 10. Browser (staging, fixtures sintéticas `kdsb-*`)

Dev server do fix em `:3100` (staging), sessão ADMIN sintética; fixtures: ABERTA NOVO/PREPARANDO/PRONTO (#5864/5865/5866), CONCLUIDA PDV NOVO (#5867), CONCLUIDA manual WhatsApp CONFIRMADO (#5868), CONCLUIDA por pagamento online RECEIVED NOVO (#5869), vinculada ABERTA com OR EM_PRODUCAO (#5870), vinculada CONCLUIDA com OR ENTREGUE (#5871).

| Superfície | Resultado |
|---|---|
| `GET /api/admin/kds` | 5 pedidos: #5869 (paid=true), #5870, #5864, #5865, #5866 — **#5867, #5868, #5871 ausentes** (antes do fix: 8) |
| KDS desktop (`/cozinha`, hidratado, screenshot) | Recebido 3 (#5869 sem "Aguardando pagamento"; #5870, #5864 com badge), Confirmado 0, Preparando 1 (#5865), Pronto 1 (#5866), Em entrega 0; "5 pedido(s) ativos"; botões Confirmar/Marcar pronto/Saiu pra entrega; **0 Cancelar/Reabrir** |
| KDS mobile (375×812, screenshot) | colunas empilhadas, `scrollWidth 375`, 5 cards, 5 botões de etapa, sem overflow |
| transição disponível (clique real, Chrome) | "Confirmar" em #5864 → coluna Confirmado; DB: #5864 ABERTA/**CONFIRMADO** (`progressUpdatedAt` set); as outras 7 vendas inalteradas (`updatedAt` idêntico) |
| `/hoje` (desktop, screenshot) | Aguardando 1 (#5864) · Em produção 2 (ER vinculada EM_PRODUCAO + #5865) · Prontos 1 · Em entrega 0 · Atrasados 0 · **Concluídos 4** (#5867/5868/5869/5871) · Revisão 0 — coerente, concluídas não aparecem como ativas, sem duplicata; `/hoje` inalterado pelo fix |

Observação (não bloqueante, registrada): a venda concluída por pagamento online e ainda não preparada (#5869) aparece no KDS como trabalho (correto) e em `/hoje` como "Concluído" (o read model administrativo projeta `status = CONCLUIDA` standalone como concluída). É uma diferença de semântica entre as duas superfícies para esse caso raro (1 registro all-time em prod); candidata a F2 junto com UX-KDS-02 (KDS via OperationalOrder).

## 11. Regressões

Todas na suíte completa 49/337 verde: DATA-031 (`f1-1-terminal-completion`), DATA-032 (`f1-2-data-032-completion-boundary`), DATA-018 (`data-018-entregue-sem-efeitos`, `b31-delivery-bridge`), PAY-10 (`pay-10-late-payment` + security 189), R-b (`opord-divergence-deny` 6/6), R1 (`uxmsg-r1-orchestration`), DATA-019 (`data-019-invariants`, `data-019-cancel-loyalty`), OperationalOrder (`operational-order`, `f1-1-ux-projection`, unit domain), `/hoje`/`/pedidos`/`/agenda` (`hoje`, `pedidos-agenda`) — nenhum invariante de lifecycle alterado (o fix não toca writers). Runtime diff `2aaed9a → 137d8e7`: 1 arquivo (+15/−4); lock = prod; schema 57; 0 migration.

## 12. Dados históricos

Nenhuma atualização em massa (`CONCLUIDA + NOVO → ENTREGUE` **não** executada nem proposta). Os 158 registros concluídos permanecem como estão; os 9 R2 (DATA-032-R) não recebem mutação e continuam fora do KDS (janela) e como "Revisão" em `/hoje`. O fix é apenas de leitura; `production data mutation = 0`.

## 13. Veredito

> **SUPERSEDED (2026-09-08, doc 137):** a regra H2 (§6–§8) usava `OnlinePayment` como heurística e escondia vendas concluídas manualmente que ainda deviam entrega; `137d8e7` não pode ser deployado. Regra vigente (H2A) e runtime `9a71988` no doc 137. Recon (§3–§5) e a rejeição de H1 permanecem válidos.

**UX-KDS-01 = FIXED IN STAGING / READY FOR RC** (não deployado). Regra: KDS = trabalho físico pendente — ABERTA com progress ≠ ENTREGUE, ou CONCLUIDA por pagamento online (RECEIVED/CONFIRMED) com progress ≠ ENTREGUE. Lifecycle inalterado; schema/migration/dados 0. Runtime candidato **`137d8e7`** (= prod `2aaed9a` + `getKdsOrders`), testes `f2ba986`, docs (este). Próximo passo recomendado: RC/deploy curto sobre `2aaed9a` (swap de imagem, 0 migrations) com o mesmo runbook do doc 135, após GO; e registrar **UX-KDS-02** (vinculadas no KDS pela Sale.progress; "Entregue" falha pelo guard de vinculada; fonte correta = OperationalOrder) como follow-up não bloqueante para F2.

Premissa explícita para o Bruno vetar se estiver errada: **venda de balcão (PDV) é concluída no caixa depois de entregue** — o KDS não é usado para o balcão (0 de 78 PDV concluídas jamais avançaram etapa). Se existir operação em que o caixa conclui antes de a cozinha embalar, o KDS deixaria de mostrar esse pedido; nesse caso a regra precisaria de um sinal explícito (ex.: PDV "para preparar"), o que é um requisito novo, não uma projeção.
