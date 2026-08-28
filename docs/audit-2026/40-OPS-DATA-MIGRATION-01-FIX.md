# OPS/DATA-MIGRATION-01 — correção (staging, sem deploy)

**Data:** 2026-08-28 · **Escopo:** reparar a lineage de migrations para que um banco
VAZIO reconstrua com `prisma migrate deploy`, SEM editar migrations históricas já
aplicadas. **Só staging. Sem deploy. Sem RC.** Prisma 5.22.0 · Postgres 16 ·
branch `release/pay-09` (= produção `ab3915b`). Investigação prévia: `39-…-INVESTIGATION.md`.

Status entrada: `REPRODUCED / ROOT CAUSE IDENTIFIED / FIX DESIGN READY`.
Status saída: **FIX READY / VALIDADO EM STAGING** (não deployado).

Todos os testes correram em bancos **descartáveis** no Postgres de staging
(`casa-roxa-staging-pg`, porta 5544): `dmig_schema`, `dmig_migonly`, `dmig_fresh`,
`dmig_prodlike`, `dmig_drsrc`, `dmig_dr`, `reg_partial`, `reg_b1/b2/b3`. Todos
dropados ao final. Produção intocada.

---

## Step 1 — prova de que o drift está COMPLETO (além do `prisma migrate diff`)

Não bastou o `migrate diff`. Comparação estrutural via **catálogo Postgres**
(`information_schema.columns` + `pg_enum` + `pg_indexes` + `pg_constraint`) entre:
- **`dmig_schema`** = `prisma db push` do `schema.prisma` (estrutura pretendida = prod);
- **`dmig_migonly`** = `migrate deploy` com o DATA-004 pulado via `resolve` (migrations SEM os gaps).

Verificados explicitamente: tables, columns, **column types**, **nullability**,
**defaults**, PKs, unique constraints, FKs, indexes, partial indexes, enums.
Owner/ACL normalizados (irrelevantes).

**Resultado — drift = EXATAMENTE os gaps, nada além:**

| categoria | só no schema (migrations não têm → o reparo cria) | só nas migrations |
|---|---|---|
| colunas | colunas próprias de `CashSession`(12), `CashMovement`(7), `ComboAddon`(11) + `WaConversation`+6 | **VAZIO** |
| enums | `CashSessionStatus`, `CashMovementType` | **VAZIO** |
| índices/PK | os 6 das 3 tabelas | **VAZIO** |
| constraints (PK/FK) | os 9 das 3 tabelas | **VAZIO** |

Os falsos-positivos de um text-diff ingênuo de `pg_dump` (`receivedAmount`,
`openedInPdv`, `requiresKitchen`, …) **não** aparecem no compare por catálogo — estão
presentes nos dois (vieram por migration). **Nenhum gap novo** além dos 6 objetos
listados na investigação.

**Diferença que NÃO é gap** (documentada, não bloqueia): `AiActionStatus` e
`WhatsAppEvent` têm **conjunto de labels idêntico**, só a **ordem** (`enumsortorder`)
difere entre `db push` e `migrate` (artefato cosmético). Os dois têm todos os labels;
o reparo **não toca** esses enums; normalizável (mesmos labels). Não é um objeto
ausente. → seguimos para a implementação.

## Step 2 — posição da migration + justificativa (B)

**`20260813000000_repair_dbpush_objects`**. Janela válida determinada pela lineage real:
- **Lower bound:** depois de `20260730180000_ai_attendant` (cria `WaConversation`,
  alvo das 6 colunas). As FKs `User`/`Combo`/`Product` já existem desde `0_init`.
- **Upper bound:** antes de `20260825000001_data004_cashsession_one_open` (que indexa
  `CashSession`).
- **Escolha `20260813000000`:** dentro da janela, casa com o timing real do `db push`
  (caixa ~08-13, combo acréscimos ~08-14), mantendo a lineage historicamente honesta.

Verificado que todas as tabelas referenciadas por FKs de CashSession/CashMovement
(`User`), ComboAddon (`Combo`,`Product`) e as colunas de WaConversation existem nesse ponto.

## Step 3 — SQL seguro

`prisma/migrations/20260813000000_repair_dbpush_objects/migration.sql`. Contrato:
- cria **2 enums** se ausentes; se presentes, valida `labels ⊇ {esperados}` via `<@`
  (com `enumlabel::text`), senão `RAISE EXCEPTION`;
- cria **3 tabelas** (CashSession → CashMovement → ComboAddon, respeitando a FK
  CashMovement→CashSession) se ausentes; se presentes, **valida cada (coluna,tipo)**
  esperada via `information_schema.columns`, `RAISE` se ausente ou tipo divergente;
- **PK/FK/índices** via guarda por `pg_constraint`/`CREATE INDEX IF NOT EXISTS` —
  aplicados mesmo em tabela pré-existente com índice faltando, no-op se já presentes;
- adiciona as **6 colunas** de WaConversation (todas `text`) se ausentes; se presentes,
  valida `data_type='text'`, senão `RAISE`.

Sem `db push`, sem DDL destrutivo, sem DROP, sem sobrescrever. **Não** usa
`IF NOT EXISTS` de forma a aceitar estrutura incompatível em silêncio: onde o objeto
existe, valida-ou-falha. Roda na transação de migração do Prisma (sem `CONCURRENTLY`)
→ atômica. Em produção (tudo já existe): **semanticamente NO-OP**.

Bug capturado durante os testes: `text[] <@ name[]` (enumlabel é `name`) → corrigido
para `array_agg(e.enumlabel::text)`. **O fresh-install não pegou** (criou o enum, nunca
avaliou o ELSE) — só o **teste prod-like (Step 4)** revelou; justifica o teste.

## Step 4 — teste CRÍTICO: migration inserida "no meio" (out-of-order)

Throwaway `dmig_prodlike` = **réplica da produção**: estrutura completa (`db push`) +
`_prisma_migrations` com TODAS as 49 migrations atuais marcadas `applied` via
`migrate resolve --applied`, **menos** a repair. Depois `migrate deploy`:

1. **Prisma identifica a repair como pending** — `migrate status`: "Following migration
   have not yet been applied: 20260813000000_repair_dbpush_objects" (mesmo com
   `0825/0826/0827` já applied). ✔
2. **Aplica** a repair mesmo existindo migrations posteriores já aplicadas. ✔
3. **SQL roda NO-OP** (nenhum `RAISE`; objetos já existiam) — `applied_steps=1 finished=true`. ✔
4. **`_prisma_migrations` íntegra:** 50 total / 50 finished / 0 rolled-back. ✔
5. **2º `migrate deploy` → "No pending migrations to apply".** ✔
6. **Sem drift** após: `migrate diff` vs schema = "No difference". ✔

Prisma **não** recusou nem considerou a lineage inválida. **`migrate resolve` NÃO foi
usado como workaround** (só para montar o histórico do throwaway).

## Step 5 — fresh-install proof (Postgres vazio, sem `db push`, sem DDL manual)

`dmig_fresh`: só `prisma migrate deploy`.
- **`migrate deploy` exit 0** — aplica a repair e então o `DATA-004` **passa** (sem P3018). ✔
- **`migrate status`** = "Database schema is up to date!". ✔
- **`migrate diff` vs schema** = 0. ✔
- **Compare `pg_dump`/catálogo vs `dmig_schema`:** colunas e constraints idênticas; o
  **único extra em fresh** é o índice parcial `ux_cashsession_one_open` (criado pelo
  DATA-004) — que é a estrutura de prod **completa** (o `db push` nem declara esse índice
  raw-SQL). Fresh install reproduz prod integralmente. ✔
- **Seed 2×** — exit 0 nas duas; counts idênticos (User=1, Settings=1, Product=33,
  Recipe=33, Combo=16, Ingredient=66). Idempotente. ✔
- **App sobe** contra o fresh DB (`next dev`, Ready 5.8s): `/login`=200, `/cardapio`=200,
  `/`=200, sem erros de DB no log. Smoke do Prisma Client lê `cashSession`/`cashMovement`/
  `comboAddon`/`waConversation` (com as 6 colunas). ✔

## Step 6 — regressão da migration

Aplicando o `migration.sql` via `psql -v ON_ERROR_STOP=1` em estados forjados:
- **Parcialmente existente** (`reg_partial`: CashSession correta, CashMovement/ComboAddon
  dropados, 6 colunas removidas) → recria os 2 + as 6, no-op na CashSession, **exit 0**. ✔
- **Shape incompatível** → **falha clara** (psql **exit 3**, aborta — Prisma registraria
  P3018), não mascara:
  - `reg_b1` CashSession.difference `numeric→text` → `ERROR: OPS/DATA-MIGRATION-01:
    CashSession.difference tipo text <> esperado numeric`.
  - `reg_b2` WaConversation.origin `text→integer` → `ERROR: … origin existe com tipo
    integer (esperado text)`.
  - `reg_b3` enum CashSessionStatus só com `ABERTA` → `ERROR: … labels incompatíveis
    (esperado superset de ABERTA,FECHADA)`.
- **Re-aplicação** no DB já reparado → **exit 0** (idempotente).

Não suportamos drift arbitrário — mas estrutura errada **não** é aceita em silêncio.

## Step 7 — Disaster Recovery (ensaio real)

Base representativa `dmig_drsrc` = **prod atual**: estrutura completa + histórico SEM a
repair (49 applied) + dados de seed + um **canário** (`CashSession id='dr-canary'`).
- `pg_dump -Fc` (223 KB, schema+dados+`_prisma_migrations`) → **novo** Postgres vazio
  `dmig_dr` → `pg_restore`. ✔
- **Preservados:** 49 migrations (sem repair), 33 produtos, canário. ✔
- `migrate deploy` → aplica **só a repair pendente** (NO-OP); 50/50 finished, 0
  rolled-back; **nenhuma migration re-aplicada indevidamente**; drift 0. ✔
- **Dados intactos:** 33 produtos, canário `dr-canary` legível. ✔
- Seed idempotente (33→33). App smoke (Prisma Client) lê canário + colunas novas. ✔

DR **independe** da repair (o dump já traz os objetos), mas o ensaio prova que a repair
pendente aplica como NO-OP sobre um restore. Procedimento **distinto** do fresh-install.

## Step 8 — OPS/SEED-01 (finding separado, não corrigido)

Registrado em `FINDINGS.md`. `docker-entrypoint.sh`: `set -e` faz `migrate deploy`
**abortar** em falha (o P3018 do fresh-install é barulhento), **mas** o seed roda com
`|| echo "…"` → falha **engolida**, app sobe mesmo assim. **Impacto:** fresh install/DR
pode **parecer saudável** (login 200) com seed incompleto (sem admin/Settings).
Isolado desta mudança; **não corrigido** aqui.

## Step 9 — gates

| gate | resultado |
|---|---|
| tsc `--noEmit` | **0** |
| lint (`next lint`) | **No ESLint warnings or errors** |
| unit (`vitest run`) | 3 arquivos / **32** passed |
| security (`vitest.security.config`) | 19 arquivos / **142** passed |
| integration (`vitest.integration.config`) | 8 arquivos / **10** passed |
| clean-room build Node 20 | node v20.20.2 · `npm ci` exit 0 · `npm run build` exit 0 · `/404` OK (sem `<Html>`) · `CLEANROOM_BUILD_OK` |
| fresh install completo | Step 5 ✔ |
| DR restore completo | Step 7 ✔ |

Escopo da mudança = **migrations-only**: só o diretório `20260813000000_repair_dbpush_objects/`;
`package.json`/`package-lock.json` **inalterados** vs HEAD (zero delta de deps; o build de
prod não compila `prisma/migrations/*.sql`).

---

## Entrega

- **A. migration reparadora** — `prisma/migrations/20260813000000_repair_dbpush_objects/migration.sql`.
- **B. posição + justificativa** — Step 2 (entre `ai_attendant` e `DATA-004`; deps satisfeitas).
- **C. out-of-order/pending em DB prod-equivalente** — Step 4 (6 provas).
- **D. fresh install vazio → 100%** — Step 5 (deploy 0, status, diff 0, app 200).
- **E. pg_dump/catálogo comparison** — Step 1 + Step 5 (estrutura equivalente + índice DATA-004).
- **F. seed 2×** — Step 5 (idempotente).
- **G. DR restore** — Step 7 (ensaio real, dados+histórico preservados).
- **H. regressões** — Step 6 (parcial ok; incompatível falha claro; exit 3).
- **I. OPS/SEED-01** — Step 8 + FINDINGS.
- **J. riscos residuais** — abaixo.

## J. Riscos residuais

1. **Ordem de labels de enum** (`AiActionStatus`/`WhatsAppEvent`) diverge entre `db push`
   e `migrate` — cosmético, mesmos labels, não afeta a app (não há `ORDER BY` sobre esses
   enums dependendo da ordem de declaração). Fora do escopo do reparo.
2. **OPS/SEED-01** — seed silenciosamente tolerado no entrypoint (finding separado).
3. **Deploy da repair em produção** (quando aprovado): será uma migration **pending** que
   `migrate deploy` aplica como **NO-OP** (provado no prod-like/DR). Alternativa
   `migrate resolve --applied` é desnecessária — o NO-OP é seguro e preferível (deixa a
   lineage auto-consistente também nos re-provisionamentos). Recomenda-se aplicar via o
   próprio `entrypoint`/`migrate deploy` no deploy incremental, com o backup pré-deploy
   padrão.
4. **Novos objetos futuros via `db push`** reintroduziriam o problema. Mitigação (fora
   desta janela): proibir `db push` em prod; exigir migration para todo objeto novo.

---

## O que NÃO foi feito (conforme instrução)

Não editei migrations históricas. Não apaguei `_prisma_migrations`. Não rodei
`migrate reset`. Não usei `db push` como correção. Não marquei migrations como aplicadas
artificialmente em produção. **Nenhuma alteração em produção. Sem RC. Sem deploy.**
Throwaways criados e dropados.

**Entrega A–J completa. Parado antes do RC/deploy.**
