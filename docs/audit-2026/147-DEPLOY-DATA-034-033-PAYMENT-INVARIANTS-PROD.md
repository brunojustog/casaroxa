# 147 — DEPLOY DATA-034 + DATA-033/033a · Invariantes de pagamento em produção (`ee312f1` → `51b2de3`)

**Data:** 2026-09-09 · **Swap:** 11:06:41Z (08:06:41 BRT) · **Modo:** deploy exato do artefato congelado (doc 146 §19) + validação produtiva **somente leitura**; 0 build, 0 migration, 0 mutação de dados, 0 hotfix, 0 remediação de históricos · **Prod antes:** `casa-roxa-gestao:release-20260908-kds02-ee312f1` · **Prod depois:** `casa-roxa-gestao:release-20260908-data033-51b2de3` · **Veredito:** §21.

Nenhum nome/telefone de cliente neste documento; registros só por número interno.

## 1. Identidade do artefato (hard gate)

| Campo | Doc 146 | Local (09/09 10:56Z, `docker inspect`/`sha256sum`) | Servidor (após `docker load`) |
|---|---|---|---|
| image tag | `casa-roxa-gestao:release-20260908-data033-51b2de3` | idem | `Loaded image: …data033-51b2de3` |
| Image ID | `sha256:da8f2ac7a3a9fa750cc1d3b6c6083271589de057c261c85376a7c77d26dc9c3d` | igual | **igual** (`IMAGE_ID_MATCH=YES`) |
| OCI revision / created | `51b2de3` / `2026-09-08T20:53:58Z` | igual | igual |
| `/app/COMMIT` | `commit=51b2de3 lock_sha256=08bde82c…d275 build_date=2026-09-08T20:53:58Z` | igual | igual (container efêmero `--network none` e container final) |
| Node | v20.20.2 | v20.20.2 | v20.20.2 |
| lock SHA256 | `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275` (= prod) | igual | igual |
| tar SHA256 | `fc01580ff72e480685073e823654497d34eca03c2d1edb55643705155f6990e0` | igual (`.sha256` igual) | **igual** (`TAR_MATCH=YES`) |
| tar bytes | 414 520 832 | 414 520 832 | 414 520 832 |
| EtherHiding malicious | 0 | 0 | 0 (re-scan §17) |

Nenhum rebuild: a imagem construída em 08/09 20:53Z (build interrompido por desligamento do PC apenas na fase de `docker save`, retomado em 09/09 sem rebuild, doc 146) foi salva uma vez e transferida por `scp` para `/opt/casaroxa/releases/casa-roxa-gestao_release-data033-51b2de3.tar`. Nenhuma alteração de código após o build (`rc/data-034-033` `91904ab` só adiciona testes/docs sobre `51b2de3`; `91904ab` não é runtime).

## 2. Preflight (11:04:30Z, read-only)

`casaroxa-app-1` = `…kds02-ee312f1` (Image `f77b6e44…`), `/app/COMMIT commit=ee312f1`, Node v20.20.2, restarts 0 (running desde 08/09 19:34:30Z); `prisma migrate status`: 57 found, "Database schema is up to date!"; 57 aplicadas / pending 0; health in-container `/` 200 · `/cardapio` 200 · `/login` 200 · `/hoje` `/pedidos` `/agenda` `/cozinha` `/vendas` `/api/admin/kds` 307→login; público `/` 200, `gestao/login` 200; watchdog cron 1; FAXINEIRO boot 1; EtherHiding público 0; outbox SENT 12 · SKIPPED 6, stuck 0, NEEDS_REVIEW 0, FAILED 0; log 24 h = 96 linhas, únicos "erros" = 19× `The Server Reference ID did not match the expected format` (sondas externas com IDs fabricados contra Server Actions, rejeitadas pelo Next; pré-existentes, não são erros da aplicação); disco 90 G.

## 3. Recon de sobrepagamento pré-deploy (mesmo snapshot; `basePayable = totalRevenue − couponDiscount`)

| Métrica | Valor |
|---|---|
| Sales | **167** (máx. `#197`; pagamentos 160; itens 334; última escrita 06/09 17:12) |
| overpaid / exact / underpaid | **4** / 129 / 34 |
| O05+ | **nenhum** (universo DATA-033-R = O01–O04, idêntico aos docs 143/146) |
| vendas com cupom (atual / histórico `couponId`/`couponCode`) | 0 / 0 → DATA-034 sem caso produtivo; a semântica está no artefato (§10) |
| ABERTA | 1 (`#77`, 0 itens, 0 pagamentos) |
| OnlinePayment | PENDING 0 · RECEIVED 2 (PAY-13 sem cobrança pendente em aberto) |
| CANCELADA com pagamento | 2 (PAY-12, inalterado) |

## 4. Overpaid não terminal — classificação (sem PII)

| Caso | status/progress | vinculada / OR | terminal op. | Caminho legítimo de fulfillment | Passa por pagamento/settlement? |
|---|---|---|---|---|---|
| O01 `#6` | CONCLUIDA / ENTREGUE | não | sim | — | — |
| O02 `#16` | CONCLUIDA / ENTREGUE | não | sim | — | — |
| O03 `#127` | CONCLUIDA / NOVO | **sim / PRONTA** (R2, DATA-032-R) | não | `OrderRequest → ENTREGUE` (lifecycle da encomenda; `concludeSaleCore` no-op em CONCLUIDA) | **não** (provado no RC, teste §19 perfil O03) |
| O04 `#186` | CONCLUIDA / CONFIRMADO | não | não | `Sale.progress → ENTREGUE` pelo KDS (só alinha progress em CONCLUIDA; o predicado de quitação só roda em ABERTA) | **não** (provado no RC, teste §19 perfil O04) |

Nenhum caso novo; nenhuma operação necessária é bloqueada pelo novo runtime. Sem STOP. Registros **não** avançados (nenhuma mutação de smoke).

## 5. Recovery point (11:04:41Z)

`pg_dump` → `/opt/casaroxa/recovery/predeploy-data033-20260909-110441Z.sql.gz` (312 288 bytes, SHA256 `f0d42214df3ee3fdf39f1f241eba2b6cde9fefe3cfdf2c83a0ce415a5c9e57cd`, 71 tabelas); `docker-compose.yml` → `/opt/casaroxa/recovery/docker-compose.predeploy-data033-20260909-110441Z.yml` (`image: …kds02-ee312f1`, sha256 `19bd766e59e1c8c0…`); imagem em execução `release-20260908-kds02-ee312f1` presente no host (1) e tar em `releases/` (1) = alvo de rollback; disco 90 G.

## 6. Zero migrations

`prisma migrate status` com a **nova** imagem contra o DB de prod (container efêmero em `casaroxa_internal`): "57 migrations found · Database schema is up to date!". Boot pós-swap: "No pending migrations to apply"; `_prisma_migrations` 57 → 57, `applied_after_swap=0`, pending 0.

## 7. Transfer, load, contrato e swap

- **Transfer/Load:** `bytes=414520832`, `sha256=fc01580f…` → `TAR_MATCH=YES`; `docker load` → Image ID `da8f2ac7…` → `IMAGE_ID_MATCH=YES`; labels `revision=51b2de3`, `created=2026-09-08T20:53:58Z`, `lock=08bde82c…`.
- **Contrato do bundle (container efêmero, `--network none`):** `/app/COMMIT commit=51b2de3`; 57 migrations; chunk `.next/server/chunks/9303.js` contém `FOR UPDATE` (1, `lockSaleForUpdate`: `SELECT … FOR UPDATE` seguido de "Venda não encontrada"), cap ("é maior que o saldo restante", precedido de `e.gt(i.remaining)`), "já está quitada … Nenhum pagamento adicional", "só se aplica a pagamento em dinheiro" (S2), "reduziria o valor da venda" (guarda retroativa), "reduziria o valor devido" (F1.2 por target), "faltam R$", "cupom … maior que o valor da venda" (helper fail-closed); **`totalDiscount` aparece 1× no chunk (recompute derivado) e 0× a menos de 300 chars do cap** → não é autoridade do payable; cobrança online: `Number(computeBasePayable({totalRevenue, couponDiscount}).toFixed(2))` antes de "Valor do pedido inválido"; UI: `cash-received` 2, "Venda quitada" 2; preservados: regra H2A do KDS 1, kind UX-KDS-02 3, orquestrador 1, divergência 3, guard F1.2 2, PAY-10 2, SEC-01 4.
- **Swap (compose `sed` + `docker compose up -d --no-build app`):** `NEW_IMAGE_ID_MATCH=YES`; `SWAP_UTC=2026-09-09T11:06:41Z` (`08:06:41-0300`); container recriado; "No pending migrations to apply", `[FAXINEIRO] scrubber+rastreador ativo`, `✓ Ready in 274ms`; `ready_after=5s`; restarts 0.

## 8. Health pós-swap (11:06:5xZ)

In-container: `/` 200 (567 ms, primeiro hit) · `/cardapio` 200 · `/login` 200 · `/hoje` `/pedidos` `/agenda` `/cozinha` `/vendas` `/api/admin/kds` 307→login · `/emporio` 200 · `/robots.txt` 200. Público: `/` 200 (0,15 s) · `/cardapio` 200 · `gestao/login` 200 · `gestao/vendas` 307. Autenticado (sessão real, Chrome): `/vendas` lista 167 vendas, `/vendas/[id]` ×5 renderizam; 0 erros de console. Nenhum 5xx.

## 9. `/vendas` em produção (UI nova, somente leitura, 11:09Z)

Venda ABERTA `#77` (0 itens): editor de pagamentos presente; hint do campo Valor = "Venda quitada" (devido 0 = pago 0); método **Dinheiro → campo "Valor recebido (R$) — Dinheiro entregue pelo cliente (opcional)" presente**; **Cartão débito → ausente**; **PIX → ausente**. Nenhum pagamento submetido.

## 10. Históricos O01–O04 continuam legíveis

`/vendas/[id]` de `#6` (Concluída, Bruto R$ 47,95, Pago R$ 48,00, 1 pagamento), `#16` (54,90 / 55,00), `#127` (106,90 / 109,90), `#186` (62,90 / 63,00): render OK, editor em modo leitura (CONCLUIDA), sem banner de erro; lista `/vendas` inclui todos. O invariante não quebra consulta de histórico sobrepago.

## 11. O03 / O04 não ficam presos

Por contrato do bundle e provas do RC (doc 146 §14 / teste RC §19): O03 resolve por `setOrderRequestStatus(ENTREGUE)` (claim na `OrderRequest` → `concludeSaleCore` no-op em CONCLUIDA; sem `addSalePayment`, sem predicado de quitação); O04 resolve por `setSaleProgress(ENTREGUE)` no KDS (em CONCLUIDA só alinha `progress`; o predicado só roda em ABERTA). Nenhum dos dois exige pagamento ou conclusão manual. Não foram avançados.

## 12. Prova de zero mutação

Baseline pré-swap: Sale 167 · SalePayment 160 · SaleItem 334 · OrderRequest 31 · StockMovement 1445 · LoyaltyTransaction 51 · Outbox 18. Pós-swap (11:06:56Z, 11:07:17Z e observação #2): totais idênticos; `mutations_since_swap: sales_new=0 sales_upd=0 payments_new=0 items_new=0 ors_upd=0 stock_new=0 loyalty_new=0`. **Mutações causadas pelo deploy: Sale 0 · SalePayment 0 · SaleItem 0 · OrderRequest 0 · StockMovement 0 · LoyaltyTransaction 0.**

## 13. DATA-031 / DATA-032-R / UX-KDS

`aberta_x_entregue=0` · `classeA_R2=9` (fingerprint `4335aa87…` igual antes/depois) · A07 `ER-40 ENTREGUE / #128 CONCLUIDA` · fingerprint `progress_all` `19206281…` igual · KDS 24 h = 0 · `/hoje` projeção standalone (regra UX-KDS-02): review 20 · none 37 (igual ao doc 142). O release financeiro não alterou a operação.

## 14. Fronteiras PAY-13 / PAY-12 / DATA-030

PAY-13: 0 cobranças PENDING em aberto; fluxo `OnlinePayment PENDING + edição de item` não exercitado em prod (não reproduzir mutativamente) → **OPEN / zero delta**. PAY-12: 2 canceladas com pagamento, `cancelSale` sem diff → **OPEN / zero delta**. DATA-030: recibo online × CashSession sem diff → **OPEN / zero delta**. DATA-033-R: O01–O04 intactos (§19) → **OPEN**; "DATA-033 FIXED" = prevenção de novos casos, não recálculo do histórico.

## 15. Outbox

Pós-swap e observações: SENT 12 · SKIPPED 6 · PENDING 0 · FAILED 0 · NEEDS_REVIEW 0 · stuck 0 · `created_since_swap=0`. O deploy não criou evento.

## 16. Observação de deadlock / lock

Grep no log da app desde o swap por `deadlock|lock timeout|could not serialize|transaction aborted|40P01|40001|P2034`: **0** (imediato e observação #2). Postgres `pg_stat_database.deadlocks` para `casa_roxa` = **0**, `conflicts` = 0; `pg_locks` não concedidos no momento = 0. Sem padrão a adjudicar.

## 17. EtherHiding

Artefato no servidor (container efêmero): `bsc-dataseed` 0 · `binance.org` 0 · `eth_call` 4 (todos FAXINEIRO) · `ethers.`/`web3.` 0 · `ClearFake|EtherHiding` 3 (FAXINEIRO) · `atob(unescape` 0 · `currentScript.remove` 0 · `checkUA` 0 · `webdriver+eval` 0 · `fromCharCode` 3 (2 fora do FAXINEIRO: `importar/page.js` SheetJS, `api/export/pdf/route.js` jsPDF) · `isBot` 119 (Next) · `0x…40` 0 · libs cripto 0 → **malicious = 0**. Público pós-swap: `/` 0, `/cardapio` 0; FAXINEIRO ativo no boot; watchdog cron 1.

## 18. Observações

**#1 (11:07:17Z, +36 s):** image `…data033-51b2de3`, restarts 0; log 46 linhas; 5xx 0; Prisma 0; deadlock/lock 0; Server Actions 0; pagamento/venda 0; OperationalOrder/KDS 0; erros genéricos 0; DB deadlocks 0, locks esperando 0; outbox inalterado; watchdog 1; FAXINEIRO 1; EtherHiding público 0; health público 200/200; overpaid 4; mutações 0; mem 3092 MB livre, disco 88 G.

**#2 (2026-09-09T11:12:52Z):** image `…data033-51b2de3`, restarts 0; log 46 linhas; 5xx 0; Prisma 0; deadlock/lock 0; Server Actions 0; pagamento/venda 0; OperationalOrder/KDS 0; erros genéricos 0; DB deadlocks 0, locks esperando 0; outbox SENT=12 SKIPPED=6, criados 0, FAILED 0, stuck 0, NEEDS_REVIEW 0; watchdog 1; FAXINEIRO 1; EtherHiding público 0/0; health 200/0.085279s · gestao/vendas 307; recon sales=167 overpaid=4 exact=129 under=34; DATA-031 0, R2 9; mutações desde o swap: sales_new=0 sales_upd=0 payments_new=0 items_new=0 ors_upd=0 stock_new=0 loyalty_new=0; totals sales=167 payments=160 items=334 ors=31 stock=1445 loyalty=51 outbox=18; mem 3081MB livre, disco 88G.

Nenhum tráfego foi criado para validar.

## 19. Recon e fingerprints pós-deploy

Sales 167 · overpaid **4** · exact 129 · underpaid 34 (sem tráfego novo: `sales_new=0`). Fingerprints O01–O04 (Sale / SalePayment / SaleItem md5) **idênticos** ao pré-deploy: `#6` `accd85aa…/d7215624…/c37dc624…` · `#16` `f601a40b…/ad58511c…/37756df4…` · `#127` `cd73544b…/0e329e6a…/0d869add…` · `#186` `47939512…/e265ce89…/1a1feb54…`. O deploy não corrigiu (nem tocou) O01–O04.

## 20. Rollback (não acionado)

Nenhuma condição (pagamentos legítimos negados universalmente, regressão de dinheiro/UI, histórico ilegível, O03/O04 presos, 5xx, Prisma/deadlock, lock timeout, mismatch, regressão pública) ocorreu. Procedimento, se necessário: `sed` do compose para `casa-roxa-gestao:release-20260908-kds02-ee312f1` + `docker compose up -d --no-build app`; DB permanece schema 57; dump `predeploy-data033-20260909-110441Z` disponível.

## 21. Veredito

| Item | Estado |
|---|---|
| DATA-034 | **FIXED / PROD VALIDATED** (valor devido canônico no bundle; cobrança e F1.2 pelo mesmo helper; 0 caso com cupom em prod) |
| DATA-033 | **FIXED / PROD VALIDATED** (cap cumulativo + S2 + guarda retroativa no runtime; UI `/vendas` nova; históricos legíveis; prevenção de novos casos) |
| DATA-033a | **FIXED / PROD VALIDATED** (lock `FOR UPDATE` no bundle; 0 deadlock/lock timeout nas observações) |
| Produção | runtime `51b2de3` · Image `da8f2ac7…` · schema 57 · restarts 0 |
| DATA-033-R / PAY-13 / PAY-12 / DATA-030 | OPEN / OPEN / OPEN / OPEN (delta 0) |
| UX-KDS-01/02/02b, DATA-031, DATA-032-R | inalterados |

**PARAR.** Não iniciar PAY-13. Não iniciar DATA-033-R.
