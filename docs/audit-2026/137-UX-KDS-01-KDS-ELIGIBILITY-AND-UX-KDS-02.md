# 137 — UX-KDS-01.1 · Elegibilidade do KDS (eixo econômico ≠ eixo operacional) + UX-KDS-02 (`/hoje`)

**Data:** 2026-09-08 · **Modo:** CHARACTERIZATION (prod `2aaed9a`, schema 57, read-only) → SEMANTIC DESIGN → fix de **projeção** em staging (1 arquivo, 0 schema, 0 lifecycle, 0 payment, 0 mutação de dados) · **Supersede:** doc 136 §6–§8/§13 e o runtime `137d8e7` (**SUPERSEDED**, não usar em artefato) · **Novo runtime candidato:** **`9a71988`** (= `2aaed9a` + `getKdsOrders`) · **Deploy:** NÃO (aguarda GO) · **Veredito:** §14.

## 1. Evidência preservada — `Sale.status = CONCLUIDA` não implica trabalho terminado

- **Caso online real (sem PII), prod `#104`**: `source=SITE`, `openedInPdv=false`, sem `OrderRequest`, `OnlinePayment` PIX `RECEIVED` (paidAt = closedAt = occurredAt, 25/08 20:20), `closedById` nulo (conclusão pelo webhook PAY-10 no ato do pagamento), `progress=NOVO`, `progressUpdatedAt` nulo. A venda ficou **economicamente concluída no segundo em que foi criada**; o eixo operacional nunca foi tocado. O KDS de prod a mostrava (24 h) como trabalho; `/hoje` a projeta como "Concluído".
- Prova complementar histórica `#37` (08/08, online pago, 4 itens de cozinha): CONCLUIDA no webhook às 14:26 e **progress avançado até ENTREGUE às 15:53** pelo KDS — 87 min de trabalho físico **depois** da conclusão econômica.
- Conclusão: `Sale.status` é o eixo **econômico** (efeitos: estoque, fidelidade, caixa). O eixo **operacional** é `Sale.progress` (standalone) / `OrderRequest.status` (vinculada). Um filtro de fila baseado só em `status` (H1 "só ABERTA") **esconderia** trabalho — **H1 = REJECTED**. A heurística "tem `OnlinePayment` ⇒ KDS" (H2, `137d8e7`) também é **REJECTED**: escondia as vendas concluídas manualmente que ainda deviam entrega (§4) e não prova que o pagamento online implique preparo (o `#104` tem `kitchenItems=0` — item de pronta-entrega; o que ficou pendente foi **fulfillment**: separar/entregar, não "cozinhar").

## 2. Discriminadores persistidos (auditoria do schema/código, nomes reais)

| Campo | Onde é escrito | O que prova |
|---|---|---|
| `Sale.openedInPdv` (Boolean, default false) | **só** `PdvClient` → `createSaleAction({ source: "LOJA", openedInPdv: true })` | venda de balcão do PDV: checkout = itens + pagamento + `concludeSaleAction` no ato; entrega imediata **por construção** (não há etapa de cozinha no fluxo do PDV) |
| `Sale.source` (LOJA/IFOOD/WHATSAPP/SITE/OUTRO) | criação (PDV=LOJA; site=SITE; `/vendas` manual=LOJA/WHATSAPP; `approveOrderRequest`=OUTRO) | canal de origem; **não** prova fulfillment |
| `Sale.orderRequest` (relação 1:1) | `approveOrderRequest` | venda vinculada a encomenda → a **encomenda** é a fonte operacional (B1–B3, DATA-018) |
| `OrderRequest.status` + `deliveryMode` (PICKUP/DELIVERY) | `setOrderRequestStatus`/orquestrador | estado operacional da encomenda; terminal = ENTREGUE/CANCELADA/RECUSADA |
| `Sale.progress` (+`progressUpdatedAt`) | `setSaleProgress` (KDS, chat IA, orquestrador START_DELIVERY) | etapa operacional da venda standalone; terminal = ENTREGUE (F1.1: só via `concludeSaleCore`/alinhamento) |
| `Sale.status`, `closedAt`, `closedById` | `concludeSaleCore` (webhook → `closedById` nulo; manual/OR → ator) | conclusão **econômica**; `closedById` nulo ⇒ webhook |
| `OnlinePayment` (relação; status PENDING/RECEIVED/CONFIRMED/…) | checkout público + webhook Asaas | compra online e seu pagamento; **não** prova preparo nem entrega |
| `Product.requiresKitchen` / `Combo.requiresKitchen` | cadastro | item depende da cozinha (horário); pedido **imediato** do site nunca contém item de cozinha (`public-order.service` rejeita: "é feito na cozinha e precisa de agendamento") — logo venda SITE imediata = pronta-entrega/empório, cujo trabalho é separar/entregar |
| `Sale.salesEventId`/`salesEventWindowId` | pré-venda | evento; não usado pelo KDS |

Não existe campo "fulfillment concluído" separado de `progress`/`OrderRequest.status`. Não há campo "entregue no ato" na conclusão manual.

## 3. Matriz por origem real

| Fluxo | Discriminador persistido | `status` após pagamento | `progress` após pagamento | Trabalho físico pendente possível? | Entra no KDS? | Condição terminal do KDS |
|---|---|---|---|---|---|---|
| PDV imediato (balcão) | `openedInPdv=true` (+`source=LOJA`) | CONCLUIDA no checkout (mediana 41 s após `occurredAt`; 78/80 concluídas, 1 aberta, 1 cancelada) | NOVO (0/80 jamais avançou; 1 ENTREGUE) | **Não** — entrega no ato, por construção | **Não** (nunca) | — |
| Pedido online imediato (site, pronta-entrega) | `source=SITE`, `OnlinePayment`, sem `orderRequest`, `requiresKitchen=false` nos itens | CONCLUIDA **no webhook** (antes de separar/entregar) ou ABERTA (pagar na retirada) | NOVO até alguém avançar | **Sim** (separar, embalar, entregar/retirar) | **Sim** | `progress = ENTREGUE` |
| Venda manual `/vendas` (WhatsApp/loja) | `source=WHATSAPP|LOJA`, `openedInPdv=false`, sem OR | ABERTA até `completeSaleManually` (F1.2: exige quitação); CONCLUIDA na quitação (mediana 2 h 48 min) | NOVO/CONFIRMADO (13 criadas já CONFIRMADO) | **Sim** — e a conclusão manual não registra entrega (§4) | **Sim** | `progress = ENTREGUE` |
| Encomenda vinculada (retirada/entrega) | `orderRequest` presente (+`deliveryMode`) | CONCLUIDA quando OR → ENTREGUE (DATA-018) | não canônico (doc 131) | Sim enquanto OR não terminal | **Sim** (enquanto OR não terminal) | `OrderRequest.status ∈ {ENTREGUE, CANCELADA, RECUSADA}` |
| Cancelada (qualquer) | `status=CANCELADA` | — | — | Não | Não | — |

## 4. PDV — por que 0/80 estruturalmente

`PdvClient` cria a venda com `openedInPdv: true` (`createSaleAction`), registra pagamentos (`addSalePaymentAction`) e chama `concludeSaleAction` no fechamento; não existe botão/etapa de progresso no PDV; o produto é entregue no balcão na mesma interação. Persistido: `openedInPdv=true` em 80 vendas, `progressUpdatedAt` nulo em todas, conclusão mediana 41 s. O discriminador explícito é `Sale.openedInPdv` — **preferido** a qualquer inferência por `status`/tempo. (Vendas `LOJA` com `openedInPdv=false` são as registradas manualmente em `/vendas`: 19 delas chegaram a ENTREGUE pelo KDS — ou seja, LOJA-não-PDV **usa** o KDS.)

## 5. Online — o que prova o trabalho pendente

O único dado persistido que indica "fulfillment não registrado" é `progress ≠ ENTREGUE` (com `progressUpdatedAt` nulo). Nenhum campo prova que a entrega **aconteceu** sem que alguém a registre; nenhum campo prova que **não** aconteceu. Portanto a fila deve mostrar até o registro terminal — jamais deduzir entrega de pagamento. `OnlinePayment` **não** é usado como critério (§9 do GO).

## 6. Encomendas — fonte operacional

Para vinculada, `OrderRequest.status` é a fonte de preparo (canônica em B1–B3 e DATA-018; `Sale.progress` da vinculada não é canônico). O KDS passa a **sair** quando a encomenda é terminal e a **manter** enquanto não for — mesmo que a Sale esteja CONCLUIDA (caso R2 dentro da janela: trabalho/revisão pendente, não deve sumir). A coluna exibida continua por `Sale.progress` (contrato do `KdsBoard`) — ver UX-KDS-02b em §10.

## 7. `progress` como eixo terminal

Sim: `KDS ⇔ ELEGÍVEL ∧ ¬terminal`, com terminal = `progress = ENTREGUE` (standalone) ou OR terminal (vinculada). Os dados sustentam: 30 CONCLUIDA×ENTREGUE + 19 LOJA-não-PDV ENTREGUE + `#37` mostram o eixo sendo usado como término real quando a cozinha opera o painel.

## 8. Ambiguidade residual (dado persistido insuficiente — reportada, não heurística)

Vendas standalone **não-PDV concluídas manualmente** com `progress` não terminal: 19 nos últimos 7 d (WhatsApp 18, LOJA 1; todas `closedById` presente, `progressUpdatedAt` nulo; Δ occurredAt→closedAt de 0 a 352 min). O dado persistido **não distingue** "quitada na entrega" de "quitada antes da entrega" (não existe atributo "entregue no ato" na conclusão manual). Conforme §15 do GO, **não se inventa heurística**: a regra escolhida as **mantém** na fila (até `progress = ENTREGUE` ou fim da janela de 24 h) — comportamento idêntico ao de prod hoje para elas (nada é escondido por engano). **Atributo explícito necessário** (F2, com GO próprio): registrar entrega na conclusão manual (ex.: `completeSaleManually` com "entregue no ato" ⇒ `progress = ENTREGUE` na mesma tx) — mudança de lifecycle/UI, fora deste GO.

## 9. Hipóteses

| H | Regra | PDV | Online | Vinculada | Blast radius | Lifecycle | Schema | Histórico |
|---|---|---|---|---|---|---|---|---|
| H1 | só `status = ABERTA` | ok | **esconde** paga-online pendente | esconde R2 na janela | baixo | 0 | 0 | ok | **REJECTED** |
| H2 (`137d8e7`) | ABERTA ∨ (CONCLUIDA ∧ OnlinePayment pago) | ok | ok | ok | baixo | 0 | 0 | ok | **REJECTED** — heurística sem prova; esconde manual-concluída pendente (teste crítico falha) |
| **H2A** | elegível = `openedInPdv=false` ∧ `status≠CANCELADA`; terminal = `progress=ENTREGUE` ∨ OR terminal | **ok (estrutural)** | ok (mostra até entrega) | ok (OR = fonte) | 1 função, leitura | 0 | 0 | ok (`openedInPdv` default false → vendas antigas tratadas como não-PDV; fora da janela) | **SELECIONADA** |
| H2B | vinculada por OR, standalone por source/progress | = H2A para vinculada; para standalone precisaria de "source ⇒ preparo" (não persistido) | — | — | — | — | — | — | subsumida por H2A (o único discriminador estrutural é `openedInPdv`, não `source`) |
| H3 | KDS via OperationalOrder (`deriveOperationalStatus`) | idem `/hoje`: hoje projeta CONCLUIDA standalone como ENTREGUE → esconderia `#104` (§10) | ✗ hoje | ✓ | médio (contrato do KdsBoard) | 0 | 0 | ok | correta **só** após corrigir a derivação standalone (§10) — F2 |
| H4 | outro discriminador persistido (`requiresKitchen`, `source`, `OnlinePayment`) | `requiresKitchen` = horário de cozinha, não fulfillment (61 vendas sem item de cozinha ainda exigem entrega) | ✗ | ✗ | — | — | — | — | **REJECTED** |

## 10. UX-KDS-02 — `/hoje` projeta como "Concluído" trabalho pendente (PROD OBSERVED)

- **Formalização:** venda standalone paga/concluída online (ou concluída manualmente antes da entrega) com fulfillment pendente → `/hoje`/OperationalOrder = `ENTREGUE` (Concluído), capabilities `[]`.
- **Root cause (mapeada, não presumida):** `src/domain/operational-order.ts › deriveOperationalStatus`, ramo "Sale pura": `if (i.saleStatus === "CONCLUIDA") return ok("ENTREGUE")` — o estado **econômico** terminal é promovido a estado **operacional** terminal, ignorando `progress`. Para vinculadas o domínio já usa o eixo operacional (`OrderRequest.status`), por isso o conflito é só standalone.
- **Frequência/fluxos afetados:** prod all-time 1 caso online (`#104`); potencialmente **todas** as vendas standalone concluídas antes da entrega (online pagas; manuais quitadas antes) — 19 concluídas manualmente nos últimos 7 d são indistinguíveis (§8). Consequência operacional: `/hoje` pode esconder trabalho; o KDS (com H2A) **não** esconde — por isso `/hoje` não é a única fila.
- **Correção segura junto?** Não sem ampliar o slice: trocar a derivação standalone para o eixo `progress` (respeitando `openedInPdv` como entrega imediata) muda contadores/buckets de `/hoje` (as 19 manuais-concluídas virariam "ativas" no dia), afeta `consistency`/`capabilities` (uma CONCLUIDA+NOVO ganharia ação COMPLETE?) e a autoridade do orquestrador (R-b). Exige o mesmo atributo explícito de §8 para não trocar um erro por outro. **Mantido separado: UX-KDS-02 = OPEN / PROD OBSERVED** (F2, junto com H3). Registro adicional **UX-KDS-02b**: KDS exibe vinculadas na coluna de `Sale.progress` (não da encomenda) e "Entregue" nelas falha pelo guard de vinculada.
- Gate do §21: com H2A o KDS **não** esconde esse trabalho ⇒ UX-KDS-01 pode seguir sem depender da correção de `/hoje`.

## 11. Regra unificada (meta) e regra implementada

Meta: KDS, `/hoje` e OperationalOrder responderem "ainda há trabalho físico?" pelo eixo operacional (`progress`/OR) com elegibilidade `openedInPdv=false`, sem exigir que `status` e fulfillment sejam o mesmo eixo. Implementado agora (só KDS; §10 explica por que `/hoje` fica para F2):

```
KDS ⇔ openedInPdv = false
     ∧ status ≠ CANCELADA
     ∧ progress ≠ ENTREGUE
     ∧ occurredAt ≥ now − 24 h
     ∧ ( sem OrderRequest ∨ OrderRequest.status ∉ {ENTREGUE, CANCELADA, RECUSADA} )
```

Nenhuma Sale é reaberta ou alterada (§13 do GO): a fila é uma leitura. Arquivo único: `src/server/services/sales.service.ts › getKdsOrders` (+19/−5). `lifecycle service delta = 0 · payment service delta = 0 · schema delta = 0 · data mutation = 0`.

## 12. Testes

`tests/integration/ux-kds-01-projection.test.ts` (8): **crítico** "conclusão econômica não implica operacional" (CONCLUIDA + NOVO/CONFIRMADO/PREPARANDO/PRONTO/SAIU_ENTREGA, não PDV, sem pagamento online → aparecem — falha em qualquer regra por `status` ou por `OnlinePayment`); PDV CONCLUIDA+NOVO e PDV ABERTA+NOVO → não; ABERTA site/WhatsApp/loja → sim; online pago pendente → sim, online pago ENTREGUE → não, PENDING+ABERTA → sim; terminal real (progress ENTREGUE, CANCELADA) → não; vinculada APROVADA/EM_PRODUCAO/PRONTA (inclusive Sale CONCLUIDA) → sim, ENTREGUE/CANCELADA → não; janela; query sem mutação.

| Alvo | Resultado |
|---|---|
| **GREEN** em `9a71988` (H2A) | 8/8 |
| **RED** em `2aaed9a` (prod) | 2 falhas (PDV aparece; vinculada ENTREGUE+ABERTA aparece) |
| **RED** em `137d8e7` (H2/OnlinePayment) | 3 falhas — inclui o teste crítico (esconde CONCLUIDA manual pendente) e vinculada PRONTA+CONCLUIDA |

Suítes (worktree `F:	mpcx-kds`, staging `:5544`, sem waiver): targeted 15 arquivos / 119 (1 falha de ordem em `data-019-invariants` #19 — outbox worker, dependente da ordem do subconjunto; isolada 5/5 e verde na suíte completa) · unit 12 / 107 · components 8 / 46 · security 22 / 189 · **integração completa: 49 arquivos / 337 testes verdes na primeira execução** (inclui R-b `opord-divergence-deny` 6/6, DATA-031 `f1-1-terminal-completion`, DATA-032 `f1-2-data-032-completion-boundary`, DATA-018 `data-018-entregue-sem-efeitos` + `b31-delivery-bridge`, PAY-10 `pay-10-late-payment`, R1 `uxmsg-r1-orchestration`, DATA-019 ×2, OperationalOrder `operational-order` + `f1-1-ux-projection`, `hoje`, `pedidos-agenda`) · tsc 0 · lint "No ESLint warnings or errors" · audit 0.

**Browser (staging, fixtures `kdsb-*`, dev server do runtime H2A):** `GET /api/admin/kds` = 5 pedidos — #6516 ABERTA/NOVO site · #6517 ABERTA/PREPARANDO WhatsApp · **#6520 CONCLUIDA manual/CONFIRMADO** (econômico ≠ operacional: aparece) · **#6521 CONCLUIDA por pagamento online/NOVO** (aparece) · #6523 vinculada com encomenda EM_PRODUCAO; **ausentes** #6518 PDV concluída, #6519 PDV aberta, #6522 progress ENTREGUE, #6524 vinculada com encomenda ENTREGUE. KDS desktop (Chrome real, screenshot): Recebido 3 (#6523, #6516, #6521), Confirmado 1 (#6520), Preparando 1 (#6517); 0 botões Cancelar/Reabrir; ações = etapas. KDS mobile 375×812 (iframe no Chrome real, screenshot): colunas empilhadas, `scrollWidth 358`, mesmos 5 cards. `/hoje` (screenshot): Aguardando 2 (#6516 e #6519 — o PDV aberto aparece em `/hoje`, comportamento pré-existente), Em produção 2 (encomenda + #6517), Prontos 0, **Concluídos 5** (#6518, **#6520**, **#6521**, #6522, #6524), Revisão 0 — i.e., `/hoje` projeta como concluídas as duas vendas que o KDS (corretamente) mantém como trabalho: **finding UX-KDS-02 explícito e reproduzido**.

## 13. Recon de prod com a regra nova (read-only; 2026-09-08 16:26Z)

| Janela | KDS atual | KDS novo (H2A) | Removidos | Adicionados | Retidos |
|---|---|---|---|---|---|
| últimas 24 h (agora) | 0 | 0 | 0 | 0 | 0 |
| sábado 06/09 (05/09 13Z → 06/09 13Z) | 16 | 9 | 7 = PDV CONCLUIDA/NOVO (**corretamente removidos**) | 0 | 9 = WhatsApp concluídas manualmente (CONFIRMADO 5, NOVO 4) — **ambíguas** (§8), mantidas |
| últimos 7 d | 42 | 19 | 23 = PDV CONCLUIDA/NOVO 22 + vinculada com OR **ENTREGUE** 1 (**corretamente removidos**) | 0 | 19 = manuais-concluídas (WhatsApp 18, LOJA 1) — **ambíguas**, mantidas |

Trabalho pendente escondido por engano: **0** (nada removido além de PDV imediato e encomenda já entregue; os ambíguos permanecem visíveis). Removidos investigados: os 22 PDV têm conclusão mediana 41 s após a venda e `progressUpdatedAt` nulo em 100% (entrega no ato); a vinculada removida tem OR ENTREGUE (entregue por DATA-018).

## 14. Veredito

**UX-KDS-01 = FIXED IN STAGING / READY FOR RC** com a regra H2A (`9a71988` = prod `2aaed9a` + `getKdsOrders`; `137d8e7` SUPERSEDED). Regra por `status` = REJECTED; heurística por `OnlinePayment` = REJECTED. O KDS não esconde trabalho pendente (recon prod: 0 removidos além de PDV imediato e encomenda já entregue; ambíguos §8 mantidos visíveis). Lifecycle/payment/schema/dados: delta 0. Suíte completa 49/337; tsc/lint/audit 0; browser desktop+mobile OK.

**UX-KDS-02 = OPEN / PROD OBSERVED** (root cause §10: `deriveOperationalStatus` promove CONCLUIDA standalone a ENTREGUE operacional). Correção segura exige o atributo explícito de entrega na conclusão manual (§8) e revisão de consistência/capabilities/autoridade — F2 com GO próprio. Registrado também **UX-KDS-02b** (vinculadas no KDS pela `Sale.progress`; "Entregue" falha pelo guard de vinculada).

**RC recomendado:** deploy curto de `9a71988` sobre `2aaed9a` (swap de imagem, 0 migrations, runbook doc 135) após GO — o KDS passa a excluir o balcão do PDV e a respeitar a encomenda como fonte; nenhum trabalho real deixa de aparecer. Não deployar `137d8e7`.
