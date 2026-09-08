# 135 — DEPLOY UX-RC0 · Admin/Operational UX em produção (`1a40c3a` → `2aaed9a`)

**Data:** 2026-09-08 · **Swap:** 15:22:08Z (12:22:08 BRT) · **Modo:** deploy exato do artefato congelado (doc 134 §9) + validação produtiva **somente leitura**; 0 build, 0 migration, 0 mutação de dados, 0 hotfix · **Prod antes:** `casa-roxa-gestao:release-20260905-f12-1a40c3a` · **Prod depois:** `casa-roxa-gestao:release-20260908-uxrc0-2aaed9a` · **Veredito:** §18.

Nenhum nome/telefone de cliente real neste documento; registros de prod são citados só por número interno (`ER-n`, `#n`).

## 1. Identidade do artefato (hard gate, valores lidos do artefato e do doc 134 — não de memória)

| Campo | Doc 134 | Artefato local (`docker inspect` / `sha256sum` / `stat`) | Servidor (após `docker load`) |
|---|---|---|---|
| runtime SHA | `2aaed9a` | `org.opencontainers.image.revision=2aaed9a` | idem |
| image tag | `casa-roxa-gestao:release-20260908-uxrc0-2aaed9a` | idem | `Loaded image: …uxrc0-2aaed9a` |
| Image ID | `sha256:c82b5ecdfcbc1d14eecfe07aec91239e1c05875e6aa577bc24d58a358407e6b8` | igual | **igual** (`IMAGE_ID_MATCH=YES`) |
| OCI revision / created | `2aaed9a` / `2026-09-08T14:10:03Z` | igual | igual |
| `/app/COMMIT` | `commit=2aaed9a lock_sha256=08bde82c…d275 build_date=2026-09-08T14:10:03Z` | — | igual (container efêmero e container final) |
| Node | v20.20.2 | — | v20.20.2 |
| lock SHA256 | `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275` (= prod) | label igual | igual |
| tar SHA256 | `5d4ce3d64de804279f65c6a10f1574d9fe865be548b29969254c3fcdfbce989f` | igual (`.sha256` igual) | **igual** (`TAR_MATCH=YES`) |
| tar bytes | 414 253 056 | 414 253 056 | 414 253 056 |
| EtherHiding malicious | 0 | — | 0 (re-scan no servidor, §14) |

Artefato superseded `release-20260908-uxrc0-0de1f38` (Image `178ba0d5…`) **não foi transferido nem carregado** no servidor (`docker images` no host: só `…f12-1a40c3a` antes e `…uxrc0-2aaed9a` depois).

## 2. Prova de "sem rebuild"

- Só existe **um** build da tag `…uxrc0-2aaed9a` (14:10:03Z–14:32:24Z, `docker images` local mostra uma única imagem/ID). O `docker save` desse artefato foi **único e bem-sucedido** (`SAVE_EXIT=0`, `tar -tf` OK), com `Image ID` inspecionada **antes e depois** do save idêntica (`c82b5ecd…`) — não houve save repetido nem build entre saves para este artefato.
- (O save repetido após truncamento, mencionado no GO, aplicou-se apenas ao artefato superseded `…0de1f38`: mesma Image ID `178ba0d5…` antes/depois, sem build entre os saves; irrelevante para o deploy.)
- No servidor: `docker load` do tar exato (bytes e SHA conferidos antes do load) ⇒ Image ID igual ao doc 134 ⇒ o container de produção roda a imagem imutável congelada após o hard gate.

## 3. Preflight live (15:18:31Z, read-only) e recovery point

| Item | Valor |
|---|---|
| runtime | `casaroxa-app-1` = `…f12-1a40c3a`, Image `sha256:426094ad…7c77`, `/app/COMMIT commit=1a40c3a`, Node v20.20.2, restarts 0, running desde 2026-09-05T14:13:05Z |
| schema / migrations | `prisma migrate status`: 57 found, "Database schema is up to date!"; `_prisma_migrations` 57 aplicadas (última `20260903140000_data057_casa_churrasco_subcategory`), pending/failed 0 |
| health | in-container `/` 200 · `/cardapio` 200 · `/login` 200 · `/hoje` `/pedidos` `/agenda` 307→`/login?callbackUrl=` (sem sessão); público `casaroxa.com.br/` 200 · `gestao…/login` 200 |
| watchdog / FAXINEIRO | cron `*/3 * * * * /opt/casaroxa/watchdog-injection.sh` = 1 · linha de boot `[FAXINEIRO] scrubber+rastreador ativo` = 1 · marcadores EtherHiding no HTML público = 0 |
| outbox | SENT 12 · SKIPPED 6 (`LOYALTY_REDEEM`) · stuck PENDING > 15 min = 0 · NEEDS_REVIEW 0 (enum real: PENDING CLAIMED SENDING SENT FAILED NEEDS_REVIEW SKIPPED) |
| erros recentes (60 min) | 3× `The Server Reference ID did not match the expected format. Received "x".` — sondagem externa com header `Next-Action` inválido, rejeitada pelo Next (não é incidente); 0 5xx; total 6 linhas |
| DATA-031 | `ABERTA × progress ENTREGUE` = **0**; CONCLUIDA sem `closedById` desde 04/09 = 0 |
| DATA-032-R | matriz vinculadas: CONCLUIDA×ENTREGUE 16 · CONCLUIDA×PRONTA 6 · CONCLUIDA×EM_PRODUCAO 3 · CANCELADA×EM_PRODUCAO 1 ⇒ **classe A R2 = 9**; **A07 = ER-40 ENTREGUE / #128 CONCLUIDA** (closedAt 2026-08-30 15:42:11, OR updatedAt 2026-09-05 16:10:33 = remediação doc 129); fingerprint classe A `4335aa87d9ee72f896ac5362d1589464`; fingerprint vinculadas (status×progress) `2b29de78e3765fd678eb0119fda2fd09`; legado OR ENTREGUE sem Sale 5 |
| totais | sales 167 · ors 31 · stock 1445 · loyalty 51 · outbox 18 |
| disco | 39 G usados / 105 G livres |

**Recovery point (15:19:10Z):** dump `/opt/casaroxa/recovery/predeploy-uxrc0-20260908-151910Z.sql.gz` · 311 125 bytes · SHA-256 `c3bf325d7cdc56590c29a5a9cf81c295db7eee65688fb382edbe578cefff3e5e` · 71 tabelas · compose backup `/opt/casaroxa/recovery/docker-compose.predeploy-uxrc0-20260908-151910Z.yml` (linha `image: …f12-1a40c3a`) · imagem de rollback preservada no host `casa-roxa-gestao:release-20260905-f12-1a40c3a` (`sha256:426094ad…`) + tar `/opt/casaroxa/releases/casa-roxa-gestao_release-f12-1a40c3a.tar`. Rollback floor: app → `1a40c3a`; DB permanece schema 57 (sem migration neste release).

## 4. Carga do artefato, contrato do runtime e swap

- Transferência: `scp` do tar local → `/opt/casaroxa/releases/casa-roxa-gestao_release-uxrc0-2aaed9a.tar`; no servidor `stat`/`sha256sum` = doc 134 (**TAR_MATCH=YES**); `docker load` (sem build) ⇒ Image ID = doc 134 (**IMAGE_ID_MATCH=YES**).
- Contrato do runtime (container efêmero, `--network none`, sem env): `/app/COMMIT commit=2aaed9a …`, Node v20.20.2, `migrations_dirs=57` (última data057), rotas `hoje=1 pedidos=1 agenda=1`, **`monte_seu_combo=0`**, `(site)/page.js=1`, `emporio=1`, `api/public/google-catalog=1`; **guard R-b presente** no chunk do orquestrador `.next/server/chunks/2622.js` (`"Encomenda não encontrada."`, `"Venda não encontrada."`, 2× `DIVERGENT`, mensagem "estados divergentes"); markers F1.2 (`pertence a uma encomenda` 2, `Registre o pagamento no PDV` 2), SEC-01 (`current-password` 4), PAY-10 (2), bridge (1); `cancelSaleAction|reopenSaleAction|addSalePaymentAction` nas rotas novas = **0**.
- `prisma migrate status` com a **nova** imagem contra o DB de prod (read-only, `--network casaroxa_internal`): "57 migrations found · Database schema is up to date!" ⇒ 0 pendentes antes do swap.
- **Swap:** `docker-compose.yml` `image: …f12-1a40c3a` → `…uxrc0-2aaed9a` (`COMPOSE_EDITED=YES`); `docker compose up -d --no-build app` → "Recreated / Started"; **SWAP_UTC = 2026-09-08T15:22:08Z · BRT 12:22:08−03:00 · `ready_after=5s` · "✓ Ready in 343ms" · restarts 0**. Boot: "→ Aplicando migrations… 57 migrations found · No pending migrations to apply." · FAXINEIRO ativo. `_prisma_migrations`: 57 aplicadas, **applied_after_swap = 0**, pending/failed 0.
- Identidade pós-swap: `image=…uxrc0-2aaed9a imageid=sha256:c82b5ecd…e6b8 restarts=0 running started=2026-09-08T15:22:09Z`; `/app/COMMIT commit=2aaed9a`; Node v20.20.2; OCI revision `2aaed9a`. O commit documental `77ab39e`/`3d9025a` **não** é runtime.

## 5. Health imediato (15:22Z) e público

In-container: `/` 200 (794 ms primeiro hit) · `/cardapio` 200 · `/login` 200 · `/hoje` `/pedidos` `/agenda` `/vendas` `/pre-vendas` 307→`/login?callbackUrl=` (sem sessão) · `/emporio` 200 · `/api/public/google-catalog` 200 · `/robots.txt` 200. Público via Traefik: `casaroxa.com.br/` 200 (0,14 s) · `/cardapio` 200 · `gestao…/login` 200 · `gestao…/hoje` 307→login. Marcadores EtherHiding no HTML público 0; FAXINEIRO boot 1; watchdog cron 1. O público não faz parte do release e continuou idêntico (§9 do GO: EXCLUDE por git = 0 diff `1a40c3a..2aaed9a` nas superfícies públicas; rota `/monte-seu-combo` ausente).

## 6. Auth / landing (sem mutation; sessões JWT locais geradas dentro do container com o `AUTH_SECRET` de prod, salt `__Secure-authjs.session-token`, para os usuários reais ADMIN e OPERADOR; nenhuma senha digitada; sessões encerradas via `/api/auth/signout` ao fim)

| Papel | Resultado |
|---|---|
| ADMIN | `/login` com sessão → **`/dashboard`** (header "ADMIN"); `/hoje`, `/pedidos`, `/agenda`, `/vendas`, `/pre-vendas`, detalhes — todos acessíveis |
| OPERADOR | `/login` com sessão → **`/hoje`** (`/api/auth/session` = `role: OPERADOR`); `/vendas` → **acessível** (RBAC preservado; só deixou de ser landing); `/pedidos` acessível; `/ingredientes` → redirect `/hoje` |
| sem sessão | `/hoje` → `/login?callbackUrl=%2Fhoje` |

## 7. Desktop / mobile (produção, somente leitura; Chrome real com a sessão ADMIN do próprio Bruno já existente — nenhuma ação mutativa clicada)

Desktop (1745 px, hidratado, screenshots): `/hoje` — Aguardando 0 · Em produção 0 · Prontos 0 · Em entrega 0 · Atrasados 0 · Concluídos 0 · **Revisão 4**; "Revisão necessária (4)" = ER-39, ER-41, ER-37 (R2: PRONTA × CONCLUIDA) e ER-42 (EM_PRODUCAO × CANCELADA); 4 links únicos = 4 registros (**sem duplicata**); **0 botões de ação** nos cards de revisão; 0 botões Cancelar/Reabrir/Estornar. `/pedidos` — "172 pedidos no total", 25 linhas na página 1 = 25 números únicos, status humano "Entregue" em todas, filtros renderizados. `/agenda` — "Nenhum pedido agendado para os próximos dias." (nenhuma encomenda futura em prod hoje; sem desaparecimento: `/pedidos` mostra ER-43 de 06/09 entregue). Detalhe **A07** ER-40: "Entregue · Pago · Encomenda", **sem aviso de divergência**, 0 botões, histórico Recebido/Aprovado 30/08 10:32 · Concluído 30/08 12:42. Detalhe **R2** ER-19: "Pronto · Pago", alerta "A venda foi concluída, mas a encomenda não foi marcada como entregue. Registro com estados divergentes — revisão manual necessária; nenhuma ação automática." + "Há uma inconsistência entre os registros — resolva no atendimento antes de avançar.", **0 botões**.

Mobile (375×812 via iframe same-origin no Chrome real, ponteiro real): drawer "Abrir menu" abre por clique real (Nova venda (PDV), Hoje, PDV / Nova venda, Pedidos, Agenda); `/hoje` com grade de contadores e "Revisão necessária (4)" (`scrollWidth` 362–375, sem overflow); `/pedidos` em cards ("172 pedidos no total", 50 cards carregados); `/agenda` estado vazio; detalhe ER-19 com alerta de divergência e 0 botões. Nenhuma operação fabricada em produção.

Limitação registrada: o painel Browser do app ficou oculto durante o smoke (DOM não hidrata/`innerText` vazio) — por isso o smoke visual foi feito no Chrome real; no painel, a validação de landing/RBAC (§6) foi por navegação + `/api/auth/session` + HTML servido com a sessão.

## 8. OperationalOrder (/hoje, /pedidos, /agenda) — §23–25 do GO

- `/hoje`: contadores ativos coerentes (0 ativos; os 4 registros divergentes estão **só** no bucket de revisão e **não** contam como ativos nem concluídos); "Concluídos 0" (nenhuma conclusão hoje); 0 duplicatas (4 links únicos / 4 cards); nenhum registro concluído mostrado como ativo.
- `/pedidos`: canônicos e divergentes uma vez cada (25/25 únicos na página; total 172 = 167 Sales standalone/vinculadas deduplicadas + 31 ORs ⇒ 172 registros canônicos: 31 `orderRequest:` + 141 `sale:` standalone — bate com Sales 167 − 26 vinculadas com Sale); status humano correto.
- `/agenda`: sem encomendas futuras hoje (esperado); históricas divergentes não são "agenda" (passado) e continuam visíveis em `/pedidos` e no bucket de revisão de `/hoje`.

## 9. DATA-032-R (antes = depois; nenhuma remediação)

| Métrica | Pré-swap 15:18Z | Pós-swap 15:22Z | Obs. #1 15:28Z | Obs. #2 15:33Z |
|---|---|---|---|---|
| classe A R2 | 9 | 9 | 9 | 9 |
| fingerprint classe A | `4335aa87…9464` | igual | igual | igual |
| fingerprint vinculadas (status×progress) | `2b29de78…2d09` | igual | igual | igual |
| A07 | ER-40 ENTREGUE / #128 CONCLUIDA | igual | igual | igual |
| ABERTA × ENTREGUE (DATA-031) | 0 | 0 | 0 | 0 |
| mutações desde o swap (Sale/OR updatedAt, StockMovement, Loyalty) | — | 0/0/0/0 | 0/0/0/0 | 0/0/0/0 |

Na UI: os R2 aparecem como "Revisão necessária" com capabilities `[]` (0 botões) — §7; A07 canônico sem aviso. Nenhum R2 foi transformado em ENTREGUE; nenhuma ação contra os 9 R2.

## 10. Guard R-b em produção (prova não destrutiva)

Nenhum `COMPLETE` fabricado foi enviado contra registros reais. Prova por identidade: o container roda a Image ID `c82b5ecd…` = artefato validado no hard gate (doc 134 §3: DENY ×5 ADMIN/OPERADOR em fixtures R2-equivalentes; teste `opord-divergence-deny` 6/6), e o chunk do orquestrador dentro da imagem carregada no servidor contém o gate (§4). Equivalência artefato = runtime: tar SHA + Image ID + `/app/COMMIT` + OCI revision iguais ponta a ponta.

## 11. Fronteiras PAY-12 / reopen / DATA-033

- PAY-12: `OPERATIONAL_ACTIONS` sem CANCEL; UI nova em prod sem botão Cancelar/Reabrir/Estornar (§7); `cancelSaleAction` nas rotas novas do bundle = 0 ⇒ nenhuma nova capability/ação de cancelamento. **PAY-12 = OPEN** (inalterado).
- reopen: capability REOPEN ausente; `reopenSaleAction` nas rotas novas = 0. **reopenSale (com efeitos) = NOT APPROVED**.
- DATA-033: `addSalePaymentAction` nas rotas novas = 0; nenhuma superfície nova de entrada de pagamento (detalhes só linkam "Abrir atendimento"). **DATA-033 = OPEN**.

## 12. UX-KDS-01

**OPEN / NON-BLOCKING FOLLOW-UP** — não corrigido no deploy. Risco conhecido: venda CONCLUIDA com `progress ≠ ENTREGUE` pode permanecer no KDS até 24 h → possível re-preparo. `/hoje` não replica (usa o read model: concluídas não aparecem como ativas — §8). Superfície operacional preferencial: `/hoje`.

## 13. Outbox

Antes: SENT 12 · SKIPPED 6. Pós-swap / obs. #1 / obs. #2: **SENT 12 · SKIPPED 6**, criadas desde o swap 0, FAILED desde o swap 0, stuck PENDING 0, NEEDS_REVIEW 0. O deploy não criou notificação.

## 14. EtherHiding

Re-scan **no servidor** dentro da imagem carregada (antes do swap): `bsc-dataseed`/`binance.org`/`ethers.`/`web3.`/`atob(unescape`/`currentScript.remove`/`checkUA`/`webdriver…eval`/`0x[40hex]` = 0 · `eth_call` 4 e `clearfake/EtherHiding` 3 = **FAXINEIRO** (0 não-FAXINEIRO) · `fromCharCode` 3 (2 não-FAXINEIRO: `importar/page.js` = **SheetJS**, `api/export/pdf/route.js` = **jsPDF**) · `isBot` 119 = **Next** · scripts externos 0 · libs cripto 0 ⇒ **malicious = 0**. HTML público (`/`, `/cardapio`) sem marcadores após o swap.

## 15. Observações

**#1 (15:28:02Z, 5m54s após o swap, após o smoke):** container `…uxrc0-2aaed9a`, restarts 0, running; log desde o swap 46 linhas; 5xx 0; erros genéricos 0; auth 0; server action 0; OperationalOrder 0; "prisma" 2 = linhas de boot ("Prisma schema loaded", "57 migrations found in prisma/migrations") — não são erros; outbox inalterada (criadas 0, failed 0, stuck 0, NEEDS_REVIEW 0); watchdog cron 1; FAXINEIRO 1; EtherHiding público 0; health `/` 200 0,09 s · `/cardapio` 200 0,14 s · `/login` 308 (público→gestão) · `gestao/login` 200 · `gestao/hoje` 307; mem livre 3 155 MB; disco livre 104 G.

**#2 (15:33:54Z, 11m46s após o swap, após smokes desktop/mobile/OPERADOR):** idênticos ao #1 (46 linhas, 0 5xx, 0 erros, outbox SENT 12/SKIPPED 6, watchdog 1, FAXINEIRO 1, EtherHiding 0, health 200/200/308/200/307, mem 3 115 MB, disco 102 G). Sem tráfego mutativo real no período (Sale/OR/estoque/fidelidade sem alteração desde o swap) — o GO não exige criar operação para validar.

## 16. Recon pós-deploy

DATA-031 pós = 0 (§9). DATA-032-R pós = A07 canônico, 9 R2 preservados, fingerprints idênticos, 0 remediação automática, 0 mutação atribuível ao deploy (§9). Identidade pós-swap = Image `c82b5ecd…`, OCI `2aaed9a`, `/app/COMMIT` `2aaed9a`, schema 57 (§4).

Nota de segurança operacional: as duas sessões de smoke foram JWTs gerados no container (usuários reais ADMIN e OPERADOR; expiração padrão 30 d); foram encerradas por `signout` e os arquivos com os tokens (servidor e estação) foram destruídos. Como o JWT do Auth.js é stateless, um token vazado só expira com a rotação do `AUTH_SECRET` — o valor circulou apenas por SSH e pela sessão desta conversa; se o Bruno preferir zero risco residual, rotacionar `AUTH_SECRET` em `app.env` (derruba as sessões ativas). Nenhuma senha foi digitada.

## 17. Rollback (não acionado)

Disponível: `sed -i 's#image: casa-roxa-gestao:release-20260908-uxrc0-2aaed9a#image: casa-roxa-gestao:release-20260905-f12-1a40c3a#' /opt/casaroxa/docker-compose.yml && docker compose up -d --no-build app` (imagem presente no host; ou `cp` do compose de recovery). DB permanece schema 57 (dump `predeploy-uxrc0-20260908-151910Z.sql.gz` só para desastre — o release não escreve dados). Gatilhos previstos no GO (auth regression, navigation blocker, server action regression, duplicate/missing orders, unexpected mutation, public regression, repeated 5xx, artifact mismatch): **nenhum ocorreu**.

## 18. Veredito

**UX-RC0 = DEPLOYED / PROD VALIDATED** (runtime `2aaed9a`, artefato exato, 0 migrations, health/auth/landing/desktop/mobile/OperationalOrder/outbox/EtherHiding/observações #1 e #2 verdes, DATA-031 = 0 e DATA-032-R inalterados). **R-b = FIXED / PROD VALIDATED** (guard presente na imagem que roda; prova mutativa em staging no doc 134). Inalterados: **UX-KDS-01 = OPEN**, **DATA-033 = OPEN**, **PAY-12 = OPEN**, **reopenSale = NOT APPROVED**. Rollback = `release-20260905-f12-1a40c3a`, não acionado. Não iniciar UX-KDS-01, DATA-033 nem F2 sem GO.
