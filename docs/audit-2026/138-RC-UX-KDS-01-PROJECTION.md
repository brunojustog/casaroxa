# 138 — RC UX-KDS-01 · Projection-only hotfix do KDS (`2aaed9a` → `9a71988`)

**Data:** 2026-09-08 · **Modo:** RC build + gates (staging `:5544`, fixtures sintéticas; prod somente leitura) · **0 lifecycle, 0 schema, 0 migration, 0 mutação de dados, 0 deploy** · **Prod:** `2aaed9a` (schema 57) · **RC runtime:** **`9a71988`** (= `2aaed9a` + `getKdsOrders`) · **Superseded:** `137d8e7` · **Branch:** `rc/ux-kds-01` (worktree `F:\tmp\rcx-kds`): `9a71988` runtime → testes/harness/docs do RC0 rebased → `f7663b2` + `2e37132` (testes) → `a1bc4c5` (doc 137) → este · **Doc autoritativo da semântica:** 137 · **Veredito:** §16.

## 1. Base produtiva

`casaroxa-app-1` = `casa-roxa-gestao:release-20260908-uxrc0-2aaed9a`, `/app/COMMIT commit=2aaed9a`, schema 57, migrations pendentes 0 (recon read-only 16:57Z). `merge-base(2aaed9a, 9a71988) = 2aaed9a`; `parent(9a71988) = 2aaed9a` (o candidato é filho direto do runtime de prod).

## 2. Delta exato de runtime (`git diff 2aaed9a 9a71988`)

1 arquivo: `src/server/services/sales.service.ts` (+19/−5), um único hunk `@@ -192,18 +192,32 @@` = docstring + `where` de `getKdsOrders`. Prova de zero lifecycle por hash das funções (md5 do corpo em `2aaed9a` → `9a71988`): `concludeSaleCore` f6431554 → f6431554, `completeSaleManually` 0295b33e → 0295b33e, `setSaleProgress` 05d9e4bc → 05d9e4bc, `concludeSale` 808f4639 → 808f4639 — **UNCHANGED**. Diff = 0 linhas em `payment.service.ts`, `order-request.service.ts` (`setOrderRequestStatus`), `operational-order.service.ts`, `operational-order-orchestrator.service.ts`, `domain/operational-order.ts`, `domain/operational-capabilities.ts`, `server/actions/*`, `app/(app)/hoje|pedidos|agenda`, `components/kds`, `app/api/admin/kds`, `prisma/`.

## 3. Regra semântica (nomes/enums reais)

```
getKdsOrders: prisma.sale.findMany({ where: {
  openedInPdv: false,
  status: { not: "CANCELADA" },
  progress: { not: "ENTREGUE" },
  occurredAt: { gte: now − 24h },
  OR: [ { orderRequest: { is: null } },
        { orderRequest: { status: { notIn: ["ENTREGUE", "CANCELADA", "RECUSADA"] } } } ],
}, orderBy: { occurredAt: "asc" } })
```

Elegibilidade = venda não aberta no PDV; término = `Sale.progress = ENTREGUE` (standalone) ou `OrderRequest.status` terminal (vinculada); CANCELADA nunca; janela pré-existente de 24 h. Sem heurística de tempo/texto/pagamento; 0 ids fixos (grep `cmt…` = 0).

## 4. Regra status-only rejeitada

`Sale.status == ABERTA` **não** é critério: o `where` do RC não contém `"ABERTA"` (grep = 0). Uma venda CONCLUIDA continua visível enquanto o fulfillment não terminou (prod `#104`: concluída pelo webhook no mesmo segundo da criação, `progress = NOVO`; `#37`: concluída 14:26 e entregue pelo KDS 15:53 — doc 137 §1). Teste de princípio obrigatório no RC (§10).

## 5. Heurística `OnlinePayment` rejeitada

`onlinePayment` **não** participa do `where` (grep = 0; só permanece no `select` para o badge "Aguardando pagamento", como em prod). Motivo: pagamento não prova preparo/entrega e a regra H2 (`137d8e7`) escondia conclusões manuais pendentes (teste crítico falha nela).

## 6. PDV

`Sale.openedInPdv` é escrito só pelo `PdvClient` (`createSaleAction({ source: "LOJA", openedInPdv: true })`); o fluxo é itens → pagamento → `concludeSaleAction` no ato, sem etapa de cozinha. Prod: 80 vendas PDV, `progressUpdatedAt` nulo em 100 %, conclusão mediana 41 s. Regra: **nunca** entra no KDS.

## 7. Online

Pedido imediato do site (`source=SITE`, sem `orderRequest`, itens sem `requiresKitchen`): entra enquanto `progress ≠ ENTREGUE`, pago (webhook conclui) ou não. O trabalho pendente é separar/embalar/entregar; só `progress = ENTREGUE` o retira.

## 8. Vinculada

`OrderRequest.status` é a fonte operacional (B1–B3, DATA-018): visível em PENDENTE/APROVADA/EM_PRODUCAO/PRONTA (mesmo com Sale CONCLUIDA — R2 na janela), ausente em ENTREGUE/CANCELADA/RECUSADA (mesmo com Sale ABERTA — divergente histórica). Coluna exibida continua por `Sale.progress` (UX-KDS-02b, §12).

## 9. Recon de prod (read-only, 2026-09-08 16:57Z; idêntico ao de 16:26Z)

| Janela | KDS atual (2aaed9a) | KDS projetado (9a71988) | Removidos | Retidos | Ambíguos |
|---|---|---|---|---|---|
| 24 h (agora) | 0 | 0 | 0 | 0 | 0 |
| sábado 06/09 | 16 | 9 | 7 = PDV CONCLUIDA/NOVO | 0 ABERTA/vinculada ativa | 9 = WhatsApp concluídas manualmente (CONFIRMADO 5, NOVO 4) — visíveis |
| 7 d | 42 | 19 | 23 = PDV 22 + vinculada com OR ENTREGUE 1 | 0 | 19 = manuais-concluídas (WhatsApp 18, LOJA 1; `closedById` presente, `progressUpdatedAt` nulo, Δ 0–352 min) — visíveis |

Adicionados: 0. **Trabalho pendente escondido por engano = 0** (removidos = PDV imediato por construção + encomenda já entregue). R2 (9): fora da janela, 0 mutação, 0 ids fixos, 0 reparo automático; `/hoje` os mantém em "Revisão".

## 10. Testes

`tests/integration/ux-kds-01-projection.test.ts` (8 testes; commit `2e37132` adiciona o gate explícito de encomenda RECUSADA). Hard gates semânticos do GO cobertos: PDV CONCLUIDA+NOVO → NOT KDS · standalone online CONCLUIDA+NOVO → KDS · standalone não-PDV CONCLUIDA+CONFIRMADO → KDS (teste de princípio "conclusão econômica não implica operacional", também NOVO/PREPARANDO/PRONTO/SAIU_ENTREGA) · standalone progress ENTREGUE → NOT · vinculada EM_PRODUCAO → KDS · PRONTA → KDS (inclusive com Sale CONCLUIDA) · ENTREGUE → NOT (Sale CONCLUIDA ou ABERTA) · CANCELADA → NOT · RECUSADA → NOT · Sale CANCELADA → NOT · janela 24 h · zero mutação (snapshot).

| Alvo | Resultado |
|---|---|
| RED em `2aaed9a` (prod) | 2 falhas / 6 passam (PDV aparece; encomenda ENTREGUE com Sale aberta aparece) — doc 137 |
| RED em `137d8e7` (superseded) | 3 falhas (inclui o teste de princípio) — doc 137 |
| **GREEN em `9a71988`** | **8 / 8** (com RECUSADA) |
| targeted (ux-kds-01-projection, opord-divergence-deny [R-b], opord-orchestrator-authz, operational-order, b31-delivery-bridge [DATA-018], f1-1-ux-projection, uxmsg-r1-orchestration [R1], hoje, pedidos-agenda, f1-0, data-001, data-018, data-019-invariants, data-019-cancel-loyalty, rc-submission) | 15 arquivos / 119 testes / 0 falhas |
| unit | 12 / 107 / 0 |
| components | 8 / 46 / 0 |
| security (inclui PAY-10, AI, RBAC) | 22 / 189 / 0 |
| **integração completa (banco limpo, fileParallelism false)** | rodada 1: 1 falha (`rc-submission-idempotency › mixed cart future` — contagem global; isolada 9/9) · rodada 2: 2 falhas (`data-019-cancel-loyalty` #16 e `opsext-02-outbox` #11 — worker de outbox; isoladas 30/30) · **rodada 3 (final): 49 arquivos / 337 testes / 0 falhas / waiver 0** |
| DATA-031 (`f1-1-terminal-completion`) · DATA-032 (`f1-2-data-032-completion-boundary`) · DATA-018 · PAY-10 (`pay-10-late-payment`) · R-b · R1 · DATA-019 · OperationalOrder · /hoje · /pedidos · /agenda | todos na suíte completa final — 0 falhas |
| tsc / lint / audit | 0 erros / "No ESLint warnings or errors" / found 0 vulnerabilities |

Nota de harness (não é do RC): as falhas intermitentes das rodadas 1–2 são testes com asserções globais (contagens) ou de contenção do worker de outbox, sensíveis à ordem em que o vitest agenda os arquivos (cache de duração); nenhuma tem relação com `getKdsOrders` e nenhum consumidor externo de outbox estava ativo (dev server parado, `Sale/OrderRequest/StockMovement/Outbox = 0` no banco entre rodadas). Nenhum waiver foi usado: o RC só congelou com a rodada final integralmente verde.

## 11. Browser

Staging, runtime `9a71988` em dev server `:3100`, fixtures `kdsb-*` (removidas ao fim), Chrome real (hidratado, ponteiro real, screenshots):

| Escopo do GO §15 | Fixture | Resultado |
|---|---|---|
| PDV immediate absent | #7871 CONCLUIDA/NOVO `openedInPdv=true` | **ausente** (API e board) |
| online paid pending visible | #7872 SITE CONCLUIDA/NOVO com OnlinePayment RECEIVED | **visível** (Recebido; sem badge "Aguardando pagamento") |
| manual non-PDV ambiguous visible | #7873 WHATSAPP CONCLUIDA/CONFIRMADO `closedById` set | **visível** (Confirmado) |
| linked nonterminal visible | #7874 Sale ABERTA + encomenda EM_PRODUCAO | **visível** (Recebido, badge aguardando pagamento) |
| terminal absent | #7875 CONCLUIDA/ENTREGUE · #7876 Sale CONCLUIDA + encomenda ENTREGUE | **ausentes** |
| desktop | `/cozinha` 1568 px: 3 pedidos ativos, Recebido 2 / Confirmado 1, 0 Cancelar/Reabrir, ações = etapas | screenshot |
| mobile | 375×812 (iframe same-origin no Chrome real): mesmos 3 cards, colunas empilhadas, `scrollWidth 358`, sem overflow | screenshot |
| `/hoje` reproduz UX-KDS-02 | Aguardando 0 · Em produção 1 (encomenda #7874) · Prontos 0 · **Concluídos 5** (#7871, **#7872**, **#7873**, #7875, #7876) · Revisão 0 · "1 pedido ativo" — `/hoje` classifica como concluídas a online paga e a manual pendentes que o KDS mantém | screenshot; **não corrigido** (fora do slice) |

## 12. Fronteira UX-KDS-02 / 02b (não corrigidos neste RC)

- **UX-KDS-02 = OPEN / PROD OBSERVED / HIGH PRIORITY**: `/hoje` pode classificar uma venda standalone economicamente CONCLUIDA como operacionalmente "Concluído" mesmo com `progress` não terminal (root cause `deriveOperationalStatus`, Sale pura: `CONCLUIDA → ENTREGUE`). Risco conhecido e separado: `/hoje` pode esconder trabalho standalone concluído antes da entrega; o KDS deste RC **não** esconde — usar `/cozinha` como fila de fulfillment das standalone até F2. Reproduzido em staging (doc 137 §12) e mantido reproduzível neste RC (§11).
- **UX-KDS-02b = OPEN**: vinculadas aparecem no KDS pela coluna de `Sale.progress` (não pelo estado da encomenda) e podem expor o botão "Entregue", que falha porque o guard de vinculada (F1.2) nega `setSaleProgress(ENTREGUE)` em venda vinculada — falha segura (mensagem humana, 0 efeito). Não corrigido.

## 13. Artefato

Build Node 20 clean-room da worktree destacada `F:	mpcx-kds-build` em `9a71988` (árvore limpa, lock = prod), `DOCKER_BUILDKIT=1 docker build --no-cache` (Dockerfile de prod: `node:20` → `npm ci` → prebuild `npm audit` = found 0 vulnerabilities → `next build`), 2026-09-08 17:04Z–17:20Z; `BUILD_EXIT=0`, "Compiled successfully in 54s". Log: `F:	mpcx-kds-artifacts\build-release-20260908-kds01-9a71988.log`. Um único build, um único `docker save` bem-sucedido, Image ID idêntica antes e depois do save. Nenhuma mudança de código foi necessária.

| Campo | Valor |
|---|---|
| tag | **`casa-roxa-gestao:release-20260908-kds01-9a71988`** |
| source base | `2aaed9a` |
| runtime | `9a71988` (`9a71988f941684587d563ea8549313bffb03bb5d`) |
| Image ID | **`sha256:8562832fc2ebe9b92107370d7b34d8199bf142dbe0defed2ad0afef36cd6ab5b`** |
| OCI revision / created | `9a71988` / `2026-09-08T17:04:33Z` (`br.casaroxa.lock-sha256=08bde82c…d275`) |
| `/app/COMMIT` | `commit=9a71988 lock_sha256=08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275 build_date=2026-09-08T17:04:33Z` |
| Node | v20.20.2 |
| lock SHA256 | `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275` (= prod) |
| migrations na imagem | 57 (última `20260903140000_data057_casa_churrasco_subcategory`) = prod |
| tar | `F:	mpcx-kds-artifacts\casa-roxa-gestao-release-20260908-kds01-9a71988.tar` · `SAVE_EXIT=0` · `tar -tf` OK (27 entradas) |
| tar SHA256 | **`26e9a04b68a24f2e18f36991f46b1aed7a04020171ccd166c65c7e181bfaa150`** |
| tar bytes | **414 320 640** |
| regra no bundle | chunk do KDS contém `openedInPdv:!1,status:{not:"CANCELADA"},progress:{not:"ENTREGUE"},occurredAt:{gte:a},OR:[{orderRequest:{is:null}},{orderRequest:{status:{notIn:["ENTREGUE","CANCELADA","RECUSADA"]}}}]` — `"ABERTA"` no where = 0, `onlinePayment` no where = 0 |
| markers RC0 preservados | `hoje_route=1 pedidos_route=1 agenda_route=1 review_bucket_key=1 orchestrator_deny=1 bridge=1 monte_seu_combo_route=0 f12_linked_guard=2 f12_settle_msg=2 sec01_preserved=4 pay10_preserved=2` (guard R-b presente por conteúdo, como no doc 134; o marker por nome de função é minificado) |

## 14. EtherHiding

Scan dentro da imagem congelada: `bsc-dataseed`/`binance.org`/`ethers.`/`web3.`/`atob(unescape`/`currentScript.remove`/`checkUA`/`webdriver…eval`/`0x[40hex]` = 0 · `eth_call` 4 e `clearfake/EtherHiding` 3 = **FAXINEIRO** (0 não-FAXINEIRO) · `fromCharCode` 3 (2 não-FAXINEIRO: `importar/page.js` = **SheetJS**, `api/export/pdf/route.js` = **jsPDF**) · `isBot` 119 = **Next.js** · scripts externos em HTML 0 · libs cripto em `node_modules` 0 ⇒ **malicious = 0**.

## 15. Implicações de rollback

Deploy = swap de imagem (0 migrations, schema 57 = prod). Rollback = re-swap para `release-20260908-uxrc0-2aaed9a` (imagem e tar presentes no host); DB permanece; a mudança é uma projeção de leitura — nenhum dado escrito por ela, nenhuma reversão de dados. Efeito visível do rollback: o KDS volta a mostrar vendas de PDV concluídas por 24 h.

## 16. Veredito

**UX-KDS-01 READY FOR DEPLOY REVIEW** — artefato congelado `casa-roxa-gestao:release-20260908-kds01-9a71988` (Image `8562832f…`, tar `26e9a04b…`, 414 320 640 bytes, EtherHiding 0). Gates: base exata e delta de 1 arquivo (§1–§2), regra semântica sem heurística (§3–§5), PDV/online/vinculada (§6–§8), recon prod com 0 trabalho escondido (§9), teste de princípio + hard gates GREEN 8/8 com RED provado (§10), suíte completa final 49/337 sem waiver, unit/components/security verdes, tsc/lint/audit 0, browser desktop+mobile no escopo (§11). UX-KDS-02 = OPEN / PROD OBSERVED / HIGH PRIORITY e UX-KDS-02b = OPEN, não corrigidos (§12). `137d8e7` SUPERSEDED. **Nenhum deploy executado** — swap só com GO (runbook doc 135; 0 migrations; rollback = `release-20260908-uxrc0-2aaed9a`).
