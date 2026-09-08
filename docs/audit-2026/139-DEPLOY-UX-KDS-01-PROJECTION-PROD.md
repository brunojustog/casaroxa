# 139 — DEPLOY UX-KDS-01 · Projection-only hotfix do KDS em produção (`2aaed9a` → `9a71988`)

**Data:** 2026-09-08 · **Swap:** 17:49:10Z (14:49:10 BRT) · **Modo:** deploy exato do artefato congelado (doc 138 §13) + validação produtiva **somente leitura**; 0 build, 0 migration, 0 mutação de dados, 0 hotfix · **Prod antes:** `casa-roxa-gestao:release-20260908-uxrc0-2aaed9a` · **Prod depois:** `casa-roxa-gestao:release-20260908-kds01-9a71988` · **Veredito:** §17.

Nenhum nome/telefone de cliente neste documento; registros só por número interno.

## 1. Identidade do artefato (hard gate — valores lidos do artefato e do doc 138)

| Campo | Doc 138 | Artefato local (`docker inspect`/`sha256sum`/`stat`) | Servidor (após `docker load`) |
|---|---|---|---|
| image tag | `casa-roxa-gestao:release-20260908-kds01-9a71988` | idem | `Loaded image: …kds01-9a71988` |
| Image ID | `sha256:8562832fc2ebe9b92107370d7b34d8199bf142dbe0defed2ad0afef36cd6ab5b` | igual | **igual** (`IMAGE_ID_MATCH=YES`) |
| OCI revision / created | `9a71988` / `2026-09-08T17:04:33Z` | igual | igual |
| `/app/COMMIT` | `commit=9a71988 lock_sha256=08bde82c…d275 build_date=2026-09-08T17:04:33Z` | — | igual (container efêmero e final) |
| Node | v20.20.2 | — | v20.20.2 |
| lock SHA256 | `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275` (= prod) | label igual | igual |
| tar SHA256 | `26e9a04b68a24f2e18f36991f46b1aed7a04020171ccd166c65c7e181bfaa150` | igual (`.sha256` igual) | **igual** (`TAR_MATCH=YES`) |
| tar bytes | 414 320 640 | 414 320 640 | 414 320 640 |
| EtherHiding malicious | 0 | — | 0 (re-scan §13) |

Mesmo artefato: 1 build clean-room (`BUILD_EXIT=` ×1 no log), 1 `docker save` (`SAVE_EXIT=` ×1), 1 comando `docker build` no script, Image ID idêntica antes/depois do save, nenhuma mudança de código após o build (branch `rc/ux-kds-01` limpa em `f6b5092`, runtime `9a71988` intocado), 1 imagem com a tag `kds01` no host local; `137d8e7` não foi transferido nem carregado.

## 2. Integridade do `.env.staging` (incidente local, fora do runtime)

`git status` do checkout principal (`feat/emporio-subcategorias`) = limpo; `git status` de `rc/ux-kds-01` = limpo. `.env.staging` restaurado no checkout principal: 1406 bytes, SHA-256 `442d8ccfe96b962c…`; cópia-fonte (`F:\tmp\rcx-ux\.env.staging`): 1406 bytes, SHA-256 `442d8ccfe96b962c…` → **hashes iguais**; arquivo gitignored; não presente no tar do artefato (`tar -tf | grep env.staging` = 0). Nenhum conteúdo foi impresso.

## 3. Preflight (17:46:06Z, read-only)

`casaroxa-app-1` = `…uxrc0-2aaed9a` (Image `c82b5ecd…`), `/app/COMMIT commit=2aaed9a`, Node v20.20.2, restarts 0 (running desde 15:22:09Z); `prisma migrate status`: 57 found, "Database schema is up to date!", `_prisma_migrations` 57 aplicadas / pending 0; health in-container `/` 200 · `/cardapio` 200 · `/login` 200 · `/hoje` `/pedidos` `/agenda` `/cozinha` `/api/admin/kds` 307→login (sem sessão); público `/` 200, `gestao/login` 200; watchdog cron 1; FAXINEIRO boot 1; marcadores EtherHiding públicos 0; outbox SENT 12 · SKIPPED 6, stuck 0, NEEDS_REVIEW 0, FAILED 0; log 60 min = 0 linhas (sem erros); disco 96 G livres.

## 4. Baseline KDS pré-swap (mesmos dados; regra antiga × nova)

| Janela | KDS atual (2aaed9a) | KDS projetado (9a71988) | Removidos | Retidos | Ambíguos |
|---|---|---|---|---|---|
| 24 h | 0 | 0 | 0 | 0 | 0 |
| 7 d | 42 | 19 | 23 = PDV CONCLUIDA/NOVO 22 + vinculada com OR ENTREGUE 1 | 0 ABERTA/vinculada ativa | 19 = manuais-concluídas (WhatsApp 18: CONFIRMADO 13, NOVO 5 · LOJA 1; `closedById` presente) — visíveis |

Adicionados 0. **Trabalho pendente escondido por engano = 0.** Contagens idênticas às do doc 137/138 (sem tráfego novo desde então).

## 5. Recovery point (17:46:17Z)

Dump `/opt/casaroxa/recovery/predeploy-kds01-20260908-174617Z.sql.gz` · 312 295 bytes · SHA-256 `e0a75881c1462c31f003b8cd657c290d5d401ac859b66893c33c80f1e6eb32a1` · 71 tabelas. Compose backup `/opt/casaroxa/recovery/docker-compose.predeploy-kds01-20260908-174617Z.yml` (`image: …uxrc0-2aaed9a`). Imagem de rollback `release-20260908-uxrc0-2aaed9a` (Image `c82b5ecd…`) e tar presentes no host. Rollback floor: app → `2aaed9a`; DB permanece schema 57 (sem migration).

## 6. Transferência, contrato e swap

- `scp` → `/opt/casaroxa/releases/casa-roxa-gestao_release-kds01-9a71988.tar`; no servidor bytes = 414 320 640 e SHA = doc 138 (**TAR_MATCH=YES**); `docker load` ⇒ Image ID = doc 138 (**IMAGE_ID_MATCH=YES**).
- Contrato (container efêmero, `--network none`): `/app/COMMIT commit=9a71988 …`, Node v20.20.2, 57 migrations (última data057). **Regra no bundle** (`.next/server/chunks/3754.js`, representação real): `openedInPdv:!1,status:{not:"CANCELADA"},progress:{not:"ENTREGUE"},occurredAt:{gte:a},OR:[{orderRequest:{is:null}},{orderRequest:{status:{notIn:["ENTREGUE","CANCELADA","RECUSADA"]}}}]`. **Contrato negativo:** `ABERTA` no where = 0 · `onlinePayment` no where = 0 · ids `cmt…` no chunk = 0 · exceções históricas (`ER-40`/`#128`/`cmtfun`) = 0 · regra antiga (`status:{in:["ABERTA","CONCLUIDA"]}`) presente = 0. R-b: chunk do orquestrador com 2× "encontrada" + 2× `DIVERGENT`; F1.2 guard 2, SEC-01 4, PAY-10 2, `/monte-seu-combo` 0. `prisma migrate status` com a nova imagem contra o DB de prod: 57 found, up to date.
- **Swap:** `docker-compose.yml` `…uxrc0-2aaed9a` → `…kds01-9a71988` (`COMPOSE_EDITED=YES`), `docker compose up -d --no-build app`: **SWAP_UTC 2026-09-08T17:49:10Z · BRT 14:49:10−03:00 · `ready_after=5s` · "✓ Ready in 344ms" · restarts 0**. Boot: "57 migrations found · No pending migrations to apply." · FAXINEIRO ativo. `_prisma_migrations`: 57, **applied_after_swap = 0**, pending 0.
- Identidade pós-swap: `image=…kds01-9a71988 imageid=sha256:8562832f…ab5b restarts=0 running started=17:49:11Z`; `/app/COMMIT commit=9a71988`; Node v20.20.2; OCI `9a71988`. Commit documental `f6b5092` não é runtime.

## 7. Health

In-container: `/` 200 · `/cardapio` 200 · `/login` 200 · `/hoje` `/pedidos` `/agenda` `/cozinha` `/api/admin/kds` 307→login (sem sessão) · `/emporio` 200 · `/robots.txt` 200. Público: `casaroxa.com.br/` 200 (0,09 s) · `/cardapio` 200 · `gestao…/login` 200 · `gestao…/cozinha` 307→login. Marcadores EtherHiding públicos 0; FAXINEIRO boot 1; watchdog cron 1.

## 8. Validação do KDS em produção (somente leitura; sem vendas criadas, sem progress alterado)

Prova = identidade do artefato (§1/§6: o container roda exatamente a query validada pelo teste `ux-kds-01-projection` 8/8) + projeção SQL equivalente à regra aplicada aos dados reais:

| Classe | Amostra natural (7 d) | Elegível sob a regra nova |
|---|---|---|
| `openedInPdv = true` | 23 vendas PDV | **0** (ausentes) |
| standalone não-PDV, operacionalmente não terminal | 19 (as conclusões manuais §9) | **19** (elegíveis) |
| standalone `progress = ENTREGUE` | 2 | **0** (ausentes) |
| vinculada com OR não terminal | 0 | **no natural sample** — prova pelo teste do RC (APROVADA/EM_PRODUCAO/PRONTA visíveis) e pela regra no bundle |
| vinculada com OR ENTREGUE/CANCELADA/RECUSADA | 1 (ENTREGUE) | **0** (ausente) |

Janela real de 24 h no momento do swap: regra antiga 0 · regra nova 0 (segunda-feira, sem vendas) — KDS de prod vazio por ausência de trabalho, não por filtro (as 19 ambíguas são de 03–07/09, fora das 24 h). `GET /api/admin/kds` responde (307 sem sessão; endpoint vivo).

## 9. Conclusões manuais ambíguas

19 vendas standalone não-PDV concluídas manualmente (WhatsApp 18 / LOJA 1) com `progress` não terminal permanecem elegíveis até `progress = ENTREGUE` ou expiração da janela de 24 h — deliberadamente conservador (ausência de atributo persistido de entrega; doc 137 §8). Nenhuma foi "limpa" (fingerprint de `status/progress/progressUpdatedAt` de todas as 167 vendas idêntico antes/depois: `19206281b5566c81f99f37637901256f`).

## 10. Fronteira UX-KDS-02 / 02b

- **UX-KDS-02 = OPEN / PROD OBSERVED / HIGH PRIORITY** — `/hoje` continua promovendo `Sale.status = CONCLUIDA` standalone a "Concluído" mesmo com `progress` não terminal; o hotfix **não alterou** `/hoje` (diff 0 em `domain/operational-order.ts`, `operational-order.service.ts`, `app/(app)/hoje`; §6 do doc 138) — confirmado por identidade do artefato. Não corrigido.
- **UX-KDS-02b = OPEN** — vinculadas visíveis no KDS pela `Sale.progress` podem expor "Entregue", negado pelo guard de vinculada (falha segura). Não observado em prod hoje (0 vinculadas não terminais na janela). Não corrigido.

## 11. DATA-031 / DATA-032-R (antes = depois)

| Métrica | Pré 17:46Z | Pós 17:49Z | Obs #1 17:49:43Z | Obs #2 |
|---|---|---|---|---|
| ABERTA × ENTREGUE | 0 | 0 | 0 | 0 |
| classe A R2 | 9 | 9 | 9 | 9 |
| A07 | ER-40 ENTREGUE / #128 CONCLUIDA | igual | igual | igual |
| fingerprint classe A `4335aa87…` / vinculadas `2b29de78…` / progress-all `19206281…` | — | iguais | iguais | iguais |
| mutações desde o swap (Sale/OR/estoque/fidelidade) | — | 0/0/0/0 | 0/0/0/0 | 0/0/0/0 |

R-b: guard presente no bundle carregado (§6) — equivalência de artefato; não testado mutativamente. PAY-12 = OPEN, reopen = NOT APPROVED, DATA-033 = OPEN — superfícies intocadas (delta 0 nas actions/serviços; §2 do doc 138).

## 12. Outbox

Pré: SENT 12 · SKIPPED 6 · stuck 0 · NEEDS_REVIEW 0 · FAILED 0. Pós-swap / obs #1 / obs #2: idênticos; criadas desde o swap 0; FAILED desde o swap 0. O deploy não gerou mensagens.

## 13. EtherHiding

Re-scan na imagem carregada no servidor (§6): `bsc-dataseed`/`binance.org`/`ethers.`/`web3.`/`atob(unescape`/`currentScript.remove`/`checkUA`/`webdriver…eval`/`0x[40hex]` 0 · `eth_call` 4 e `clearfake` 3 = **FAXINEIRO** · `fromCharCode` 3 (2 não-FAXINEIRO = **SheetJS** `importar/page.js`, **jsPDF** `api/export/pdf/route.js`) · `isBot` 119 = **Next** · scripts externos 0 · libs cripto 0 ⇒ **malicious = 0**. HTML público sem marcadores após o swap.

## 14. Observações

**#1 (17:49:43Z, +33 s):** container `…kds01-9a71988`, restarts 0, running; log desde o swap 46 linhas; 5xx 0; erros genéricos 0; auth 0; server action 0; KDS/OperationalOrder 0; "prisma" 2 = linhas de boot ("Prisma schema loaded", "57 migrations found") — não são erros; outbox inalterada; watchdog 1; FAXINEIRO 1; EtherHiding público 0; health `/` 200 0,12 s · `/cardapio` 200 · `/login` 308 · `gestao/login` 200 · `gestao/hoje` 307; mem livre 3 043 MB; disco 94 G.

**#2:** **#2 (17:55:06Z, +5m56s):** idêntico ao #1 — container `…kds01-9a71988`, restarts 0, 46 linhas, 5xx 0, erros 0 (auth/server action/KDS/OperationalOrder 0; "prisma" 2 = boot), outbox SENT 12 · SKIPPED 6 (criadas 0, failed 0, stuck 0, NEEDS_REVIEW 0), watchdog 1, FAXINEIRO 1, EtherHiding público 0, health `/` 200 0,11 s · `/cardapio` 200 · `/login` 308 · `gestao/login` 200 · `gestao/hoje` 307, mem livre 3 079 MB, disco 94 G. Sem tráfego mutativo real no período (Sale/OR/estoque/fidelidade 0/0/0/0 desde o swap).

## 15. Recon pós-deploy

DATA-031 = 0 (pré, pós, #1, #2). DATA-032-R: A07 = ER-40 ENTREGUE / #128 CONCLUIDA; R2 = 9 preservados; fingerprint classe A `4335aa87…`, vinculadas `2b29de78…` e progress-all `19206281…` idênticos em todos os pontos; 0 mutação atribuível ao deploy. KDS: baseline pré-swap (24 h: 0/0; 7 d: 42 → 19, removidos 22 PDV + 1 encomenda entregue; 19 ambíguos retidos) = projeção pós-swap sobre os mesmos dados (sem tráfego novo) — **nenhuma evidência de trabalho pendente escondido**. Identidade pós-swap: Image `sha256:8562832f…ab5b` = doc 138; OCI `9a71988`; `/app/COMMIT` `9a71988`; schema 57.

## 16. Rollback (não acionado)

`sed -i 's#image: casa-roxa-gestao:release-20260908-kds01-9a71988#image: casa-roxa-gestao:release-20260908-uxrc0-2aaed9a#' /opt/casaroxa/docker-compose.yml && docker compose up -d --no-build app` (ou `cp` do compose de recovery); DB permanece schema 57 (dump `predeploy-kds01-20260908-174617Z.sql.gz` só para desastre — a projeção não escreve). Gatilhos do GO (trabalho pendente sumindo, KDS vazio com trabalho real, vinculadas duplicadas/ausentes, regressão, 5xx repetidos, Prisma, mismatch de artefato): **nenhum ocorreu**.

## 17. Veredito

**UX-KDS-01 = FIXED / PROD VALIDATED** — produção passa a `runtime = 9a71988`, `schema = 57` (artefato exato `release-20260908-kds01-9a71988`, 0 migrations, health/identidade/outbox/EtherHiding/observações #1–#2 verdes, DATA-031 = 0 e DATA-032-R inalterados, KDS por classe semântica correto e sem trabalho escondido). Permanecem: **UX-KDS-02 = OPEN / HIGH PRIORITY**, **UX-KDS-02b = OPEN**, **DATA-033 = OPEN**, **PAY-12 = OPEN**, **reopen = NOT APPROVED**. Rollback disponível (`release-20260908-uxrc0-2aaed9a`), não acionado. Não iniciar UX-KDS-02, DATA-033 nem F2 sem GO.
