# 24 — RELEASE CANDIDATE LOTE 3 (AI-02 + AI-04 + 3.1 + 3.2) — NÃO deployado

> RC pequeno: só as mudanças do LOTE 3 por cima do LOTE 2 (já em prod). Mesmo processo build-once/deploy-same. **Nada deployado.**

## Gate do RC

| # | gate | valor |
|---|---|---|
| 1 | **commit final** | `09dabf46f08035923ae9c70503d81a0b10149e95` (`09dabf4`), branch `release/2026-08-25-hardening`, árvore limpa |
| 2 | **lock SHA256** | `08bde82cc460d498a226fa201e2f9463a6fb56c87e5e873dec200a00deb0d275` — **idêntico ao LOTE 2** (0 deps novas) |
| 3 | **npm audit** | `found 0 vulnerabilities` (prod e full) |
| 4 | **SBOM** | `docs/audit-2026/SBOM-RC-LOTE3.json` · 538 componentes · SHA256 `e4d860df545d8de6eb3c0b9c685cb43d25dd47fcc11b5b30deb85860c6f66415` |
| 5 | **Image ID (manifest)** | `sha256:9d0e27c2413fa795044558f3b7df82f5bf1900b1d21cd83f8469872839023e3c` · **config** `sha256:fffa5c80095b361efd86e37796f48e79f57602c53478a985f1be3797cdbea52e` |
| 6 | **RootFS verificado** | 16 camadas, 1ª `sha256:0da811fd3ed46c38cea69079fa395a3d715dbdbdd5c8177107c450bf6332bbfa`; **config idêntico** nas duas builds (ver §RootFS) |
| 7 | **OCI labels** | revision=`09dabf4` · created=`2026-08-26T18:26:47Z` · title=`casa-roxa-gestao` · br.casaroxa.lock-sha256=`08bde82c…` |
| 8 | **/app/COMMIT** | `commit=09dabf4` / `lock_sha256=08bde82c…` / `build_date=2026-08-26T18:26:47Z` |
| 9 | **tarball** | `casa-roxa-gestao_release-20260826-09dabf4.tar` · 411.966.976 bytes · SHA256 `37caa75af760edda16ebe0d9208930ff0d35bee5de8de89dcd8677948f277822` |
| 10 | **security** | **14 arquivos / 59** ✅ |
| 11 | **integration** | 8 arquivos / **10** ✅ |
| 12 | **unit** | 3 arquivos / **32** ✅ |
| 13 | **tsc / lint** | **0 / 0** ✅ |
| 14 | **next build** | OK (no build da imagem) — Next.js **15.5.23** |
| 15 | **smoke isolado** | HTTP **200** em `/login` (2s) · Next **15.5.23** · **[FAXINEIRO] ativo** · Ready 2.1s · sem 5xx (SMOKE_OK=1) |

## SBOM — metodologia (654 × 538 explicado, sem perda silenciosa)

| métrica | valor | ferramenta | inclui |
|---|---|---|---|
| nós do `package-lock` | **654** | `package-lock.json` cru (contagem dos RCs anteriores) | dev(448) + optional(131) + prod(154), com duplicados aninhados |
| name@version únicos no lock | 645 | derivado do lock | dedup |
| **componentes SBOM** | **538** | `npm sbom --sbom-format cyclonedx` (sem `--omit`) | dev + prod + transitivas; **exclui optionals de outra plataforma** |
| delta (107) | — | — | **100% optional** (`@esbuild/*`, `@next/swc-*`, `@emnapi/*` de outras arqs) · **0 de produção** |

- Confirmado: SBOM inclui dev (vitest/typescript/eslint), prod (next/@prisma/client/react/decimal.js), transitivas profundas (nanoid/tslib/scheduler).
- **`xlsx@0.20.3` (SUPPLY-02) presente.**
- Lock **byte-idêntico** ao LOTE 2 → conjunto de dependências provadamente igual; a diferença 654→538 é só metodologia (nós do lock × componentes efetivos deduplicados), **nenhuma dependência de produção ausente**.

## RootFS — imagem com atestações × deployável (só metadata, não filesystem)

A 1ª build (BuildKit, attestations default) gerou um **manifest-list `sha256:1f7302af…`** = { manifest de plataforma **`9d0e27c2`** + manifest de atestação `75033c41` (provenance+SBOM) }. A 2ª build (`--provenance=false --sbom=false`, 100% cache) produziu a **imagem deployável cujo manifest É `9d0e27c2`** — o mesmo membro de plataforma do manifest-list, com o **mesmo image config `fffa5c80`**. Mesmo config ⟹ **mesmas RootFS.Layers** ⟹ filesystem idêntico. A única diferença entre as duas builds é o **manifest de atestação `75033c41`** anexado na 1ª — metadata, **não conteúdo de filesystem**. Evidência preservada em `docs/audit-2026/RC-LOTE3-BUILD-PROVENANCE.txt`. (O manifest-list `1f7302af` não foi retido como imagem carregável após o rebuild na mesma tag; os digests ficam registrados na evidência.)

## Recon read-only de `AiActionApproval` em produção (nada modificado)

- **Contagem por status: tabela VAZIA (0 registros)** — o recurso nunca foi usado em prod.
- PENDING antigas (>24h): **0** · PENDING vencidas: **0** · EXPIRED: **0**.
- Colunas atuais = schema LOTE 2 (17 colunas); as novas (`toolName/argsHash/nonce/requestedById` + `approvedById/executingAt/failedAt`) **não existem** → sem colisão.
- `_prisma_migrations`: última aplicada `20260826000001_add_rate_limit_hit`; as **2 migrations do LOTE 3 = 0 aplicadas**.
- Enums atuais sem `CHAT_TOOL`/`EXECUTING`/`NEEDS_REVIEW`; **PostgreSQL 16.14** → `ALTER TYPE ADD VALUE` seguro.
- **Nenhuma incompatibilidade evidente.**

## Migrations de produção (via `prisma migrate deploy` one-shot, na imagem nova)

1. `20260826140000_ai02_approval_binding` — enum `CHAT_TOOL` + colunas `toolName/argsHash/nonce/requestedById` + índices + FK `requestedById→User`.
2. `20260826150000_ai02_hardening_executing` — enums `EXECUTING`/`NEEDS_REVIEW` + colunas `approvedById/executingAt/failedAt` + índice + FK `approvedById→User`.

**Validação (parte do smoke):** ambas aplicadas com sucesso (exit 0) sobre uma `AiActionApproval` recriada no **formato-prod (LOTE 2)** — colunas e valores de enum criados corretamente. Aditivas, sem reescrita de dados.

> ⚠️ **Nota importante:** `migrate deploy` a partir de banco **VAZIO** falha em `20260825000001_data004_cashsession_one_open` (`relation "CashSession" does not exist`) — a tabela `CashSession` foi criada por `db push` na feature de caixa, **sem migration de criação**. É condição **pré-existente do repositório**, **não** regressão do LOTE 3 e **não** afeta o deploy: produção já tem o schema + histórico até o LOTE 2 e aplicará **somente as 2 migrations aditivas acima**. (Corrigir a cadeia histórica é um item de dívida técnica separado, fora do escopo deste RC.)

## Cron — `expire-ai-actions` → `*/5 * * * *`

O `sweepStuckExecuting` usa threshold de **5 min** (`EXECUTING_STUCK_MINUTES`). O cron atual está em `0 * * * *` (1×/hora) — **incompatível** com TTL 10 min + threshold 5 min. **Requisito de deploy:** reagendar o crontab do manager para **`*/5 * * * *`**. Guardado por `CRON_TOKEN`, idempotente, fora do caminho crítico.

## Validação pós-deploy (SEM ação destrutiva real — a executar só após aprovação)

- app sobe (`Up`, Ready, sem restart); `/login` 200; `casaroxa.com.br` 200.
- chat IA abre; **tool read-only executa direto** (ex.: listar produtos).
- **tool destrutiva gera `PENDING`** e **NÃO executa** (resposta "AGUARDANDO_APROVACAO_HUMANA").
- `/aprovacoes-ia` mostra a proposta com descrição humana.
- outro ADMIN **não** consegue consumir approval alheia (ownership).
- approval **expirada é negada** (após TTL).
- cron `/api/cron/expire-ai-actions` responde 200 com token / 401 sem.
- `[FAXINEIRO]` + vigia ativos; resposta pública sem assinatura EtherHiding; sem 5xx.
- **NÃO** provocar cancelamento, alteração de preço/estoque, sorteio ou WhatsApp real só para smoke.

## Rollback

Reapontar o compose para a tag imutável do LOTE 2 (`release-20260826-1d196e7` / rollback tag) + `up -d app`. As colunas/enums do LOTE 3 são **aditivas** — convivem com a imagem antiga sem problema (não precisa dropar). Não restaurar `pg_dump` automaticamente.

## Findings

- **CORRIGIDO (staging, neste RC):** AI-02 (aprovação em duas etapas), AI-04 (approval engine conectado), + hardening 3.1 (TTL/EXECUTING/ownership/auditoria) e 3.2 (execution semantics por classe).
- **OPEN:** AI-03 (webhook WhatsApp), AI-05 (custo/rate-limit IA), PAY-09 (guest authz), SUPPLY-01 (MITIGATED/UNDER OBSERVATION), **OPS/DATA-MIGRATION-01** (migrations não reconstroem banco vazio — lacuna da CashSession; não afeta prod).

---

## ✅ DEPLOY EXECUTADO E VERIFICADO EM PRODUÇÃO — **2026-08-26T19:37:05Z**

Aprovado pelo Bruno (GO explícito, escopo só LOTE 3). Sequência de 16 passos, todos os gates de ABORT passaram:

| passo | resultado |
|---|---|
| 1. recon | app Up 3h saudável (LOTE 2 `ea5b5dc8`) · AiActionApproval vazia/17col · 108G livres · /login 200 |
| 2. pg_dump | `pre-deploy-lote3-20260826.dump` (375.162 B, 477 objetos) |
| 3. scp tarball | 411.966.976 B transferido |
| 4. **SHA256 no servidor** | `37caa75af760edda…f277822` — **MATCH EXATO** ✅ |
| 5. docker load | `Loaded image: …release-20260826-09dabf4` (sem build) |
| 6. **verificação** | image_id `9d0e27c2` · revision `09dabf4` · lock `08bde82c` · /app/COMMIT ok — **todos batem** ✅ |
| 7. tags imutáveis | release `09dabf4` (load) + rollback `rollback-lote2-20260826-ea5b5dc8` |
| 8. **migrate deploy** | aplicou **EXATAMENTE** `20260826140000` + `20260826150000` — "All migrations successfully applied", exit 0 ✅ |
| 9. verificação schema | 2 migrations em `_prisma_migrations` (19:36) · 7 colunas · enums CHAT_TOOL/EXECUTING/NEEDS_REVIEW · 3 índices · 2 FKs |
| 10. troca de imagem | compose → `release-20260826-09dabf4` (backup `.bak-lote3-20260826`) · `up -d app` sem build |
| 11. **health** | Status running · **Restarts=0** · revision 09dabf4 · login 200 · público 200 · Next 15.5.23 · [FAXINEIRO] ativo · Ready 278ms |
| 12. cron | `expire-ai-actions` **`*/5 * * * *`** adicionado (token em header via app.env; crontab backup) |
| 13. cron 1× autenticado | HTTP 200 `{"ok":true,"expired":0,"flagged":0}` · sem token 401 |
| 14. smoke (seguro) | `/aprovacoes-ia`→307 login (ADMIN-gated) · `/assistente`→307 · AiActionApproval 0 reg (sem efeito) |
| 15. EtherHiding | HTML público 93KB, 0 assinaturas · watchdog `*/3` ativo · nenhuma captura nova (só evidência 22/08) |
| 16. logs | **0 erros/5xx** desde 19:37:05Z |

**Rollback:** `sed` do compose para `casa-roxa-gestao:rollback-lote2-20260826-ea5b5dc8` + `docker compose up -d app`. **NÃO** restaurar banco (migrations aditivas convivem com a imagem antiga).

**Pendente de operador (não pude executar — exige login ADMIN, e inserir credenciais é proibido pelas minhas regras; a imagem de prod não tem `src/` p/ one-shot):** smoke interativo do chat — ADMIN abre `/assistente`, pede uma consulta (read-tool executa direto) e depois pede uma ação destrutiva (ex.: "cancele o pedido X") → deve responder que **aguarda aprovação em /aprovacoes-ia** e **NÃO** executar; conferir em `/aprovacoes-ia` que a proposta está **PENDING**; **NÃO aprovar** — deixar expirar (TTL 10 min) ou **Rejeitar**; confirmar no banco que a venda/preço/estoque **não** mudou. A garantia server-side está provada pelos 21 testes verdes no commit `09dabf4` deployado.
