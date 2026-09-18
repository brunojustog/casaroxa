# CASA ROXA · COMMERCE UX RC1 — RC BUILD

**Slice 0 + Slice A + Slice 0.1** · **Data:** 2026-09-18 · **Branch:** `slice0-a`
**Produção:** INTOCADA neste GO — apenas `SELECT` e `docker inspect`. Nenhum deploy, nenhuma
migration aplicada em prod, nenhuma escrita.

---

## 1. Escopo congelado

| | |
|---|---|
| Produção hoje (baseline) | `casa-roxa-gestao:release-20260915-portas-6b597c7` · revision `6b597c7` · ImageID `sha256:eba40e1dc885…` · build 2026-09-15T14:28:29Z · restarts 0 |
| SHA funcional do RC | **`745d68e`** (HEAD de `slice0-a`) |
| Commits do RC | `064de7e` (Slice 0) · `2645122` (Slice A) · `3de1a83` (docs) · `745d68e` (Slice 0.1) |
| Arquivos alterados vs prod | 39 (`+4443 / −1159`) |
| Worktree no build | limpo (só `prototipos/` não rastreado, e fora do artefato — ver §10) |

**Fora do RC, confirmado por comando:** `git merge-base --is-ancestor 815c904 HEAD` → **não** —
a Home (`815c904`) não é ancestral do RC. Nenhum arquivo de Home/Cardápio/Empório/Hub no diff.
Nada de Coxa publicado (só a config de teste). Nenhuma mudança de catálogo, preço ou
disponibilidade. `.env*` fora do artefato (`.dockerignore`), exceto os templates versionados
`.env.example` / `.env.production.example`, que contêm apenas placeholders.

### Manifest funcional

| Item | Mudança |
|---|---|
| **P1** | campo CEP no `/encomenda` (completude no client; área de entrega continua decidida pelo servidor) |
| **P2** | copy de antecedência honesta: só aparece com `orderLeadTimeHours > 0` |
| **P3** | `OrderRequest.requestedCouponCode` + fluxo estruturado de cupom na encomenda agendada |
| **P9** | dia da marmita derivado de `availableDays` × `kitchenHours` |
| **P12** | `/encomenda` parou de carregar `CASA_CHURRASCO` (nunca era renderizado) |
| **Slice A** | `BuilderConfig` + `BuilderShell` + componentes/hooks/domínio compartilhados dos funis |

Nenhuma outra mudança visual ou comercial.

---

## 2. Auditoria da migration

`prisma/migrations/20260918140000_order_request_requested_coupon/migration.sql` — SQL efetivo
(fora comentários), **uma única instrução**:

```sql
ALTER TABLE "OrderRequest" ADD COLUMN "requestedCouponCode" TEXT;
```

Verificado no banco de staging depois de aplicada:

| Propriedade | Esperado | Medido |
|---|---|---|
| aditiva | SIM | SIM (só ADD COLUMN) |
| nullable | SIM | `is_nullable = YES` |
| default | NENHUM | `column_default` vazio · `pg_attribute.atthasdef = f` |
| FK | NENHUMA | 0 constraints |
| índice | NENHUM | 0 índices |
| backfill | NENHUM | nenhum UPDATE no arquivo |
| reescrita de tabela | NÃO | `atthasmissing = f` + sem default ⇒ metadata-only |
| passos aplicados | 1 | `_prisma_migrations.applied_steps_count = 1` |

**Duração medida (staging):** DDL puro **7,5 ms** (`\timing` no psql, ADD/DROP equivalente);
`prisma migrate deploy` 2,17 s de relógio (inclui a subida do CLI).
**Locks:** `ACCESS EXCLUSIVE` em `"OrderRequest"` durante os ~7 ms do DDL; sem reescrita,
sem lock em outras tabelas. Em prod a tabela tem 36 linhas.

---

## 3. Precheck de produção (somente leitura, 2026-09-18 13:26 UTC)

```
runtime            = casa-roxa-gestao:release-20260915-portas-6b597c7 (revision 6b597c7)
/app/COMMIT        = commit=6b597c7 · lock_sha256=38d121c7… · build_date=2026-09-15T14:28:29Z
node / next        = v20.20.2 / 15.5.24
restarts           = 0
última migration   = 20260914170000_order_request_item_list_price
requestedCouponCode= AUSENTE (0 colunas)
OrderRequest       = 36 no total · 3 PENDENTES
cupons ativos      = 31
```

As 3 encomendas pendentes de hoje foram criadas pelo runtime antigo: depois da migration elas
ficam com `requestedCouponCode = NULL` e a aprovação delas segue idêntica à de hoje.

---

## 4. Contrato P3 congelado

```
OrderRequest.requestedCouponCode  = INTENÇÃO do cliente (só o código, snapshot)
Sale.couponId / couponCode / couponDiscount = FATO financeiro aplicado
```

Os dois nunca se misturam: a encomenda guarda o que o cliente pediu; a venda guarda o que foi
concedido. Nada de desconto persistido antes da validação.

**Na criação (agendada):** código informado → validação server-side sem consumo → grava
`requestedCouponCode` em MAIÚSCULO → `Coupon.usedCount` **inalterado**. Nenhuma reserva.

**Na aprovação (uma transação só):**

```
claim atômico PENDENTE→APROVADA (DATA-003)
  → cria Sale + SaleItems
  → applyCouponInTransaction (DATA-005: claim condicional atômico)
  → grava couponId/couponCode/couponDiscount na Sale
  → attributeSaleToCampaign
```

**Cupom inválido na aprovação:** rollback da transação inteira → encomenda continua `PENDENTE`,
`saleId` nulo, `approvedAt` nulo, `usedCount` inalterado. O operador decide explicitamente
(`ignoreCoupon: true` aprova sem o cupom). **Remoção silenciosa do cupom não existe.**

**Recusa antes da aprovação:** `requestedCouponCode` permanece como histórico e o cupom continua
utilizável por outra encomenda (nada é reservado na criação).

**`notes` não é autoridade:** varredura no código do RC —

```
appendCouponIntent .......... 0 ocorrências
"[Cupom " (injeção em notes) . 0 ocorrências
parse de cupom em notes ...... 0 ocorrências
```

Histórico não foi reescrito (a ER-22814 de staging mantém a marca da fase de mitigação).

---

## 5. Fronteira de rollback (nova)

### Boundary 1 — migration aplicada, zero linhas com intenção de cupom

**Testado de verdade em staging**, com o schema migrado e o **runtime de produção real**
(imagem `revision 6b597c7`, mesmo `lock_sha256` de prod) apontando para o banco migrado:

- `prisma migrate deploy` do runtime antigo: *"66 migrations found … No pending migrations to
  apply"* → **exit 0**. A migration extra no banco (a 67ª) **não quebra** o boot do runtime antigo;
- seed boot-critical e de conteúdo: OK;
- Next `Ready in 553ms`, `[FAXINEIRO] scrubber+rastreador ativo`;
- smoke: `/` 200 · `/cardapio` 200 · `/encomenda` 200 · `/encomenda/combos` 200 ·
  `/encomenda/marmitas` 200 · `/checkout` 200 · `/emporio` 200 · `/encomendas` 307 (login).

**Conclusão:** enquanto `requestedCouponCode` não tiver nenhuma linha preenchida, o runtime
antigo é **estruturalmente compatível** e o rollback por swap de imagem é seguro.

### Boundary 2 — primeira linha com `requestedCouponCode != NULL`

Fixture controlada em staging (`rc-boundary2`, PENDENTE, cupom `RCTEST01`), servida pelo runtime
antigo:

- páginas continuam 200, inclusive a de rastreio da própria encomenda (`/encomenda/rc-boundary2`);
- a página **não menciona o cupom** — o runtime antigo não sabe que a coluna existe.

Prova de código (não foi preciso aprovar pelo runtime antigo e criar fato financeiro indesejado):

```
order-request.service.ts @6b597c7 : 0 ocorrências de "coupon/cupom"
approveOrderRequest      @6b597c7 : 0 ocorrências
schema.prisma            @6b597c7 : não tem requestedCouponCode
order-request.service.ts @RC      : 32 ocorrências
```

**Classificação: `NOT SEMANTICALLY SAFE BLIND ROLLBACK`.** Se uma encomenda com intenção de cupom
for aprovada pelo runtime antigo, a venda nasce **sem o cupom do cliente**, `usedCount` não anda,
e não há erro nenhum — o prejuízo é silencioso e recai sobre o cliente.

**Regra dura depois do Boundary 3 (primeira intenção real em produção):**

```
preservar a coluna
preservar a intenção da encomenda
usar runtime capaz (RC ou superior)
forward-fix
```

Nunca, para facilitar rollback: anular a intenção, apagar a encomenda, ler cupom de `notes`
ou aprovar pelo runtime antigo.

---

## 6. Regressão

### P1 — entrega (matriz completa)

| Caso | Resultado |
|---|---|
| retirada | cria sem CEP (teste de componente + ER-23980 em staging) |
| entrega + CEP de Jaú (17201000) | **ER-24565 criada** em staging |
| entrega + CEP de fora (01001000) | client deixa passar, **servidor recusa**: *"entregamos só em Jaú…"* |
| entrega sem CEP | envio bloqueado no client (só completude, 8 dígitos) |

Autoridade territorial permanece 100% no servidor.

### P2 — antecedência

`leadTime 0 → nenhuma copy` · `1 → "pelo menos 1 hora"` · `2 → "pelo menos 2 horas"` ·
`48 → "pelo menos 48 horas"` (unitário + componente). Em staging com o valor real de produção
(`orderLeadTimeHours = 0`): a página **não tem** nenhuma menção a antecedência nem "0h".
`kitchenCutoffHours` segue independente, comunicado pelos slots.

### P9 — dia da marmita derivado

| `availableDays` | Tela |
|---|---|
| `SAB` | "saem só no **sábado das 07:00 às 14:00**", "Escolher o **sábado** e finalizar" |
| `SAB,DOM` | "sábado … e domingo …", "Escolher o **dia** e finalizar", "já escolha o **dia**" |

Nenhum "sábado" fixo onde o dado deve mandar.

### Builder — paridade

Combo e marmita percorridos no RC em **360 / 390 / 430 / desktop**: vitrine, escolha (com selo
"Mais pedido"), avançar/voltar, **voltar do navegador** (resumo → revisão → passo anterior),
**refresh** com restauração do rascunho, revisão com o **preço de combo (R$ 119,90 em vez de
R$ 132,70 avulso)**, extras, data/hora, dados e envio. O `aside` "Seu combo" aparece nas telas de
escolha com o total correto.

Encomenda real criada pelo funil no RC (**ER-24566**): 5 linhas de produto com o desconto
distribuído pelo servidor — 72,19 + 10,84 + 6,33 + 16,17 + 14,37 = **119,90** — e
`listPriceSnapshot` preservado. Observação da cozinha idêntica ao formato de produção.

### Confiança / autoridade

O navegador escolhe; o servidor decide. O payload do funil não tem preço, desconto, total nem
validade (teste explícito), e o schema público não aceita esses campos. Preço, disponibilidade,
dia permitido, slot de cozinha, área de entrega e cupom são recomputados no servidor.

### Rascunhos

Chaves e formato **idênticos** aos de produção (`casaroxa_monte_combo_v2`,
`casaroxa_monte_marmita_v1`; `type Draft`/`Salvo` sem diff). Em staging: rascunho válido
restaurado após refresh; rascunho com produto que não existe mais descartado (comportamento de
produção). Ninguém perde combo pela metade no deploy.

### Analytics

`src/lib/analytics-events.ts` **sem nenhuma alteração** no RC. `trackLead`: 1 chamada por funil
antes e depois (combo 1→1, marmita 1→1, encomenda 1→1), no mesmo ponto (após `ok` do servidor,
antes do redirect). Nenhum evento novo (Slice G não entra neste release). Duplicados: 0.
Faltantes: 0.

---

## 7. Gates (todos numa execução, ambiente limpo)

| Gate | Resultado |
|---|---|
| targeted — cupom agendado | **16/16** ✅ |
| DATA-005 + transições + idempotência de submissão | **21/21** ✅ |
| integração completa | **559/559** ✅ (66 arquivos, 71 s) |
| unit | **238/238** ✅ |
| componentes | **70/70** ✅ |
| segurança | **189/189** ✅ |
| `tsc --noEmit` | **0** |
| `npm run lint` | **0** |
| `npm audit` | **0 vulnerabilidades** |
| `npm audit --omit=dev` | **0 vulnerabilidades** |
| falhas esperadas | **0** |
| waiver | **0** |

Nenhuma flake nesta rodada (as suítes de concorrência `opsext-02` e `data-006`, que oscilaram em
execuções anteriores do dia, passaram na íntegra aqui).

---

## 8. Plano de rollout (desenho — NÃO executado)

Host: `root@178.105.191.35` · compose `/opt/casaroxa/docker-compose.yml` (linha 3 = imagem do app)
· 97 GB livres · imagem de rollback `release-20260915-portas-6b597c7` **já carregada no host**.

```
PREPARO (sem efeito no tráfego)
  scp do tar  →  sha256sum -c  →  docker load
  cp docker-compose.yml docker-compose.yml.bak-6b597c7-<UTC>

BOUNDARY 1 — migration com o runtime ANTIGO ainda servindo
  container one-off da imagem do RC: npx prisma migrate deploy
  ALTER TABLE ... ADD COLUMN (~7 ms, ACCESS EXCLUSIVE curtíssimo, sem rewrite)
  estado esperado: requestedCouponCode existe, 0 linhas preenchidas
  (provado em staging: o runtime antigo continua bootando e servindo tudo)
  ROLLBACK aqui = nada a desfazer; a coluna é inerte

BOUNDARY 2 — swap do runtime
  sed da linha 3 do compose → imagem do RC
  docker compose up -d app  → health 200/307, restarts 0, logs sem erro
  ROLLBACK aqui = swap de volta pro 6b597c7 (carregado) — SEGURO enquanto
  nenhuma encomenda tiver intenção de cupom

BOUNDARY 3 — primeira encomenda real com requestedCouponCode != NULL
  a partir daqui: runtime antigo = NOT BLIND ROLLBACK SAFE
  rollback vira forward-fix (ver §5)
```

Observação operacional: as 3 encomendas hoje PENDENTES em produção atravessam o deploy com
`requestedCouponCode = NULL` e são aprovadas exatamente como antes.

---

## 9. Canários naturais (observação, sem pedido sintético)

**Canário do cupom agendado** — primeira encomenda real criada com cupom. Conferir só com leitura:

```
na criação:   requestedCouponCode correto e em MAIÚSCULO
              Coupon.usedCount inalterado
              notes sem marca de cupom injetada
              status PENDENTE
na aprovação: Sale.couponId / couponCode / couponDiscount corretos
              usedCount incrementado exatamente 1×
              atribuição de campanha correta, se o cupom for de campanha
se o cupom tiver vencido no meio: encomenda segue PENDENTE, sem Sale,
              usedCount inalterado — comportamento CORRETO, não forçar aprovação
```

**Canário do builder** — primeiro combo/marmita real depois do deploy:

```
uma OrderRequest (sem duplicata de submissão)
itens corretos e preço calculado pelo servidor (desconto de combo distribuído)
slot correto
um único trackLead / caminho de CAPI
```

Nenhum pedido sintético em produção. Se algo divergir, preservar a evidência e adjudicar antes
de mexer.

---

## 10. Artefato do RC (congelado)

Build limpo: worktree limpa → `npm ci` (0 vulnerabilidades) → `docker build --no-cache`.
**Um build só; nada foi reconstruído depois do freeze.**

```
tag          = casa-roxa-gestao:release-20260918-commerce-ux-rc1-slice0a-745d68e
Image ID     = sha256:4b1031703fef8cc90a3057bad75b116fbda61c19ccbf6d2ec14f0664b71ba4e2
revision     = 745d68e            (org.opencontainers.image.revision)
created      = 2026-09-18T13:40:26Z
lock-sha256  = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa
/app/COMMIT  = commit=745d68e · lock_sha256=38d121c7… · build_date=2026-09-18T13:40:26Z

tar          = F:\tmp\casa-roxa-rc1-slice0a-745d68e.tar
tar sha256   = 52703446eef0fa80d11b55ca713de860f0c1c4df969e2e96c2fad68503ab0880
tar bytes    = 425.928.192  (406,2 MiB)
formato      = OCI layout com manifest.json de compatibilidade
               (host de produção: Docker 29.5.2 — `docker load` suportado;
                foi assim que a imagem 6b597c7 em produção hoje foi carregada)

node         = v20.20.2
next         = 15.5.24
react        = 19.0.0
sharp        = 0.35.4
js-yaml      = 4.3.2
@prisma/client = 5.22.0
conteúdo     = /app/node_modules 962M · /app/.next 555M · /app/public 8,1M · /app/prisma 740K
```

**`lock-sha256` idêntico ao de produção** — este RC não mexe em nenhuma dependência.
(O `docker images` reporta 426 MB por causa do image store containerd, que conta camadas
comprimidas; o conteúdo real está nas camadas listadas por `docker history`.)

### Smoke do próprio artefato (staging)

`prisma migrate deploy` → *"67 migrations found … No pending migrations to apply"* (o banco já
estava migrado) · seeds OK · `[FAXINEIRO] scrubber+rastreador ativo` · `Ready in 293ms` ·
`/` `/cardapio` `/encomenda` `/encomenda/combos` `/encomenda/marmitas` `/checkout` `/emporio`
todos **200**, `/encomendas` **307** (login) · **0 erros no log · restarts 0**.

### Supply check

| Verificação | Resultado |
|---|---|
| `npm audit` / `--omit=dev` | 0 / 0 |
| dependências alteradas no RC | **nenhuma** (mesmo `package-lock.json` de produção) |
| pacotes com script de install | 4 — `core-js`, `esbuild`, `prisma`, `unrs-resolver` (mesmo conjunto de produção) |
| EtherHiding — `<script src="data:text/javascript…">` nos assets | **0 ocorrências** |
| EtherHiding — marcadores do drainer (`bnbchain`/`eth_call`/`0x6d4ce63c`) | **0 ocorrências reais**: os únicos arquivos que casam são `instrumentation.js` e seu source map, que são o **nosso detector** (a regex do RASTREADOR contém esses tokens por definição) |
| FAXINEIRO/RASTREADOR presentes e ativos | sim (no bundle e no boot) |

### Contaminação do artefato

| Item | No artefato? |
|---|---|
| Home `815c904` | **não** (não é ancestral do RC) |
| Cardápio / Empório / Hub redesenhados | **não** (nenhum arquivo no diff) |
| Coxa/Sobrecoxa público | **não** (só config de teste, sem rota nem produto) |
| trabalho financeiro não relacionado (#104 etc.) | **não** |
| `prototipos/` | **não** (o stage runner copia só `public`, `.next`, `node_modules`, `package.json`, `prisma`, `scripts`) |
| `.env` / segredos / dump de banco | **não** (varredura no sistema de arquivos da imagem: 0) |
| `docs/` | **não** (`.dockerignore`) |

---

## DELIVERY

```
prod baseline        = casa-roxa-gestao:release-20260915-portas-6b597c7
                       ImageID sha256:eba40e1dc885… · revision 6b597c7
                       node v20.20.2 / next 15.5.24 · restarts 0
                       schema: última migration 20260914170000_order_request_item_list_price
                       requestedCouponCode AUSENTE · OrderRequest 36 (3 PENDENTES)

functional SHA       = 745d68e
RC SHA               = 745d68e  (documentação deste RC é commit separado, não altera a imagem)
runtime diff         = 39 arquivos (+4443 / −1159); 4 commits: 064de7e, 2645122, 3de1a83, 745d68e

migration            = 20260918140000_order_request_requested_coupon (aditiva, nullable,
                       sem default/FK/índice/backfill, 1 passo)
migration SQL        = ALTER TABLE "OrderRequest" ADD COLUMN "requestedCouponCode" TEXT;
migration duration   = DDL 7,5 ms (migrate deploy 2,17 s de relógio)
migration locks      = ACCESS EXCLUSIVE em "OrderRequest" por ~7 ms, sem rewrite

old runtime before coupon row = COMPATÍVEL (provado: migrate deploy exit 0, boot OK,
                       todas as páginas 200/307)
old runtime after coupon row  = SERVE normalmente, mas IGNORA a intenção de cupom
                       (0 referências a cupom no approveOrderRequest@6b597c7)
rollback boundary    = B1 migration (rollback livre) · B2 swap de runtime (rollback por swap,
                       seguro enquanto 0 linhas de intenção) · B3 primeira intenção real
                       ⇒ NOT SEMANTICALLY SAFE BLIND ROLLBACK, forward-fix

P1                   = FIXED (matriz de entrega verde; servidor é a autoridade territorial)
P2                   = FIXED (copy só com orderLeadTimeHours > 0)
P3                   = FIXED IN STAGING (intenção estruturada + claim atômico na aprovação)
P9                   = FIXED (dia derivado de availableDays × kitchenHours)
P12                  = SUPERSEDED_BY_TARGET_IA (só higiene da query)

coupon structural model = OrderRequest.requestedCouponCode = INTENÇÃO (só código)
                          Sale.couponId/couponCode/couponDiscount = FATO
coupon concurrency   = 5 rodadas × 2 aprovações paralelas → 1 claim, 1 Sale com cupom,
                       usedCount 1, perdedora PENDENTE, 0 venda órfã
coupon idempotency   = mesma encomenda 2× e 10× simultâneas → 1 Sale, 1 uso, 1 aprovação

combo parity         = OK (360/390/430/desktop; ER-24566 com preço de combo do servidor)
marmita parity       = OK (quero/sem, quantidade, voltar do navegador, refresh)
draft compatibility  = OK (chaves e formato idênticos; rascunho válido restaura,
                       rascunho órfão é descartado)
analytics parity     = OK (analytics-events.ts sem diff; 1 trackLead por funil, 0 duplicado,
                       0 faltante, nenhum evento novo)

targeted             = 16/16
integration          = 559/559
unit                 = 238/238
components           = 70/70
security             = 189/189
tsc                  = 0
lint                 = 0
audit                = 0 (e 0 com --omit=dev)

Image ID             = sha256:4b1031703fef8cc90a3057bad75b116fbda61c19ccbf6d2ec14f0664b71ba4e2
revision             = 745d68e
lock SHA             = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa
tar SHA              = 52703446eef0fa80d11b55ca713de860f0c1c4df969e2e96c2fad68503ab0880
tar bytes            = 425928192

EtherHiding          = 0 (os únicos matches são o próprio detector FAXINEIRO/RASTREADOR)

artifact contamination = 0 (sem Home, sem redesenhos, sem Coxa pública, sem protótipos,
                       sem .env, sem segredos, sem dump)

RC verdict           = COMMERCE UX RC1 · SLICE 0 + A + 0.1 = READY FOR PROD DEPLOY REVIEW
recommended next GO  = PROD DEPLOY (two-boundary, com a migration aditiva no Boundary 1)
                       — ou SLICE B (Home) antes, se o Bruno preferir publicar tudo junto;
                       nesse caso o RC é rebuildado com a Home incorporada.
```

**PARADO aqui.** Nada deployado, Home fora, Cardápio/Empório/Hub não iniciados.
