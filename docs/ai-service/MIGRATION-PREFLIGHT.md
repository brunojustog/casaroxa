# Preflight da cadeia de migrations — antes do deploy de mídia

**Data:** 2026-09-23 · **Produção:** intocada · **Nenhuma migration executada.**

---

## A resposta curta

```
WOULD APPLY:
  69 = 20260921150000_ai_rollout_mode
  70 = 20260923120000_wa_event_media_observability
```

**`prisma migrate deploy` aplicaria as DUAS.** Não existe forma de pedir só a 70 por esse
comando — ele aplica toda migration pendente, em ordem de nome.

A suspeita do §B2 estava certa: a 69 **é** a das colunas de rollout da IA, mantida fora de
produção de propósito nas fases anteriores.

---

## Como isso foi verificado

Comparação de conjuntos, não contagem. Contar 68 contra 70 diria *quantas* faltam, não
*quais* — e não detectaria deriva (migration aplicada em produção que não existe no repo).

```
repo  70 migrations
prod  68 aplicadas

no repo, ausentes em produção   →  as 2 acima
em produção, ausentes no repo   →  NENHUMA  (deriva zero)
```

---

## Migration 69 — `20260921150000_ai_rollout_mode`

```sql
ALTER TABLE "Settings" ADD COLUMN "aiRolloutMode" TEXT;
ALTER TABLE "Settings" ADD COLUMN "aiRolloutAllowlist" TEXT;
ALTER TABLE "Settings" ADD COLUMN "aiActivationAt" TIMESTAMP(3);
```

| | |
|---|---|
| Tabela | `Settings` — **1 linha** |
| Locks / rewrite | `ADD COLUMN` nulável sem DEFAULT: metadado de catálogo, `ACCESS EXCLUSIVE` por milissegundos, **sem rewrite** |
| Código que assume | `src/server/ai/rollout.service.ts` — **só na branch** |
| Presente no runtime de produção (`5f80c60`)? | **NÃO.** O arquivo não existe naquele commit |
| Rollback | `DROP COLUMN` × 3. Nenhum dado depende delas |

**Semântica se aplicada e deixada como está:** todas as três `NULL`, e o desenho é
fail-closed — `aiRolloutMode NULL → OFF`, `aiActivationAt NULL → nada elegível`,
allowlist vazia → zero destinatários. Ou seja: **inerte**.

### Isso quebraria o runtime de produção?

Não, e verifiquei em vez de supor:

- O Prisma Client gera `SELECT` com lista **explícita** de colunas. Coluna extra no banco
  que o client não conhece é ignorada.
- O risco real seria `SELECT *` ou SQL cru sobre `Settings`. Procurei em `5f80c60`:
  existem consultas cruas no código (`tools.ts`, `audience.service`, `campaign.service`,
  `customer.service`, `marketing.service`), mas **nenhuma toca `Settings` nem
  `WaWebhookEvent`**. Conferi também que o grep funciona, para a ausência de resultado
  significar ausência de uso e não comando quebrado.

**Então é tecnicamente seguro — e ainda assim não deve ser aplicado em silêncio.** Ela foi
mantida fora de produção por decisão, não por esquecimento. Aplicá-la de carona muda o
schema de produção para uma feature que o Bruno ainda não aprovou ligar.

---

## Migration 70 — `20260923120000_wa_event_media_observability`

```sql
ALTER TABLE "WaWebhookEvent" ADD COLUMN "messageType" TEXT;
ALTER TABLE "WaWebhookEvent" ADD COLUMN "hasCaption" BOOLEAN;
ALTER TABLE "WaWebhookEvent" ADD COLUMN "ingestDisposition" TEXT;
```

| | |
|---|---|
| Tabela | `WaWebhookEvent` — **1.531 linhas** |
| Locks / rewrite | idem: metadado, sem rewrite, tempo independente do número de linhas |
| Código que assume | `wa-webhook.service.ts` + `wa-ingest.ts` — **só na branch** |
| Presente no runtime de produção? | **NÃO** |
| Rollback | `DROP COLUMN` × 3 |

Mantém todas as restrições do §B3: aditiva, nulável, sem default, sem índice, sem FK, sem
expansão de `WaEventStatus`.

### Detalhe que importa: a migration sozinha não faz nada

As colunas só passam a ser preenchidas quando o **runtime novo** for para produção. Aplicar
a 70 hoje cria três colunas que ninguém escreve. Isso é bom para a segurança do deploy e
ruim para a expectativa: **aplicar a migration não começa a coletar dado de mídia.**

Coletar exige as duas coisas — schema **e** imagem.

---

## As opções, e o que cada uma custa

### 1. `prisma migrate deploy` — aplica 69 + 70

Simples, é o caminho que o Prisma espera, deixa o histórico consistente. Aplica a 69 de
carona, e ela fica inerte (fail-closed, nenhum código de produção a lê).

**Custo:** o schema de produção passa a ter as colunas de rollout da IA antes de o Bruno
decidir que quer a IA em produção. Reversível por `DROP COLUMN`, mas é uma decisão tomada
por conveniência de ferramenta.

### 2. Aplicar só o SQL da 70 e registrar a linha em `_prisma_migrations`

Deixa a 69 pendente. Funciona — o Prisma aplica qualquer migration não aplicada,
independentemente da ordem de nome — mas cria um buraco na sequência: o próximo
`migrate deploy` aplicaria a 69 sozinha, possivelmente num momento não planejado.

**Custo:** exige SQL manual em produção e mantém uma armadilha para o futuro.

### 3. Não aplicar nada agora

**Custo:** cada semana sem a instrumentação é uma semana de mídia que não volta — o dado
descartado não é recuperável depois.

### O que eu recomendo

**Opção 1**, por um motivo específico: a 69 é fail-closed por desenho e nenhum código de
produção a lê, então o risco dela é menor que o risco operacional de manter SQL manual e um
buraco na cadeia de migrations. Mas isto é recomendação, não decisão — e o §B2 pediu
exatamente que ela não fosse aplicada em silêncio.

**Se preferir a opção 2**, o comando é SQL direto mais
`prisma migrate resolve --applied 20260923120000_wa_event_media_observability`. Eu preparo
e você aprova.

---

## O que NÃO foi feito

```
migration executada em produção   NÃO
runtime novo em produção          NÃO
coleta de mídia iniciada          NÃO
```

Produção segue em `5f80c60`, 68 migrations, zero colunas novas.
