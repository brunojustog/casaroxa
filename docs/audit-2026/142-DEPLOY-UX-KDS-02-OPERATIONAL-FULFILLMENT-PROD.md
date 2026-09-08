# 142 — DEPLOY UX-KDS-02 + UX-KDS-02b · Operational fulfillment em produção (`9a71988` → `ee312f1`)

**Data:** 2026-09-08 · **Swap:** 19:34:30Z (16:34:30 BRT) · **Modo:** deploy exato do artefato congelado (doc 141 §18) + validação produtiva **somente leitura**; 0 build, 0 migration, 0 mutação de dados, 0 hotfix · **Prod antes:** `casa-roxa-gestao:release-20260908-kds01-9a71988` · **Prod depois:** `casa-roxa-gestao:release-20260908-kds02-ee312f1` · **Veredito:** §18.

Nenhum nome/telefone de cliente neste documento; registros só por número interno (`#` venda, `ER-` encomenda).

## 1. Identidade do artefato (hard gate)

| Campo | Doc 141 | Local (tar congelado) | Servidor (após `docker load`) |
|---|---|---|---|
| image tag | `casa-roxa-gestao:release-20260908-kds02-ee312f1` | `RepoTags` no manifest do tar = idem | `Loaded image: …kds02-ee312f1` |
| Image ID | `sha256:f77b6e44519fdce7bd13973c2a59dc29e7587c81a51c6afa4cd0781d3e1dd5b0` | (Docker Desktop local parado nesta sessão; config blob do tar `0769ba3a…`, labels idênticas) | **igual** (`IMAGE_ID_MATCH=YES`, Docker 29.5.2) |
| OCI revision / created | `ee312f1` / `2026-09-08T19:00:34Z` | igual (labels lidas do config no tar) | igual |
| `/app/COMMIT` | `commit=ee312f1 lock_sha256=08bde82c…d275 build_date=2026-09-08T19:00:34Z` | — | igual (container efêmero `--network none` e container final) |
| Node | v20.20.2 | — | v20.20.2 |
| lock SHA256 | `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275` (= prod) | label igual | igual |
| tar SHA256 | `37cf0b3c7f548cfb9cfc55f3b75a9ffa49730794e764e0fdd4a7bab2a9f5387e` | igual (`.sha256` igual) | **igual** (`TAR_MATCH=YES`) |
| tar bytes | 414 474 752 | 414 474 752 | 414 474 752 |
| EtherHiding malicious | 0 | 0 (log de build) | 0 (re-scan §15) |

Nenhum rebuild: 1 imagem com a tag `kds02` no host local (build único 19:00–19:12Z, doc 141), o mesmo tar transferido (`scp`) para `/opt/casaroxa/releases/casa-roxa-gestao_release-kds02-ee312f1.tar`. Nenhuma alteração de código após o build (branch `rc/ux-kds-02` `d543a16` só adiciona testes/docs sobre `ee312f1`; `d543a16` **não** é runtime).

## 2. Preflight (19:33:05Z, read-only)

`casaroxa-app-1` = `…kds01-9a71988` (Image `8562832f…`), `/app/COMMIT commit=9a71988`, Node v20.20.2, restarts 0 (running desde 17:49:11Z); `prisma migrate status`: 57 found, "Database schema is up to date!"; `_prisma_migrations` 57 aplicadas / pending 0; health in-container `/` 200 · `/cardapio` 200 · `/login` 200 · `/hoje` `/pedidos` `/agenda` `/cozinha` `/api/admin/kds` 307→login (sem sessão); público `/` 200, `gestao/login` 200; watchdog cron 1; FAXINEIRO boot 1; marcadores EtherHiding públicos 0; outbox SENT 12 · SKIPPED 6, stuck 0, NEEDS_REVIEW 0, FAILED 0; log 60 min = 6 linhas, únicos "erros" = 3× `The Server Reference ID did not match the expected format. Received "x"/"y"` (sondas externas com payload fabricado contra Server Actions, rejeitadas pelo Next; não são erros da aplicação; pré-existentes); disco 94 G livres.

**Domain floor:** DATA-031 `ABERTA×ENTREGUE` = 0 · DATA-032-R `classeA_R2` = 9 (fingerprint `4335aa87…`) · A07 = `ER-40 ENTREGUE / #128 CONCLUIDA/NOVO` · fingerprint `progress_all` = `19206281…`.

**Baseline de mutação:** Sale 167 · OrderRequest 31 · StockMovement 1445 · LoyaltyTransaction 51 · SalePayment 160 · Outbox 18; `max(updatedAt/createdAt)`: Sale 2026-09-06 17:12:04 · OR 2026-09-06 14:41:55 · stock 2026-09-06 16:56:42 · loyalty 2026-09-06 16:56:42 · payment 2026-09-06 16:56:37 (nenhuma escrita desde sábado).

## 3. `/hoje` — projeção prod × candidato sobre o MESMO snapshot (pré-swap, janela real: dia SP 08/09 + 14 dias)

Vendas puras na janela = 59:

| Classe · status/progress (todas em dia anterior) | n | prod (`9a71988`) | candidato (`ee312f1`) |
|---|---|---|---|
| PDV · CONCLUIDA/NOVO | 36 | none | none |
| PDV · CONCLUIDA/ENTREGUE | 1 | none | none |
| MANUAL_LOJA · CONCLUIDA/ENTREGUE | 1 | none | none |
| SITE_ONLINE_PAID · CONCLUIDA/NOVO (`#104`, 25/08, OnlinePayment RECEIVED, `closedById` nulo, SalePayment 0) | 1 | none | **active (atrasado)** |
| MANUAL_WHATSAPP · CONCLUIDA/CONFIRMADO | 13 | none | **review** |
| MANUAL_WHATSAPP · CONCLUIDA/NOVO | 5 | none | **review** |
| MANUAL_LOJA · CONCLUIDA/NOVO (`#159`) | 1 | none | **review** |
| MANUAL_SITE · CONCLUIDA/NOVO (`#137`, sem OnlinePayment) | 1 | none | **review** |

Encomendas na janela (bucket idêntico nas duas regras): `OR PRONTA + Sale CONCLUIDA` 3 → review (R2) · `OR EM_PRODUCAO + Sale CANCELADA` 1 → review (cancel mismatch) · `OR ENTREGUE + Sale CONCLUIDA` 3 → none (terminal, dia anterior).

| Totais `/hoje` | prod | candidato |
|---|---|---|
| ativos | 0 | **1** (atrasado) |
| revisão | 4 | **24** |
| concluídos-hoje | 0 | 0 |

Transições: `none→active` 1 · `none→review` 20 · `completed→active` 0 · `completed→review` 0 · `active→review` 0. Os 20 (`#137 #159 #165 #166 #167 #169 #174 #176 #178 #180 #182 #183 #184 #186 #187 #188 #189 #190 #191 #193`, 30/08–06/09) têm `closedById` presente, 19/20 SalePayment, 0/20 `progressUpdatedAt` = perfil exato da conclusão manual sem entrega registrada. **Nenhuma transição inesperada.** Números idênticos aos do RC (doc 141 §13: sem tráfego desde sábado).

**Hard gate de mutação:** a mudança de projeção não exige nem produz escrita: `Sale`/`OrderRequest`/`StockMovement`/`LoyaltyTransaction`/`SalePayment` mutations = 0 (comprovado em §13).

## 4. Recovery point (19:33:15Z)

`pg_dump` → `/opt/casaroxa/recovery/predeploy-kds02-20260908-193315Z.sql.gz` (312 502 bytes, SHA256 `700761a2fa443125c2066d06dcea812bb2da75333b64fc4ecb2b9e0da9be089a`, 71 tabelas); `docker-compose.yml` → `/opt/casaroxa/recovery/docker-compose.predeploy-kds02-20260908-193315Z.yml` (`image: …kds01-9a71988`); imagem de rollback `release-20260908-kds01-9a71988` presente no host (1) e tar em `releases/` (1); disco 94 G.

## 5. Transfer, load, contrato e swap

- **Transfer:** `scp` do tar congelado; no servidor `bytes=414474752`, `sha256=37cf0b3c…` → `TAR_MATCH=YES`.
- **Load:** `docker load` → Image ID `sha256:f77b6e44…` → `IMAGE_ID_MATCH=YES`; labels `revision=ee312f1`, `created=2026-09-08T19:00:34Z`, `lock=08bde82c…`.
- **Contrato (container efêmero, `--network none`, sem env):** `/app/COMMIT commit=ee312f1 …`; Node v20.20.2; 57 migrations (última `20260903140000_data057_casa_churrasco_subcategory`); marcadores UX-KDS-02: `SALE_CONCLUDED_FULFILLMENT_UNRECORDED` 3 arquivos, mensagem "…foi registrada" 3, nota "Em revisão" 2, projeção `canonicalId` na rota do KDS 1; **derivação de `concludedByPayment` no bundle** = `onlinePayment?.status==="RECEIVED"||…==="CONFIRMED"` (4 ocorrências; `closedById`/`source`/`occurredAt` a menos de 90 chars = 0/0/0); regra H2A do `getKdsOrders` inalterada no bundle (`ABERTA` 0, `onlinePayment` 0 no `where`, ids fixos 0); R-b: mensagem de divergência 3, orquestrador 1, bridge 1, guard F1.2 2, PAY-10 2, SEC-01 4.
- **`prisma migrate status` com a NOVA imagem contra o DB de prod:** "57 migrations found · Database schema is up to date!" (0 pendentes).
- **Swap (compose `sed` + `docker compose up -d --no-build app`):** `NEW_IMAGE_ID_MATCH=YES`; `SWAP_UTC=2026-09-08T19:34:30Z` (`16:34:30-0300`); container recriado; boot: "No pending migrations to apply", `[FAXINEIRO] scrubber+rastreador ativo`, `✓ Ready in 329ms`; `ready_after=5s`; restarts 0; migrations 57 → 57 (`applied_after_swap=0`, pending 0).

## 6. Health pós-swap (19:34:4xZ)

In-container: `/` 200 (746 ms, primeiro hit) · `/cardapio` 200 · `/login` 200 · `/hoje` `/pedidos` `/agenda` `/cozinha` `/api/admin/kds` 307→login · `/emporio` 200 · `/robots.txt` 200. Público: `/` 200 (0,12 s) · `/cardapio` 200 · `gestao/login` 200 · `gestao/hoje` 307 · `gestao/cozinha` 307. Nenhuma superfície pública mudou (o runtime só toca OperationalOrder/KDS admin).

## 7. `/hoje` pós-swap (sessão real do Bruno no Chrome, somente leitura, 19:36Z)

Página hidratada: **Aguardando 1 · Em produção 0 · Prontos 0 · Em entrega 0 · Atrasados 1 · Concluídos 0 · Revisão 24**; seções `Revisão necessária (24)`, `Atrasados (1)`, `Hoje (0)`. Leitura do DOM (sem PII): os 24 cards de revisão = `ER-39`, `ER-41`, `ER-37` (Pronto = R2), `ER-42` (cancel mismatch) + os 20 números de §3 (badges Recebido/Confirmado + Pago/A pagar) — **0 botões de ação**; único botão de ação na página = **"Confirmar"** no card `#104` (Atrasados: Recebido · Pago). Console: 0 erros. SQL-equivalente pós-swap: `active SITE_ONLINE_PAID=1`, `review MANUAL_WHATSAPP=18 / MANUAL_LOJA=1 / MANUAL_SITE=1`.

| Classe (GO §13) | Resultado em prod |
|---|---|
| SITE pago + progress pendente → active | ✔ `#104` (atrasado, Recebido, Confirmar) |
| manual CONCLUIDA + fulfillment não registrado → review | ✔ 20 registros, sem ação |
| PDV CONCLUIDA → completed | sem amostra natural hoje (37 PDV de dias anteriores ficam fora das filas = terminal; equivalência RC §5) |
| R2 históricos → review | ✔ ER-39/41/37 |
| A07 → terminal canônico | ✔ `ER-40 ENTREGUE / #128 CONCLUIDA/NOVO`, fora das filas |

## 8. KDS pós-swap

`GET /api/admin/kds` com a sessão real (read-only): `ok=true`, `orders=[]` (0 linhas — janela 24 h vazia, `kds24h=0` também no SQL). `/cozinha` hidratado: "0 pedido(s) ativos", cinco colunas "sem pedidos", 0 botões. **UX-KDS-01 continua FIXED**: regra H2A idêntica no bundle (§5); PDV imediato ausente, standalone pendente elegível, vinculada não terminal elegível, terminal ausente — provados pelo contrato do bundle + `ux-kds-01-projection` 8/8 no RC (sem amostra natural nas últimas 24 h).

## 9. Vinculadas (UX-KDS-02b)

Sem vinculada não terminal natural em prod (OR abertas na janela: só as 3 R2 + 1 cancel mismatch, ambas divergentes → sem ação por desenho). `no natural sample` para "display state derives from OrderRequest" em prod; prova = contrato do bundle (`canonicalId`/`action` na rota do KDS, §5) + RC (doc 141 §10–§11, §17: fluxo mutativo em staging). Nenhuma ação mutativa foi executada em prod.

## 10. Ambiguidade manual

Os 20 registros que entraram em revisão são exatamente `standalone ∧ openedInPdv=false ∧ CONCLUIDA ∧ progress ∉ {ENTREGUE} ∧ sem OnlinePayment RECEIVED/CONFIRMED` (§3). Nenhuma correção em massa; resolução prevista = registrar "Entregue" na Cozinha (alinha `progress`, efeito econômico 0) ou decisão F2 (`fulfilledAt`, doc 140 §13). O aumento material de "Revisão necessária" (4 → 24) é projeção, não incidente e não mutação.

## 11. R-b / autoridade

Sem ação fabricada contra dado real (GO §10). Equivalência: bundle contém o guard (`assertNotDivergent` com `openedInPdv`/`concludedByPayment`, mensagem de divergência 3 arquivos) e o RC provou DENY 50/50 (doc 141 §8) e `opord-divergence-deny` 6/6. Na UI de prod, os 24 divergentes não expõem botão (§7) — nenhum botão condenado.

## 12. DATA-031 / DATA-032-R pós-swap

`aberta_x_entregue=0` · `classeA_R2=9` · fingerprint classe A `4335aa87…` (igual) · fingerprint `progress_all` `19206281…` (igual) · fingerprint vinculadas `2b29de78…` · A07 `ER-40 ENTREGUE / #128 CONCLUIDA/NOVO` — inalterados pelo deploy.

## 13. Prova de zero mutação

Após o swap (19:34:44Z e 19:35:01Z): totals Sale 167 · OR 31 · stock 1445 · loyalty 51 · payments 160 · outbox 18 (= baseline); `mutations_since_swap: sales_upd=0 ors_upd=0 stock_new=0 loyalty_new=0 payments_new=0`. **Mutações causadas pelo deploy = 0 / 0 / 0 / 0 / 0.**

## 14. Outbox

Pós-swap: SENT 12 · SKIPPED 6 · PENDING 0 · FAILED 0 · NEEDS_REVIEW 0 · stuck 0 · `created_since_swap=0`. O deploy não criou mensagem.

## 15. EtherHiding

Artefato no servidor (container efêmero): `bsc-dataseed` 0 · `binance.org` 0 · `eth_call` 4 (todos no FAXINEIRO) · `ethers.`/`web3.` 0 · `ClearFake|EtherHiding` 3 (FAXINEIRO) · `atob(unescape` 0 · `currentScript.remove` 0 · `checkUA` 0 · `webdriver+eval` 0 · `fromCharCode` 3 (2 fora do FAXINEIRO: `importar/page.js` = SheetJS, `api/export/pdf/route.js` = jsPDF) · `isBot` 119 (Next) · `0x…40` 0 · libs cripto 0 → **malicious = 0**. Público após o swap: `/` 0, `/cardapio` 0; FAXINEIRO ativo no boot; watchdog cron 1.

## 16. Observações

**#1 (19:34:59Z, +29 s):** image `…kds02-ee312f1`, restarts 0; log 46 linhas; HTTP 5xx 0; "prisma" 2 (= linhas de boot `Prisma schema loaded` / `migrations found` — não erros); auth 0; Server Actions 0; OperationalOrder 0; erros genéricos 0; outbox inalterado, criados 0; watchdog 1; FAXINEIRO 1; EtherHiding público 0; health público 200/200; DATA-031 0, R2 9, A07 canônico; mutações 0; mem 2970 MB livre, disco 92 G.

**#2 (2026-09-08T19:40:41Z):** image `…kds02-ee312f1`, restarts 0; log 46 linhas; HTTP 5xx 0; prisma 2 (linhas de boot, não erros); auth 0; Server Actions 0; OperationalOrder 0; erros genéricos 0; outbox SENT=12 SKIPPED=6, criados desde o swap 0, FAILED desde o swap 0, stuck 0, NEEDS_REVIEW 0; watchdog cron 1; FAXINEIRO 1; EtherHiding público 0/0; health 200/0.113498s · cardapio 200/0.179894s · gestao/login 200 · gestao/hoje 307; DATA-031 0, R2 9, fingerprint classe A `4335aa87…`, A07 `ER-40 ENTREGUE / #128 CONCLUIDA`; mutações desde o swap: sales_upd=0 ors_upd=0 stock_new=0 loyalty_new=0; totals sales=167 ors=31 stock=1445 loyalty=51 outbox=18; mem 3039MB livre, disco 92G.

Nenhum tráfego foi criado para validar.

## 17. Rollback (não acionado)

Condições (GO §26) não ocorreram. Procedimento, se necessário: `sed` do compose para `casa-roxa-gestao:release-20260908-kds01-9a71988` (imagem presente) + `docker compose up -d --no-build app`; DB permanece schema 57 (nenhuma migration). Dump `predeploy-kds02-20260908-193315Z` disponível.

## 18. Veredito

| Item | Estado |
|---|---|
| UX-KDS-02 | **FIXED / PROD VALIDATED** (`/hoje` prod: SITE pago pendente ativo; manuais ambíguas em revisão sem ação; PDV/A07 terminais; R2 revisão) |
| UX-KDS-02b | **FIXED / PROD VALIDATED** (bundle com projeção por `OrderRequest` e ação via orquestrador; sem amostra natural de vinculada ativa em prod; RC mutativo em staging) |
| UX-KDS-01 | FIXED / PROD VALIDATED (regra H2A intacta) |
| Produção | runtime `ee312f1` · Image `f77b6e44…` · schema 57 · restarts 0 |
| DATA-033 / PAY-12 / reopenSale | OPEN / OPEN / NOT APPROVED (exposição delta 0) |
| `fulfilledAt` (F2) | não implementado (só doc 140 §13) |

**PARAR.** Não iniciar DATA-033. Não iniciar F2.
