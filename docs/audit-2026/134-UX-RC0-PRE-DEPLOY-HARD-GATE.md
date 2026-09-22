# 134 — UX-RC0 · Pre-Deploy Hard Gate (R-b: autoridade do orquestrador sobre divergência; mobile ponteiro real; precheck de prod; artefato)

**Data:** 2026-09-08 · **Modo:** STAGING/TEST ONLY (fixtures sintéticas `hg-*`/`opordiv-*`, removidas ao fim); prod **somente leitura** (precheck via SSH); **0 deploy, 0 swap, 0 schema** · **Prod:** `1a40c3a` (schema 57) · **RC anterior (doc 133):** runtime `0de1f38`, artefato `release-20260908-uxrc0-0de1f38` → **SUPERSEDED** por este documento · **RC atual:** runtime **`2aaed9a`** (= `0de1f38` + 1 arquivo) · testes `8c0770f` + `c1491fa` · harness `61229c5` · docs `3d9025a` + este · **Veredito:** ver §10.

## 1. Pergunta e resultado

A pergunta do GO não era "a primitive `setOrderRequestStatus(PRONTA→ENTREGUE)` funciona?" (funciona, é prod). Era: a **nova boundary** `advanceOperationalOrderAction` / `advanceOperationalOrder` rejeita um `COMPLETE` **fabricado** contra um OperationalOrder que o read model DB-current considera `DIVERGENT` / `SALE_CONCLUDED_ORDER_OPEN` / `capabilities = []`?

**Resultado em `0de1f38` (RC do doc 133): ALLOW → RC BLOCKED.** Reproduzido pela boundary real (server action via HTTP, sessão ADMIN sintética; não pela primitive): `POST /pedidos/order-request/<id>` com `Next-Action: 4041135a…` e body `[{"canonicalId":"orderRequest:<id>","action":"COMPLETE"}]` → `{"ok":true,"applied":"ENTREGUE"}`; OR ER-2283 PRONTA → **ENTREGUE** (updatedAt 13:58:05Z); Sale #3965 CONCLUIDA intacta (SAIDA 1 / EARN 1 preexistentes, sem duplicata; outbox 0). Ou seja: a "convergência silenciosa" da ressalva R-b era real e alcançável por um cliente autenticado sem botão.

**Fix aplicado dentro do RC (runtime `2aaed9a`, 1 arquivo, +38/−1):** `operational-order-orchestrator.service.ts` ganha `assertNotDivergent(kind, id)` chamado **antes de qualquer primitive**: relê o estado atual (OrderRequest + Sale vinculada, ou Sale + OrderRequest vinculada) e projeta a consistência pelo **mesmo read model puro** da UI (`deriveOperationalStatus`, domínio, zero Prisma). `consistency === "DIVERGENT"` → `BusinessError` com a **mensagem humana do diagnóstico** (`divergence.message`), 0 efeito, nada gravado. `capabilities` do cliente permanecem advisory; a decisão é server-side e DB-current. Não é reparo automático (F1.1-UX: diagnóstico ≠ mutation authority). A janela entre a leitura e o claim da primitive continua coberta pelos claims atômicos existentes (DATA-010B/018/031) — a primitive segue sendo a autoridade da transição.

**Resultado em `2aaed9a`: DENY** (matriz §3), canônicos preservados (§4), replay ×5 sem efeito (§5).

## 2. Fixtures e projeção prévia (staging, DB-current via `getOperationalOrder` + `deriveCapabilities`)

| Fixture | Estado | Projeção antes da mutation |
|---|---|---|
| F1 canônica | OR PRONTA PICKUP + Sale ABERTA/NOVO paga (R$ 20 / 20) | `OK` · actions `[COMPLETE]` |
| F2 bridge | OR PRONTA DELIVERY + Sale ABERTA/NOVO paga | `OK` · actions `[START_DELIVERY]` |
| F3 histórica (R2-equivalente) | OR PRONTA + Sale **CONCLUIDA** há 12 d (closedAt/closedById), paga, **SAIDA 1 e EARN 1 já aplicados**, `progress=NOVO` (doc 127 §44) | `DIVERGENT` · `SALE_CONCLUDED_ORDER_OPEN` · actions `[]` · blocked |
| F4 histórica EM_PRODUCAO | OR EM_PRODUCAO + Sale CONCLUIDA idem | `DIVERGENT` · `SALE_CONCLUDED_ORDER_OPEN` · `[]` |
| F5 standalone inválida | Sale ABERTA × `progress=ENTREGUE` (sem OR) | `DIVERGENT` · `SALE_OPEN_PROGRESS_DELIVERED` · `[]` |

Nenhum id de produção; telefones sintéticos `55149000001xx`.

## 3. Matriz — server action fabricada via HTTP (`advanceOperationalOrderAction`, dev server do RC, sessão por JWT sintético), runtime `2aaed9a`

| Caso | Ação fabricada | Papel | Resultado | DB |
|---|---|---|---|---|
| F3 hist PRONTA × CONCLUIDA | COMPLETE ×5 | ADMIN | `ok:false` ×5 — "A venda foi concluída, mas a encomenda não foi marcada como entregue. Registro com estados divergentes — revisão manual necessária; nenhuma ação automática." | OR PRONTA `updatedAt` idêntico; Sale idêntica; SAIDA 1/EARN 1 (preexistentes); outbox 0 |
| F3 | COMPLETE ×5 | OPERADOR | `ok:false` ×5 (mesma mensagem) | idem |
| F3 | MARK_READY (ADMIN), START_DELIVERY (OPERADOR) | — | `ok:false` | idem |
| F4 hist EM_PRODUCAO × CONCLUIDA | MARK_READY (ADMIN), COMPLETE (OPERADOR), START_PRODUCTION (ADMIN) | — | `ok:false` ×3 (mesma mensagem) | OR EM_PRODUCAO idêntica; Sale idêntica; outbox 0 |
| F5 standalone ABERTA × ENTREGUE | COMPLETE ×5 (ADMIN), START_DELIVERY (OPERADOR), MARK_READY (ADMIN) | — | `ok:false` ×7 — "O estado desta venda não corresponde ao andamento do pedido: consta como entregue, mas a venda não foi concluída. Revisão manual necessária — nenhuma ação automática." | Sale idêntica (ABERTA/ENTREGUE, 0 SAIDA/EARN/outbox) |
| **F1 canônica** | COMPLETE | ADMIN | `ok:true` `applied:ENTREGUE` | OR **ENTREGUE**; Sale **CONCLUIDA**, closedAt; **SAIDA 1 · EARN 1** |
| **F2 bridge** | START_DELIVERY → COMPLETE | OPERADOR → ADMIN | `ok:true` (SAIU_ENTREGA) → `ok:true` (ENTREGUE) | OR PRONTA (após bridge) → ENTREGUE; Sale SAIU_ENTREGA → CONCLUIDA; SAIDA 1 · EARN 1 |

Snapshot `hg-snap.sh` (OR status/updatedAt, Sale status/progress/paid/closed/updatedAt, SAIDA, EARN, outbox) **antes = depois** para F3/F4/F5 (todos os `updatedAt` ao milissegundo iguais); `OUTBOX_HG = 0` durante toda a matriz. Mensagens humanas, sem detalhe técnico.

## 4. Casos canônicos preservados (§7 do GO)

- PRONTA vinculada + Sale ABERTA/estado esperado → COMPLETE = **ALLOW** (F1, §3; teste `canônica …` 6/6).
- START_DELIVERY → COMPLETE = **ALLOW** (F2, §3; teste `bridge …`).
- Terminal canônico ENTREGUE × CONCLUIDA (ex.: A07 pós-remediação): COMPLETE replay → `OK`/no-op, **sem** efeito duplicado (não é divergência; teste `canônica ENTREGUE × CONCLUIDA …`).
- Suíte completa do RC verde (§6): B3.1 bridge (concorrência ×2, 5 rodadas), hoje/pedidos-agenda, f1-1-ux-projection, uxmsg-r1, DATA-018/019/001, rc-submission, security — nenhuma regressão.

## 5. Replay e prova de autoridade

- DENY replay: COMPLETE fabricado ×5 (ADMIN) + ×5 (OPERADOR) em F3 e ×5 em F5 → **todos DENY**, DB byte-inalterado, efeitos 0, `waState.sends = 0` (mock WhatsApp) no teste; outbox 0 na matriz HTTP.
- Autoridade: `UI capabilities = advisory` (o botão nunca existiu para F3/F4/F5 e a ação foi fabricada mesmo assim); `server action = authoritative` (`requireRole` + Zod + orquestrador); `DB-current = reread` (`findUnique` no momento da chamada, após cada replay); `consistency/domain eligibility = enforced server-side` (mesma função pura da projeção; nenhuma tabela de exceções, nenhum id).
- Chamada **direta ao serviço** (sem a action) também nega (`advanceOperationalOrder` → `rejects.toThrow`), logo não há caminho programático interno que contorne o gate.

## 6. Testes (RED → GREEN, sem waiver)

| Item | Resultado |
|---|---|
| Novo `tests/integration/opord-divergence-deny.test.ts` (6 testes: F3 ×5 ADMIN/OPERADOR + outras ações, F4, F5 ×5, canônica, bridge, terminal replay) | **RED em `0de1f38`: 3 falhas (os 3 DENY) / 3 passam (ALLOW)** — provado trocando o orquestrador pela versão de `0de1f38` · **GREEN em `2aaed9a`: 6/6** |
| targeted (opord-divergence-deny, opord-orchestrator-authz, operational-order, b31-delivery-bridge, f1-1-ux-projection, uxmsg-r1-orchestration, hoje, pedidos-agenda, f1-0, data-001, data-018, data-019 ×2, rc-submission) | 14 arquivos / 111 — 1 falha ambiental em `rc-submission` (abaixo) |
| unit | 12 / 107 · 0 falhas |
| components | 8 / 46 · 0 falhas |
| security | 22 / 189 · 0 falhas |
| **integração completa (re-execução limpa)** | **48 / 329 · 0 falhas** |
| tsc / lint / audit | 0 / "No ESLint warnings or errors" / found 0 vulnerabilities |

Falha ambiental (registrada, não é do RC): na primeira execução, `rc-submission-idempotency › mixed cart future` falhou (targeted e full) porque esse teste usa **contagens globais** (`orderRequest.count()`, `stockMovement.count()`) e eu havia criado as fixtures `hg-*` (com `StockMovement`) **fora da suíte**, no mesmo banco, para a matriz HTTP — o `clearOrders()` do teste apaga vendas/encomendas mas não movimentos de estoque. Isolado: 9/9; par (`opord-divergence-deny` + `rc-submission`): 15/15; **suíte completa re-executada sem atividade concorrente: 48/329 verde**. Nenhum waiver; nenhuma alteração no teste.

## 7. Mobile — ponteiro real (Chrome real, extensão Claude in Chrome; §13 do GO)

Limitação registrada do painel Browser do app: sob emulação mobile (touch) os cliques expiram; sob emulação 1024/1280 as coordenadas desalinham. Por isso o smoke foi feito no **Chrome de verdade** (perfil do Bruno, Windows, Chrome 141), com **mouse real**. A janela do Chrome estava maximizada e `resize_window` não teve efeito (viewport 2133×1012); para obter **viewport 375×812** usei um `<iframe>` same-origin de 375×812 hospedado em `/robots.txt` (documento estático, sem React), carregando as rotas do RC — media queries e layout mobile reais, ponteiro real, sessão real. Registro transparente: não é uma janela de 375 px; é um viewport de 375 px dentro do Chrome. Sessão: cookie ADMIN sintético (usuário sintético recriado com o mesmo id para validar o JWT já presente no Chrome; removido ao fim).

| Passo | Evidência (cliques reais registrados por listener `click` no documento do iframe) |
|---|---|
| `/hoje` 375 px | contadores em grade, "Revisão necessária (3)" (hist-pronta, hist-emprod, divergente), sem overflow (`scrollWidth 358–375`) |
| abrir navegação | clique real em "Abrir menu" → drawer `role=dialog` com Nova venda (PDV), Hoje, PDV / Nova venda, Pedidos, Agenda (screenshot) |
| navegar | clique real em "Pedidos" no drawer → `/pedidos` em cards, drawer fechado (screenshot) |
| abrir pedido | clique real em um card → detalhe `#4873` (divergente standalone: alerta humano, 0 botões — screenshot); detalhe canônico ER-2826 carregado (Pronto · Pago, botão **Entregar** 86×40) |
| ação segura | clique real em **Entregar** (listener: `BUTTON "Entregar"` @ 85,304) → ConfirmDialog bottom-sheet "Confirmar entrega?" (botões 336×40 dentro de 375×812 — screenshot) → clique real em **Entregar** do diálogo (listener: @ 188,728) → página "Entregue · Pago", 0 botões |
| DB | ER-2826 **ENTREGUE** 14:19:22Z; Sale #4869 **CONCLUIDA**, closedAt, `closedById` = usuário da sessão; **SAIDA 1 · EARN 1**; 2 POSTs da server action no log do dev server |
| `/agenda` 375 px | estado vazio renderizado sem overflow (screenshot) |

Dialog/botões usáveis; nenhum overflow bloqueante; nenhuma ação escondida.

## 8. SSH / precheck de produção (read-only, 2026-09-08 14:22Z)

SSH restabelecido nesta execução (a tentativa anterior expirou — firewall Hetzner/IP dinâmico; IP público atual `201.182.163.121`).

| Item | Valor |
|---|---|
| prod runtime | `casaroxa-app-1` = `casa-roxa-gestao:release-20260905-f12-1a40c3a`; `/app/COMMIT commit=1a40c3a lock_sha256=08bde82c…d275 build_date=2026-09-05T12:36:10Z`; OCI revision `1a40c3a`; Node v20.20.2 |
| schema / migrations | `prisma migrate status`: 57 migrations, "Database schema is up to date!"; `_prisma_migrations` 57 aplicadas (última `20260903140000_data057_casa_churrasco_subcategory`), **pending/failed = 0** |
| health | in-container `/login` 200 · `/` 200 · `/cardapio` 200 · `/hoje` 307 → `/login?callbackUrl=%2Fhoje` (sem sessão; rota ainda não existe em prod) |
| restarts | 0 (Up 3 days desde 2026-09-05T14:13:05Z) |
| outbox | SENT 12 · SKIPPED 6 (`LOYALTY_REDEEM/SKIPPED` 6 — sem credencial de envio para esse propósito; nada PENDING/FAILED) |
| DATA-031 | 0 vendas CONCLUIDA sem `closedById` desde 2026-09-04 |
| DATA-032-R matrix (vinculadas) | CONCLUIDA×ENTREGUE 16 · CONCLUIDA×PRONTA 6 · CONCLUIDA×EM_PRODUCAO 3 · CANCELADA×EM_PRODUCAO 1 ⇒ **classe A R2 = 9** (inalterado); **A07 = ER-40 ENTREGUE / Sale #128 CONCLUIDA** (canônico); ABERTA×ENTREGUE standalone 0; OR ENTREGUE sem Sale 5 (legado classe B, LEGACY no read model) |
| erros app (60 min) | 1 linha: `The Server Reference ID did not match the expected format. Received "x"` — sondagem externa com `Next-Action` inválido, rejeitada (benigno); 0 5xx |
| fixtures sintéticas em prod | 0 (`rc0b-`/`hg-` = 0) |

Nada foi mutado em prod.

## 9. Artefato (SUPERSEDED → novo; build-once)

Como houve alteração de runtime, o artefato `release-20260908-uxrc0-0de1f38` (Image `178ba0d5…`, tar `7354b613…`) fica **SUPERSEDED** — não reutilizado. Novo build Node 20 clean-room da worktree destacada em `2aaed9a` (árvore limpa, lock = prod), `docker build --no-cache`:

| Campo | Valor |
|---|---|
| build | `BUILD_EXIT=0` · "Compiled successfully in 57s" · `npm audit` found 0 vulnerabilities · 2026-09-08 14:10Z–14:24Z · log `F:	mpcx-rc0-artifacts\build-release-20260908-uxrc0-2aaed9a.log` |
| tag | **`casa-roxa-gestao:release-20260908-uxrc0-2aaed9a`** |
| source base | `1a40c3a` |
| deployable runtime revision | **`2aaed9a`** (`2aaed9a13fa3131bfab4a24114b98d2b6bd96c1e`) = `0de1f38` + `operational-order-orchestrator.service.ts` |
| Node | v20.20.2 |
| lock SHA256 | `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275` (= prod) |
| Image ID | **`sha256:c82b5ecdfcbc1d14eecfe07aec91239e1c05875e6aa577bc24d58a358407e6b8`** (idêntica antes e depois do `docker save`) |
| OCI labels | `org.opencontainers.image.revision=2aaed9a` · `created=2026-09-08T14:10:03Z` · `br.casaroxa.lock-sha256=08bde82c…d275` |
| `/app/COMMIT` | `commit=2aaed9a lock_sha256=08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275 build_date=2026-09-08T14:10:03Z` |
| migrations na imagem | 57 (última `20260903140000_data057_casa_churrasco_subcategory`) = prod |
| tar | `F:	mpcx-rc0-artifacts\casa-roxa-gestao-release-20260908-uxrc0-2aaed9a.tar` · `SAVE_EXIT=0` · `tar -tf` OK (27 entradas) |
| tar SHA256 | **`5d4ce3d64de804279f65c6a10f1574d9fe865be548b29969254c3fcdfbce989f`** |
| tar bytes | **414 253 056** |
| markers | `hoje_route=1 pedidos_route=1 agenda_route=1 review_bucket_key=1 orchestrator_deny=1 bridge=1 monte_seu_combo_route=0 f12_linked_guard=2 f12_settle_msg=2 sec01_preserved=4 pay10_preserved=2`; gate de divergência presente no chunk do orquestrador (`.next/server/chunks/2622.js`: `"Encomenda não encontrada."`, `"Venda não encontrada."`, 2× `DIVERGENT` — nomes de função são minificados, por isso o marker por nome `assertNotDivergent` = 0) |
| EtherHiding | `bsc-dataseed`/`binance.org`/`ethers.`/`web3.`/`atob(unescape`/`currentScript.remove`/`checkUA`/`webdriver…eval`/`0x[40hex]` = 0 · `eth_call` 4 e `clearfake/EtherHiding` 3 = FAXINEIRO (0 não-FAXINEIRO) · `fromCharCode` 3 (2 não-FAXINEIRO: `importar/page.js` SheetJS, `api/export/pdf/route.js` jsPDF) · `isBot` 119 (Next) · scripts externos 0 · libs cripto 0 ⇒ **malicious = 0** |

Sobre o artefato anterior (pergunta §15 do GO): o segundo `docker save` do doc 133 usou **exatamente a mesma Image ID** `sha256:178ba0d58949bd54b5ce06705c9802a2d2d875beb8ef82e30a0d26880438db7f` (impressa antes do primeiro `save` e re-inspecionada antes do segundo), **sem rebuild** entre o save falho e o bem-sucedido — irrelevante agora, pois esse artefato está superseded.

## 10. Veredito

**UX-RC0 READY FOR PROD DEPLOY** — condições do GO: R-b = **server-side DENY** (§3, §5; teste regressivo RED→GREEN §6); mobile pointer = **PASS** (§7, ponteiro real no Chrome, viewport 375×812 via iframe same-origin — registrado); SSH/prod precheck = **PASS** (§8); artefato = **congelado e exato** (§9: `release-20260908-uxrc0-2aaed9a`, Image `c82b5ecd…`, tar `5d4ce3d6…`, 414 253 056 bytes, EtherHiding 0). Suíte completa 48/329 sem waiver; tsc/lint/audit 0. **Nenhum swap executado** — deploy apenas com GO explícito (runbook doc 133 §20: swap de imagem, 0 migrations, rollback = `release-20260905-f12-1a40c3a`).

Notas para o GO de deploy: (a) o artefato `…-0de1f38` do doc 133 está SUPERSEDED e não deve ser carregado; (b) fixtures sintéticas removidas do staging (`hg-*`, `opordiv-*`, `rc0b-*` = 0); (c) o firewall Hetzner precisa continuar aceitando o IP atual da estação (`201.182.163.121`) para o deploy; (d) `OR ENTREGUE sem Sale = 5` em prod é legado classe B (LEGACY no read model, sem ação), inalterado.
