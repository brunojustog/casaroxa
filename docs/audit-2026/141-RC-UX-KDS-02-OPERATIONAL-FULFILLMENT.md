# 141 — RC UX-KDS-02 + UX-KDS-02b · Operational fulfillment (release candidate sobre `9a71988`)

**Data:** 2026-09-08 · **Branch:** `rc/ux-kds-02` (= `fix/ux-kds-02`, head `2f6d0c9`, worktree `F:\tmp\rcx-kds2`) · **Runtime RC:** `ee312f1` (filho direto de prod `9a71988`) · **Base prod:** `casa-roxa-gestao:release-20260908-kds01-9a71988`, schema 57 · **Doc autoritativo de semântica:** 140 · **Modo:** RC build congelado + gates; **0 deploy, 0 migration, 0 mutação de dados** · **Veredito:** §21.

Nenhum nome/telefone de cliente neste documento; registros só por número interno.

## 1. Base exata

| Prova | Valor |
|---|---|
| `git merge-base ee312f1 9a71988` | `9a71988` |
| `ee312f1^` | `9a71988` |
| Prod (18:55:50Z, read-only) | `release-20260908-kds01-9a71988`, `/app/COMMIT commit=9a71988 lock_sha256=08bde82c…d275`, restarts 0, 57 migrations aplicadas / pending 0, 0 `Sale`/`OrderRequest` atualizadas desde o swap |
| Schema | `git diff 9a71988 ee312f1 -- prisma` = vazio; 57 diretórios de migration em `prisma/migrations` no worktree de build (+ `migration_lock.toml`) = prod 57 |
| Delta runtime real | `git diff --stat 9a71988 ee312f1` = **7 arquivos, +219 / −29** |

## 2. Manifest fechado (7 arquivos, nenhum extra)

| Arquivo | Classe | Delta |
|---|---|---|
| `src/domain/operational-order.ts` | OperationalOrder projection (`StatusInput.openedInPdv/concludedByPayment`, kind `SALE_CONCLUDED_FULFILLMENT_UNRECORDED`, branch de venda pura) | +26 / −1 |
| `src/server/services/operational-order.service.ts` | OperationalOrder service/mappers (alimentam os 2 flags) | +5 |
| `src/server/services/operational-order-orchestrator.service.ts` | orchestrator authority (`assertNotDivergent` lê `openedInPdv` + `onlinePayment.status`) | +23 / −4 |
| `src/domain/kds.ts` | KDS domain (puro: `kdsColumnForOperationalStatus`, `projectKdsRow`) | +88 (novo) |
| `src/app/api/admin/kds/route.ts` | KDS API (projeção por linha: `column`, `linked`, `canonicalId`, `action`, `actionLabel`, `nextProgress`, `review`) | +37 / −5 |
| `src/components/kds/KdsBoard.tsx` | KDS UI (vinculada → `advanceOperationalOrderAction`; venda pura → `setSaleProgressAction`; nota de revisão; badge Encomenda) | +66 / −19 |
| `src/server/services/sales.service.ts` | KDS query/select (`getKdsOrders` select += `openedInPdv`, `orderRequest {id,status,deliveryMode}`; `where` H2A inalterado) | +3 |

## 3. Prova de autoridade de `concludedByPayment`

Derivação em **todos** os pontos do runtime (grep do código real):

| Local | Expressão |
|---|---|
| `operational-order.service.ts:145` (mapOrderRequest) e `:180` (mapStandaloneSale) | `sale.onlinePayment?.status === "RECEIVED" \|\| === "CONFIRMED"` |
| `operational-order-orchestrator.service.ts:65` (`assertNotDivergent`) | `paid = (st) => st === "RECEIVED" \|\| st === "CONFIRMED"` sobre `onlinePayment.status` |
| `domain/kds.ts:57` | `row.onlinePaymentStatus === "RECEIVED" \|\| === "CONFIRMED"` |

Ou seja: **`OnlinePayment.status ∈ {RECEIVED, CONFIRMED}`** — evidência persistida escrita exclusivamente pelo webhook Asaas (PAY-10) — e nada mais. O branch de venda pura de `deriveOperationalStatus` não lê `closedById`, `source`, timestamps, `notes`, operador nem ausência de ator (grep em `operational-order.ts`/`kds.ts`: `closedById` 0 ocorrências; `source` só em `deriveOrigin`, que não participa do status). **heuristic = NO.** Teste §7 do RC prova que `source=SITE` sem pagamento confirmado (ou com `OnlinePayment PENDING`) **não** conta como concluída por pagamento.

## 4. Eixos

| Eixo | Campo | Regra no RC |
|---|---|---|
| Econômico | `Sale.status` | nunca decide fulfillment; efeitos via `concludeSaleCore` (intocado) |
| Operacional venda pura | `Sale.progress` | terminal só `ENTREGUE`; CONCLUIDA + pendente → ativo (pago online) ou revisão (manual); PDV terminal |
| Operacional vinculada | `OrderRequest.status` | fonte única; `Sale.progress` é tracking secundário |

Teste explícito "economic completion does not imply operational completion" agora cobre KDS (`ux-kds-01-projection` teste crítico), OperationalOrder (`operational-order.test.ts` domain) e `/hoje` (`ux-kds-02-fulfillment-semantics` §6).

## 5. PDV

`openedInPdv=true + CONCLUIDA` → ENTREGUE/OK com progress NOVO, CONFIRMADO, PREPARANDO, PRONTO, SAIU_ENTREGA e ENTREGUE (domain loop) e, em `/hoje`, nunca ativo nem revisão, contador `completedTodayCount` +5 (integração RC §5). Regra adjudicada: checkout do PDV = pagamento + entrega no ato (doc 137 §4: 0/80 jamais avançou etapa).

## 6. SITE pago

`openedInPdv=false + OnlinePayment RECEIVED/CONFIRMED + CONCLUIDA + progress NOVO/PREPARANDO/PRONTO/SAIU_ENTREGA` → NOT terminal; `/hoje` hoje com status RECEBIDO/EM_PRODUCAO/PRONTO/EM_ENTREGA, OK, capabilities > 0 (RC §6); `progress ENTREGUE` → terminal (fora das filas). CONFIRM sobre a pendente é aceito pelo orquestrador.

## 7. Ambiguidade manual

`standalone + openedInPdv=false + CONCLUIDA + progress pendente + sem OnlinePayment RECEIVED/CONFIRMED` (WhatsApp, LOJA, SITE concluída por operador, SITE com pagamento PENDING) → `consistency=DIVERGENT`, `divergence.kind=SALE_CONCLUDED_FULFILLMENT_UNRECORDED` (`reviewRequired=true`, `autoRepair=false`), bucket `review`, `capabilities.actions=[]`, `blockedByDivergence=true` (RC §3 e §7). Nomes reais do código.

## 8. Server deny

`advanceOperationalOrderAction` contra a manual ambígua: ADMIN e OPERADOR × 5 replays × 5 ações (CONFIRM, START_PRODUCTION, MARK_READY, START_DELIVERY, COMPLETE) = **50 tentativas, 50 DENY** com mensagem humana do kind; snapshot `Sale` (status/progress/closedAt/closedById/totalPaid/updatedAt) + estoque + fidelidade + outbox **idênticos** antes/depois (RC §9). R-b preservado (`opord-divergence-deny` 6/6: R2, DATA-031, cancel mismatch).

## 9. Ação de fulfillment da venda pura

KDS "Entregue" → `setSaleProgressAction(id, {progress: ENTREGUE})` em venda pura CONCLUIDA: `progress → ENTREGUE`; `status` permanece CONCLUIDA; `closedAt`, `totalPaid`, `SalePayment` count, `StockMovement` count, `LoyaltyTransaction` count **idênticos** (RC §10). Registra fulfillment operacional; não "reconclui" economicamente. Sai da revisão para concluído.

## 10. KDS vinculada

Display state, ação e condição terminal derivados da `OrderRequest` (`projectKdsRow`): OR EM_PRODUCAO + Sale NOVO → coluna PREPARANDO (não NOVO) e MARK_READY; OR APROVADA → CONFIRMADO/START_PRODUCTION; OR PENDENTE → NOVO/CONFIRM; OR PRONTA retirada → PRONTO/COMPLETE; OR PRONTA entrega → PRONTO/START_DELIVERY; OR terminal → sem coluna (não renderizada; H2A já a exclui). `nextProgress` é sempre `null` em vinculada (nunca `setSaleProgress`). Autoridade: `advanceOperationalOrderAction` → `assertNotDivergent` DB-current → primitives canônicas da encomenda.

## 11. B3.1 / DATA-018

`OR PRONTA (DELIVERY)` → START_DELIVERY → `Sale.progress=SAIU_ENTREGA`, OR permanece PRONTA, read model EM_ENTREGA/OK, KDS coluna SAIU_ENTREGA com COMPLETE → COMPLETE → `OR ENTREGUE` → `concludeSaleCore` (Sale CONCLUIDA, `closedById` = ator). Provado em integração (RC §8, `b31-delivery-bridge`, `data-018-entregue-sem-efeitos`) e no browser (§17).

## 12. Exclusividade de buckets

RC §15: ativo (`today`), revisão (`review`) e concluído (contador) para três registros da mesma suíte — cada um em exatamente um; nenhum `canonicalId` repetido entre `today/overdue/review`; `counts.revisao = review.length`; `totalOrders = today + overdue`. Terminal-hoje só no contador.

## 13. Impacto produtivo (release note)

Snapshot read-only 18:55Z (janela real do `listToday`: dia SP 08/09 + 14 dias):

| | prod (`9a71988`) | RC (`ee312f1`) |
|---|---|---|
| ativos | 0 | **1** (atrasado: `#104`, site pago online 25/08, `progress NOVO`, `closedById` nulo) |
| revisão | 4 (3 R2 + 1 cancel mismatch, vinculadas) | **24** (+20 manuais: WhatsApp 18, LOJA 1, site-operador 1; 30/08–06/09) |
| concluídos-hoje | 0 | 0 |

Transições: `none→active` 1 · `none→review` 20 · `completed→active` 0 · `completed→review` 0 · `active→review` 0. Nenhuma inesperada (todas as 20 têm `closedById` presente, 19/20 SalePayment, 0/20 `progressUpdatedAt` — perfil exato da conclusão manual sem entrega registrada). **O contador de revisão pode subir materialmente no deploy porque fulfillment ambíguo histórico passa a ser exibido — isso é projeção, não mutação de dados.** Os números reais no deploy dependerão da janela do dia; a resolução é a cozinha registrar "Entregue" (efeito 0) ou a decisão F2 (§15).

## 14. Históricos

DATA-032-R: R2 (`OR PRONTA + Sale CONCLUIDA`) = revisão, `capabilities=[]`, kind `SALE_CONCLUDED_ORDER_OPEN`, COMPLETE fabricado negado, sem reparo (RC teste 5 e 11; `opord-divergence-deny`). A07 (`OR ENTREGUE + Sale CONCLUIDA/NOVO`) = ENTREGUE/OK canônico, concluído. Nenhuma mutation.

## 15. Schema

`schema delta = 0`, `migration = 0` (prod 57 = artefato 57, §18). `Sale.fulfilledAt/fulfilledById` (doc 140 §13) permanece apenas documento — **não implementado**.

Lifecycle/payment floor (`git diff 9a71988 ee312f1`): `payment.service.ts` 0 linhas · `order-request.service.ts` 0 · `sales.service.ts` = só 3 linhas de `select` em `getKdsOrders` (`concludeSaleCore`, `completeSaleManually`, `setSaleProgress`, `concludeSale`, `SalePayment` intocados) · `operational-capabilities.ts` 0.

## 16. Testes (`2f6d0c9`, staging Postgres 5544)

| Suíte | Resultado |
|---|---|
| RED (runtime `9a71988`) | domain 3 failed / 38; integração `ux-kds-02` 8 failed / 11 (doc 140 §14) |
| `ux-kds-02-fulfillment-semantics` (RC, +4 gates) | **15 / 15** |
| Regressões alvo (UX-KDS-01, UX-KDS-02/02b, R-b, DATA-031, DATA-032, DATA-018, PAY-10, R1, DATA-019, B3.1, RBAC, /hoje, /pedidos, /agenda, KDS) | **22 arquivos / 192 testes / 0 falhas** |
| Integração completa (final, banco limpo) | **50 arquivos / 352 testes / 0 falhas — 1ª execução, sem waiver** |
| Unit / Components / Security | 13/123 · 8/46 · 22/189 |
| `tsc --noEmit` / `npm run lint` / `npm audit` (prod e full) | 0 / 0 / 0 |

## 17. Browser RC (dev server do worktree `rcx-kds2` em `2f6d0c9` = runtime `ee312f1`, porta 3100, JWT local sem senha, fixtures `uxkds2b-` criadas e removidas, aba nova sem histórico de console)

Desktop 1280×720: `/hoje` — SITE pago pendente `#9780` ativo (Recebido/Confirmar); manual ambígua `#9781` (CONFIRMADO) e `#9787` (SAIU_ENTREGA) em **Revisão (2)** sem ação; PDV `#9782` em Concluídos; vinculada terminal `ER-5241` em Concluídos e **ausente do KDS**. `/cozinha` — `#9784` (Sale NOVO, OR EM_PRODUCAO) em **Preparando** com badge Encomenda e "Marcar pronto"; `#9785` (OR PRONTA entrega) em Pronto com "Saiu para entrega"; 6 cards, `#9786` ausente. Fluxo clicado: `#9784` Marcar pronto → Pronto/"Entregar" → Entregar → some (DB `ER-5239 ENTREGUE`, Sale CONCLUIDA `closedBy` admin); `#9785` Saiu para entrega → Em entrega/"Entregar" (bridge) → Entregar → some (DB `ER-5240 ENTREGUE`, Sale CONCLUIDA/SAIU_ENTREGA); `#9787` Entregue → CONCLUIDA/ENTREGUE, pagamentos/estoque/fidelidade 0; `#9783` (venda pura) Marcar pronto → Pronto. `/hoje` depois: Aguardando 1 · Prontos 1 · **Concluídos 5** · **Revisão 1**. Console: **0 erros** (aba nova). Mobile 375×812: `/hoje` e `/cozinha` empilhados, `scrollWidth = 375`, 0 erros.

## 18. Artefato (congelado)

| Campo | Valor |
|---|---|
| tag | `casa-roxa-gestao:release-20260908-kds02-ee312f1` |
| source base | `9a71988` |
| runtime | `ee312f1` |
| Image ID | `sha256:f77b6e44519fdce7bd13973c2a59dc29e7587c81a51c6afa4cd0781d3e1dd5b0` |
| OCI revision / created | `ee312f1` / `2026-09-08T19:00:34Z` |
| `/app/COMMIT` | `commit=ee312f1 lock_sha256=08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275 build_date=2026-09-08T19:00:34Z` |
| Node | `v20.20.2` |
| lock SHA256 | `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275` (= prod `08bde82c…d275`) |
| tar | `F:\tmp\rcx-kds-artifacts\casa-roxa-gestao-release-20260908-kds02-ee312f1.tar` · SHA256 `37cf0b3c7f548cfb9cfc55f3b75a9ffa49730794e764e0fdd4a7bab2a9f5387e` · **414474752** bytes · integridade OK (27 entradas, `.env.staging` no tar = 0) |
| migrations no artefato | 57 (última `20260903140000_data057_casa_churrasco_subcategory`) = prod 57 |
| build | Node 20 clean-room (`node:20` no Dockerfile), `npm ci`, `npm run build`, `docker build --no-cache`; `BUILD_EXIT=0`; Image ID idêntica antes/depois do `docker save` |
| marcadores no bundle (grep no container; strings acentuadas re-verificadas: `Em revis` 2 arquivos, `foi registrada` 3, `manual necess` 3 — os zeros do 1º grep eram só a acentuação escapada) | kds02_markers: fulfillment_kind=3 fulfillment_msg=0 concludedByPayment=3 kds_projection=1 kds_review_note=0 kds_linked_badge=1 · kds01_rule_preserved: openedInPdv:!1,status:{not:"CANCELADA"},progress:{not:"ENTREGUE"},occurredAt:{gte:a},OR:[{orderRequest:{is:null}},{orderRequest:{status:{notIn:["ENTREGUE","CANC · concludedByPayment_derivation: concludedByPayment:a.onlinePayment?.status==="RECEIVED"||a.onlinePayment?.status==="CONFIRMED" concludedByPayment:b?.onlinePayment?.status==="RECEIVED"||b?.onlinePayment?.status==="CONFIRMED" concludedByPayment:d(a.onlinePayment?.status) concludedByPayment:d(a.sale?.onlinePayment?.status) · rc0_markers: orchestrator_deny=1 divergence_gate=0 bridge=1 f12_linked_guard=2 pay10_preserved=2 |

Nenhum código mudou após o build: worktree de build `F:\tmp\rcx-kds2-build` detached em `ee312f1`, árvore limpa; a branch `rc/ux-kds-02` (`2f6d0c9`) só adiciona testes/docs sobre `ee312f1` (diff de `src` sem `*.test.ts` entre `ee312f1` e `2f6d0c9` = vazio).

## 19. EtherHiding

| Marcador | arquivos | não-FAXINEIRO |
|---|---|---|
| `bsc-dataseed` | 0 | 0 |
| `binance\.org` | 0 | 0 |
| `eth_call` | 4 | 0 |
| `ethers\.` | 0 | 0 |
| `web3\.` | 0 | 0 |
| `clearfake|ClearFake|EtherHiding` | 3 | 0 |
| `atob\(\s*unescape` | 0 | 0 |
| `document\.currentScript\.remove` | 0 | 0 |
| `checkUA` | 0 | 0 |
| `navigator\.webdriver.*eval` | 0 | 0 |
| `String\.fromCharCode\(.{0,40}\)\s*\)\s*\)` | 3 | 2 |
| `isBot` | 119 | 117 |
| `0x[a-fA-F0-9]{40}` | 0 | 0 |

fromCharCode fora do FAXINEIRO: `.next/server/app/(app)/importar/page.js
.next/server/app/api/export/pdf/route.js` · amostra isBot: `erable:!0,get:b[c]})}(b,{isBot:function(){return e},use` · scripts externos em HTML: `(nenhum)` · crypto_libs=0. Benignos conhecidos (docs 134/138): `isBot` (detecção de bot do Next/analytics), `String.fromCharCode` em SheetJS/jsPDF, `0x…40` em hashes de chunk; nenhum marcador de EtherHiding/ClearFake (bsc-dataseed, binance.org, eth_call, ethers/web3, atob(unescape, currentScript.remove, checkUA, webdriver+eval) → **malicious = 0**.

## 20. Implicações de deploy

- Swap de imagem `release-20260908-kds01-9a71988` → `release-20260908-kds02-ee312f1` (runbook doc 139: identidade, contrato em container efêmero, `prisma migrate status` = "up to date" com a imagem nova, recovery dump + backup do compose, `sed` + `docker compose up -d --no-build app`, health, observações).
- **0 migrations** (57 → 57); **0 mutação de dados**; rollback = `release-20260908-kds01-9a71988` (imagem já no host).
- Comportamento visível imediatamente: `/hoje` revisão ≈ 24 e 1 atrasado (§13) até a cozinha registrar entregas; KDS passa a mostrar encomendas pela etapa real e com botões que o servidor aceita; nada some do KDS (H2A inalterado).
- Não resolve DATA-033, PAY-12, `reopenSale`; não implementa `fulfilledAt` (F2).

## 21. Veredito

Todos os gates do GO verdes: base exata, manifest de 7 arquivos, `concludedByPayment` sem heurística, eixos/PDV/SITE/manual testados, deny ×5 server-side, ação de fulfillment com deltas 0, KDS vinculada via orquestrador (B3.1/DATA-018), zero botões condenados, exclusividade de buckets, recon prod sem transição inesperada, R2/A07 preservados, schema 0, lifecycle/payment 0, regressões + suíte completa 50/352 limpa, estático 0, browser desktop+mobile, artefato congelado com identidade, EtherHiding 0 malicioso.

**UX-KDS-02 / UX-KDS-02b = READY FOR DEPLOY REVIEW** (artefato `casa-roxa-gestao:release-20260908-kds02-ee312f1`, Image `f77b6e44519f…`). Deploy só com GO explícito. **PARAR. Não deployar.**
