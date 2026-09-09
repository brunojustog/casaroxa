# 153 — Deploy em produção · PAY-13 + SEC-DEP-01 (+01b) · `51b2de3` → `1b0081f`

**Data:** 2026-09-09 · **Swap:** 14:07:48Z (11:07:48 −03) · **Produção depois:** runtime **`1b0081f`**, schema **57** · **Artefato:** `casa-roxa-gestao:release-20260909-pay13secdep-1b0081f` (doc 152) · **Rollback floor:** `release-20260908-data033-51b2de3`.

## 1. Identidade do artefato (hard gate, local e host)

| Campo | Esperado (doc 152) | Local (antes do scp) | Host (após `docker load`) |
|---|---|---|---|
| Image ID | `sha256:b9dca901b8dc60eaf91f8d66fd62d542fc6b640548148213bcd663a4bf07c918` | igual | igual → `IMAGE_ID_MATCH=YES` |
| OCI revision | `1b0081f` | igual | igual |
| `/app/COMMIT` | `commit=1b0081f lock_sha256=38d121c7…e1eaa build_date=2026-09-09T13:26:57Z` | igual | igual |
| Node | v20.20.2 | igual | igual |
| lock SHA (label = COMMIT) | `38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa` | igual | `LOCK_LABEL_MATCH=YES` |
| tar SHA-256 / bytes | `b859fc65a8bf092a6270db1ab01afc669df5aa0c1d0b6ff462e007d91688c91d` / 417 119 232 | igual (arquivo `.sha256` idêntico) | igual → `TAR_MATCH=YES` |

Transferência: só o tar congelado (`/opt/casaroxa/releases/casa-roxa-gestao_release-pay13secdep-1b0081f.tar`, 14:06Z). Nenhum rebuild. Commit documental `a3f0b7c`/HEAD não é runtime (`git diff 1b0081f HEAD -- src prisma package* Dockerfile` vazio).

## 2. Preflight (14:06:36Z)

runtime `51b2de3` (Image `da8f2ac7…`), restarts 0, iniciado 11:06:42Z; migrations 57 aplicadas / 0 pendentes ("Database schema is up to date!"); health interno `/`, `/cardapio`, `/login` 200 e `/hoje`, `/pedidos`, `/agenda`, `/cozinha`, `/vendas`, `/api/admin/kds` 307→login; público `/` 200, `gestao/login` 200; watchdog cron 1, FAXINEIRO 1, EtherHiding público 0; outbox SENT 12 / SKIPPED 6, FAILED 0, PENDING inesperado 0, NEEDS_REVIEW 0, stuck 0; erros 24 h = só 4 sondas fabricadas rejeitadas (`Server Reference ID did not match … "x"`), 54 linhas de log.

## 3. OnlinePayment recon (pré, read-only)

total 3 · PENDING 0 · RECEIVED 2 (`#37` 98,50; `#104` 9,90) · CONFIRMED 0 · OVERDUE 1 (`#80` 56,90, venda cancelada) · stale-high 0 · stale-low 0 · provider↔local mismatch 0 (event = value nos 3) · RECEIVED com venda ABERTA 0 · fingerprint `71de8ef473a85b01ad80e14cc76ba96b`. Igual ao snapshot do RC. Nenhum caso real → sem adjudicação.

## 4. Versões de segurança (artefato, container efêmero `--network none`)

next 15.5.24 · sharp 0.35.4 · libvips 1.3.3 · react 19.0.0 · **js-yaml 4.3.2** (1 cópia; 4.3.1 = 0) · sharp nativo OK (vips 8.18.6, libheif 1.23.2). `npm audit`/`--omit=dev` = 0 (lock do artefato, doc 152). Nenhuma dependência atualizada no servidor.

## 5. SEC-DEP-02 (fronteira)

Toolchain de desenvolvimento ainda presente na imagem: eslint 1, @eslint/eslintrc 1, typescript 1, tsx 1. **SEC-DEP-02 = OPEN / HARDENING** — não corrigido no deploy.

## 6. Recovery (14:06:47Z)

`/opt/casaroxa/recovery/predeploy-pay13secdep-20260909-140647Z.sql.gz` — 312 290 B, sha256 `9b6f536d4abd4d1fda1e7c589ad21a22908aef8515d2cb9836e7a84ae95fa491`, 71 tabelas; `docker-compose.predeploy-pay13secdep-20260909-140647Z.yml` (image `release-20260908-data033-51b2de3`, sha `5e0d833a4bbcb914`); imagem de rollback presente no host (1) e tar em `releases/` (1); disco livre 88 G.

## 7. Zero migrations

`prisma migrate status` com a nova imagem contra o DB de prod (read-only, antes do swap): 57 encontradas, up to date. Boot pós-swap: "No pending migrations to apply"; `applied_after_swap=0`; `pending_or_failed=0`; 57 → 57.

## 8. Swap

`docker compose up -d --no-build app` com `image:` trocada de `release-20260908-data033-51b2de3` para `release-20260909-pay13secdep-1b0081f`. **SWAP_UTC 2026-09-09T14:07:48Z · BRT 11:07:48−0300 · swap→ready 5 s (Next "Ready in 311ms") · restarts 0** · iniciado 14:07:49.53Z. Identidade pós-swap: image/Image ID/COMMIT/rev/Node conforme §1.

## 9. Health / rotas

Interno (pós-swap): `/` 200 (639 ms no 1º hit), `/cardapio` 200, `/login` 200, `/emporio` 200, `/robots.txt` 200; `/hoje`, `/pedidos`, `/agenda`, `/cozinha`, `/vendas`, `/api/admin/kds` 307→`/login?callbackUrl=…`. Público: `casaroxa.com.br/` 200 (0,13 s), `/cardapio` 200, `gestao/login` 200, `gestao/vendas` 307. **5xx = 0** (obs #1 e #2). Webhook Asaas sem token → 401; `initiate` cross-origin → 403.

## 10. Server Actions

Sondas fabricadas externas (`deadbeef`, `00…ff`, e o id real `40ad1c32…` sem sessão) → 307 para login (rejeitadas pelo middleware; nenhum 500; `server_action_errors=0` no log). Ação legítima: validada no container do RC (doc 152 §9, 200 com erro de negócio); em produção não foi disparada nenhuma ação por desenho (zero mutação) — páginas admin (RSC) renderizadas com a sessão real: `/vendas` ("Mostrando 167 vendas"), `/vendas/#37`, `/vendas/#104`, `/vendas/#80`, `/hoje` (contadores Aguardando/Atrasados/Revisão), `/cozinha`, `/produtos`. Sondas externas fabricadas continuam rejeitadas — não são incidente.

## 11. Hidratação

Browser público (`casaroxa.com.br/`, `/cardapio`, `/emporio`, `gestao/login`): 0 erros de console. Admin (Chrome real, sessão do operador): 0 erros/exceções em `/vendas/[id]` ×3, `/vendas`, `/hoje`, `/cozinha`, `/produtos`. `hydration_server=0` no log. **Nenhuma ocorrência de React #418 observada** nesta janela; UX-HYD-01 (pré-existente, intermitente, reproduzido na imagem de prod anterior) permanece OPEN, sem sinal novo.

## 12. sharp / imagens

Container: `/_next/image?url=/logo.png&w=256` 200 webp 24 404 B; largura inválida 400; URL remota 400. Público: `logo.png` w 1080 → 200 webp 78 558 B; `menu/costela.png` w 640 → 200 webp 86 482 B (com `Accept: image/avif` → webp, esperado em 15.5.24); browser: `next/image` do logo 200 na home/cardápio/empório; cardápio com preços e cards renderizados. Nenhum erro nativo do sharp no log.

## 13. Contrato PAY-13 (por identidade do artefato)

Chunk `.next/server/chunks/3754.js`: classificador com `PROVIDER_AMOUNT_MISMATCH` / `STALE_HIGH` / `STALE_LOW` (Decimal `eq`/`gt`/`lt`, provider ≠ local tem precedência), `FOR UPDATE` 1 e claim `notIn` 1 no mesmo fluxo; `STALE_CHARGE` 2 e `UNDER_REVIEW` 2 (initiate/route); UI: `payment-under-review` 1, `payment-stale-charge` 1, `pay13-received-mismatch` 1, `pay13-stale-pending` 1, `underReview` na status route 1. Auto-quitação só quando `OnlinePayment.value == currentPayable` e, com valor no evento, `evento == value`. Mismatch: fato preservado, Sale não concluída, estoque/fidelidade/SalePayment 0, sucesso ao cliente 0, exceção admin, ACK — provado por equivalência de fonte (`1b0081f` = `6811c53` em `src/`) e testes do doc 152. Nenhum webhook fabricado em produção.

## 14. PAY-10

Preservado por identidade (`[PAY-10]` 2 no bundle; suite verde no RC). Fluxo: CANCELADA + pagamento tardio → cancelada, fato preservado, 0 efeitos, exceção PAY-10.

## 15. PAY-13a / 13b / 13c

Intocados: PAY-13a OPEN / BLOCKED BY SCHEMA DESIGN (expected fail conhecido; não é regressão do deploy); PAY-13b OPEN (OVERDUE/FAILED/CANCELLED sem reemissão — `#80` continua OVERDUE); PAY-13c OPEN / non-blocking. Delta 0.

## 16. DATA-033/034 · UX/KDS (read-only)

Overpaid histórico 4 (O01 `#6` +0,05, O02 `#16` +0,10, O03 `#127` +3,00, O04 `#186` +0,10), fingerprints Sale/SalePayment/SaleItem idênticos pré/pós; `/vendas/[id]` legível (Bruto/Pago/Desconto derivado, "Pagamento online: …"); payable canônico inalterado (exact 129, under 34). DATA-031 `aberta_x_entregue=0`; DATA-032-R classe A R2 = 9, A07 canônico (`ER-40 ENTREGUE / #128 CONCLUIDA`), fingerprints classe A e progress idênticos; `kds24h=0`; `/hoje` standalone none 37 / review 20 (igual ao pré). Não remediado.

## 17. Prova de zero mutação

`mutations_since_swap`: Sale novas 0 / atualizadas 0, SalePayment 0, SaleItem 0, OrderRequest 0, StockMovement 0, LoyaltyTransaction 0; OnlinePayment `since_swap=0`, fingerprint `71de8ef4…` idêntico; totals 167/160/334/31/1445/51/18 antes e depois (obs #1 14:08:37Z e #2 14:13:39Z). Sem tráfego legítimo de escrita na janela.

## 18. Outbox

SENT 12 · SKIPPED 6 · PENDING 0 · FAILED 0 · NEEDS_REVIEW 0 · stuck 0; `created_since_swap=0`. O deploy não criou mensagem.

## 19. EtherHiding

Artefato no host (container efêmero): malicioso 0 — FAXINEIRO `eth_call` 4 / `clearfake` 3 (non_faxineiro 0); SheetJS/jsPDF `fromCharCode` 2 (`importar/page.js`, `api/export/pdf/route.js`); Next `isBot` 117; scripts externos 0; libs cripto 0; endereços 0x 0. Público pós-swap: `/` 0, `/cardapio` 0.

## 20. Observações

| | #1 (14:08:37Z, +49 s) | #2 (14:13:39Z, +5 min 51 s) |
|---|---|---|
| imagem / restarts | `…pay13secdep-1b0081f` / 0 | igual / 0 |
| log (linhas) | 46 | 46 |
| 5xx · Prisma · deadlock/lock · Server Actions · webhook/PAY · hydration · pagamento/venda · KDS · genéricos | 0 · 0 · 0 · 0 · 0 · 0 · 0 · 0 · 0 | idem |
| DB deadlocks / conflitos / locks esperando | 0 / 0 / 0 | idem |
| outbox | SENT 12 SKIPPED 6, criadas 0, FAILED 0, stuck 0, NEEDS_REVIEW 0 | idem |
| watchdog · FAXINEIRO · EtherHiding público | 1 · 1 · 0/0 | idem |
| health público | `/` 200 0,12 s · `/cardapio` 200 · `/login` 308 · gestao 200/307/307 | `/` 200 0,08 s · idem |
| recon | 167 vendas, overpaid 4, DATA-031 0, R2 9, mutações 0 | idem |
| OnlinePayment | 3 (RECEIVED 2, OVERDUE 1, PENDING 0), stale 0, since_swap 0 | idem |
| mem livre / disco | 2 978 MB / 86 G | 3 024 MB / 86 G |

## 21. Pós-deploy: segurança e identidade em execução

Container em execução: next 15.5.24 · sharp 0.35.4 · **js-yaml 4.3.2 (4.3.1 ausente)** · eslint/tsx presentes (SEC-DEP-02). Identidade: Image `sha256:b9dca901…c918`, rev `1b0081f`, `/app/COMMIT commit=1b0081f`, schema 57.

## 22. Rollback

Não acionado (nenhuma condição do §32 do GO). Se necessário: `image:` → `release-20260908-data033-51b2de3` (imagem no host) + `docker compose up -d --no-build app`; DB permanece em 57 (sem migration nesta release); recovery `predeploy-pay13secdep-20260909-140647Z`.

## 23. Veredito

**PAY-13 = FIXED / PROD VALIDATED · SEC-DEP-01 = FIXED / PROD VALIDATED · SEC-DEP-01b = FIXED / PROD VALIDATED.** Produção: runtime `1b0081f`, schema 57. Permanecem OPEN: PAY-13a (BLOCKED BY SCHEMA DESIGN), PAY-13b, PAY-13c, SEC-DEP-02, UX-HYD-01, DATA-033-R, PAY-12, DATA-030 (e PAY-11, DATA-021, SEC-02, DATA-020..029, TEST-FLAKE-01 candidato).
