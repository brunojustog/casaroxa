# CASA ROXA · COMMERCE UX RC2 **REV-B** — DEPLOY EM PRODUÇÃO

**Home + Empório + Cardápio + comanda da cozinha** · artefato `5db1fea` · 2026-09-18

> Documento operacional do rollout. Cada número aqui foi medido no host de produção.
> Nada foi reconstruído, nada foi inferido.

---

## 0. Por que `c1f170e` NÃO foi deployado

O GO original mandava subir o artefato congelado do RC2, `c1f170e`, sobre a base
`745d68e`. Ao ler o host **antes** de qualquer passo (17:29 UTC), produção **não estava
em `745d68e`**:

```
runtime encontrado = casa-roxa-gestao:release-20260918-cozinha-bt-ac1c419
ImageID            = sha256:d9039de9c796…
no ar desde        = 2026-09-18T17:20:53Z · restarts 0
backup deixado     = docker-compose.yml.bak-cozinha-20260918-171919Z
```

`ac1c419` — *comanda da cozinha na térmica Bluetooth (58 mm), cupom segue no caixa* —
subiu ~35 min antes deste deploy, pela branch `feat/impressora-cozinha-745`, que **não**
faz parte da linha do RC2 (`5edd19d → c1f170e → c508e87`).

Como `c1f170e` foi buildado de `745d68e`, **subir o artefato congelado teria revertido em
silêncio a impressão da cozinha**. Era exatamente isso que a instrução do Bruno
("quando for subir, coloque junto o commit ac1c419") prevenia — mas cumprir isso exige
rebuild, que o mesmo GO proibia. O GO ficou internamente contraditório, a execução parou
antes do swap e o conflito foi levado ao Bruno.

**Autorização para rebuildar: concedida pelo Bruno** (opção "Rebuildar RC2 + ac1c419"),
formalizada depois na *AMENDMENT — RC2 REV-B · PROD DEPLOY · BASELINE CHANGED: ac1c419*.
`c1f170e` fica **descartado para produção**.

---

## 1. Ancestralidade (hard gate)

```
git merge-base --is-ancestor 745d68e ac1c419   → exit 0   ✔
pai de ac1c419                                 = 745d68e  (distância: 1 commit)
diff 745d68e..ac1c419                          = 5 arquivos, TODOS de impressão
```

Logo `ac1c419` = **capacidades do RC1 em produção + a mudança de cozinha/impressão**,
sem nada perdido. E o RC combinado contém os três:

```
745d68e ⊂ 5db1fea   ·   ac1c419 ⊂ 5db1fea   ·   c1f170e ⊂ 5db1fea
```

---

## 2. Equivalência do merge (hard gate)

Não basta "mergeou sem conflito". A prova é a igualdade dos dois diffs:

```
diff(ac1c419 → 5db1fea) em src/   ==   diff(745d68e → c508e87) em src/     IDÊNTICO
overlapping files entre ac1c419 e RC2 = 0
```

Ou seja: o merge adiciona **exatamente** a contribuição do RC2 aprovado, e nada mais.

---

## 3. Paridade da impressão/comanda (portão novo)

`ac1c419` subiu **sem nenhum teste** — não havia suíte relacionada para reexecutar.
A paridade foi provada em duas frentes.

**Estrutural.** Os 5 arquivos de `ac1c419` são byte a byte idênticos no combined tree
(blob hashes conferidos um a um). O caminho de impressão importa `@/domain/monte-sua-marmita`,
que **o RC2 tocou** — então a checagem foi além do "0 arquivos em comum":

```
monte-sua-marmita.ts no RC2                  = +8 / −0  (puramente aditivo: MARMITA_PRODUTOS)
lerMontagemMarmita (a função consumida)      = sha256 idêntico entre ac1c419 e 5db1fea
auth · order-request.service · sales.service = intactos
```

**Funcional (staging).** A rota real que produção usa foi executada contra o banco de
staging, nas duas larguras. Verificação avulsa, **fora do RC** (arquivo removido depois):

```
w=42 (caixa, 80 mm)                        w=32 (cozinha, 58 mm)
== COZINHA ==                              == COZINHA ==
ENCOMENDA ER-26271                         ENCOMENDA ER-26271
p/ sáb., 19/09, 10:00                      p/ sáb., 19/09, 10:00
RETIRADA · Cliente: …                      RETIRADA · Cliente: …
------------------------------ (42)        ------------------ (32)
2x <item>  (+ continuação do nome)         2x <item>  (+ continuação)
MONTAGEM: 1) 2x Costela G / SEM MAIONESE   idem
          2) 1x Frango G  / COMPLETA       idem
OBS: Bebidas… — Obs: entregar gelado       idem, quebrado em 32 colunas
```

Linhas de item ✔ · quantidades (`2x`) ✔ · montagem com o "SEM" em destaque ✔ ·
observações ✔ · régua na largura certa ✔. E o ponto decisivo: **sem `?w=` a saída é
byte a byte igual a `w=42`**, e `w` fora da faixa 24–48 também → o cupom do caixa sai
idêntico ao de hoje. 4/4 verde.

**KITCHEN PRINTING = PARITY WITH `ac1c419`.**

---

## 4. Build

```
worktree limpa (só prototipos/ untracked, fora do build)
npm ci dentro do clean-room (Dockerfile:9)
docker build --no-cache
um build só · sem rebuild depois do freeze
```

Gates na árvore combinada:

```
tsc 0 · lint 0 · unit 265 · componentes 89 · integração 568 · segurança 189 · npm audit 0
```

Ressalva honesta: a primeira rodada da integração falhou 8 testes em
`tests/integration/opsext-02-outbox.test.ts` e passou 568/568 na rodada limpa — é o flake
pré-existente do outbox, já registrado antes deste RC, sem relação com esta mudança.

---

## 5. Identidade do artefato (hard gate)

```
tag         = casa-roxa-gestao:release-20260918-commerce-ux-rc2-cozinha-5db1fea
Image ID    = sha256:7fec1e34d6264f06bb1710961a7c4dcb25e5bfa920377ce2068b0ec50ba5eddd
revision    = 5db1fea
/app/COMMIT = commit=5db1fea · lock_sha256=38d121c7… · build_date=2026-09-18T17:39:52Z
lock SHA    = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa
tar         = F:\tmp\casa-roxa-rc2b-5db1fea.tar
tar SHA     = 21d6daf5a79770028684ef6efb3cf72ec36c1d3bbe6ac8a5d28bd269db9ca4bd
tar bytes   = 425.934.848
```

O lock é **idêntico** ao de produção → zero mudança de dependência.

Conferência no host, antes do swap — nenhuma divergência:

```
bytes 425934848                       ✔ exato
sha256sum -c                          ✔ OK
docker load                           ✔ Loaded image: …-rc2-cozinha-5db1fea
ImageID  sha256:7fec1e34d6264f06…     ✔ exato
revision 5db1fea                      ✔ exato
lock     38d121c79f5b65a6f9534f8…     ✔ exato
```

Nada foi buildado no servidor.

---

## 6. Migrations

```
migrations no RC   = 67 (as MESMAS de produção)
migration nova     = NENHUMA
git diff ac1c419 5db1fea -- prisma/   = vazio
```

O entrypoint roda `prisma migrate deploy` no boot. O que ele disse ao subir:

```
→ Aplicando migrations...
67 migrations found in prisma/migrations
No pending migrations to apply.
```

**Nenhuma migration foi executada como parte deste deploy.**

---

## 7. Fingerprint operacional — baseline novo

A fingerprint antiga (`b745cdc361a39547cb0637625a6fed67`) **não é reproduzível**: o
documento do RC registrou o valor mas não a expressão SQL que o gerou. Quatro variantes
plausíveis foram testadas em produção e nenhuma bateu. Em vez de fingir uma conferência,
o baseline foi recongelado com a expressão **explícita e reproduzível** abaixo — que
passa a ser a oficial:

```sql
select md5(string_agg(
         id || '|' || category || '|' || "requiresKitchen" || '|' || status || '|' ||
         coalesce("availableDays", '') || '|' || coalesce("salePrice"::text, ''),
         E'\n' order by id)) as fingerprint,
       count(*) as itens
from "Product"
where active and "showInMenu";
```

```
ANTES  (17:55 UTC, pré-swap)  = 2b82a701c6fab35f19288f3401fbf5b4 · 82 itens
DEPOIS (18:00 UTC, pós-swap)  = 2b82a701c6fab35f19288f3401fbf5b4 · 82 itens
```

**Idêntica.** A contagem de 82 bate com o censo da época do RC, o que corrobora que o
catálogo não andou entre o RC e o deploy.

---

## 8–10. Linha do tempo do swap (UTC, 2026-09-18)

```
17:29:00      baseline read-only — descoberta do runtime ac1c419 → STOP e consulta ao Bruno
17:39:52      BUILD_DATE do clean-room build de 5db1fea
17:52         paridade da impressão validada em staging (42 e 32 colunas)
17:54         transferência do tar (425.934.848 bytes) para /opt/casaroxa
17:55:30      hard gate de identidade + docker load
17:55:50      backup docker-compose.yml.bak-ac1c419-20260918-175550Z
17:55:50.432  SWAP — docker compose up -d app (ac1c419 → 5db1fea)
17:55:51.388  container Started
17:56:03.157  READY — https://casaroxa.com.br/ respondendo 200
```

```
swap → ready = ~13 s (container Started em ~1,0 s; primeiro 200 confirmado em ~12,7 s)
restarts     = 0
blackout     = nenhum percebido — o container anterior só sai no recreate
```

Imagem de rollback `ac1c419` (`d9039de9c796`) **confirmada carregada no host** antes do swap.

Identidade em execução:

```
casa-roxa-gestao:release-20260918-commerce-ux-rc2-cozinha-5db1fea · running · restarts=0
/app/COMMIT → commit=5db1fea · lock_sha256=38d121c7… · build_date=2026-09-18T17:39:52Z
```

---

## 11. Smoke normal do RC2

```
/                     200  0,272 s        /encomenda/marmitas   200  0,200 s
/cardapio             200  0,290 s        /checkout             200  0,193 s
/emporio              200  0,297 s        /encomendas (admin)   307
/encomenda            200  0,243 s        /sitemap.xml          87 URLs
/encomenda/combos     200  0,163 s
/encomenda/combos?combo=costela  200      ?combo=frango  200
```

```
5xx = 0 · Prisma errors = 0 · Server Action errors reais = 0 · restarts = 0
```

---

## 12. Smoke da impressão/comanda em produção (read-only)

Nenhuma venda sintética, nenhum status alterado, nenhuma impressão física disparada.

```
/api/pdv/comanda-encomenda/<id>            → 307   (com ?w=32 e ?w=42 também)
/api/pdv/comanda-texto/<id>                → 307   (com ?w=32 e ?w=42 também)
```

307 = o middleware manda pro login por falta de sessão. A rota **existe e está
protegida**; 404 ou 500 seria a regressão que estamos descartando.

Código da cozinha presente no bundle em execução:

```
localhost:9123 (caixa)  e  localhost:9124 (cozinha)  presentes em /app/.next/
inclusive no chunk de  /app/.next/server/app/(app)/encomendas/[id]/page.js
erros de runtime com "comanda|print|impress" na janela = 0
```

---

## 13. Home

```
primeiro bloco comercial = "Monte do seu jeito" → Combo Costela + Combo Frango (nessa ordem)
deep links               = /encomenda/combos?combo=costela · ?combo=frango
montador_click           = 4 ocorrências (2 cards), com a família emitida
"PROMOÇÃO" fake          = 0
"mais vendido/campeão/favorito"  = 0
Marmita como entrada primária    = 0 links para /encomenda/marmitas na Home
```

Títulos da Home, na ordem: *Casa Roxa Assados · Monte do seu jeito · Combo Costela ·
Combo Frango · Tem mais na Casa Roxa · Sorteio da Semana · Quer para outro dia? ·
Onde encontrar · Horário da cozinha · Falar com a gente*.

---

## 14. Empório

Seções presentes contra o catálogo real: **Congelados**, **Minas (pronta entrega)**,
**Casa & Churrasco**.

Sem `SupplyTrip` aberta (confirmado: *nenhuma viagem aberta*), os 28 itens
`SOB_ENCOMENDA` ficam fora da vitrine — comportamento já documentado no RC. Provado
item a item:

```
amostra "Queijo Parmesão Defumado" (slug queijo-parmesao-defumado)
  aparece em /emporio                 = 0     (oculto, como previsto)
  URL canônica                        = 200   (viva)
  presente no sitemap                 = sim
SOB_ENCOMENDA no sitemap              = 28 / 28   (nenhum sumiu)
```

Esconder da vitrine **não** apagou produto nenhum: abrir uma viagem traz os 28 de volta
na hora, sem deploy.

---

## 15. Cardápio

Títulos servidos, na ordem: *Monte seu combo · Combo Costela · Combo Frango ·
**Prefere o combo pronto?** (Combo Frango, Combo Costela 1kg) · Monte sua marmita ·
Monte a sua marmita · **Encomende seu assado** (Frango Assado Inteiro, Costela 1kg,
Costela 500g) · **Acompanhamentos** (Arroz Branco, Farofa da Casa 280g, Maionese 500g,
Mandioca Cozida com Bacon e Alho 500g) · Procurando itens para ter em casa?*

```
Coxa / Sobrecoxa no merchandising público (Home + Cardápio + Empório) = 0
no banco: 8 produtos, todos showInMenu = false — gate intacto
```

---

## 16. SEO

```
sitemap                  = 87 URLs · 0 duplicadas · /emporio presente
canonical (URL por slug) = https://casaroxa.com.br/cardapio/produto/queijo-parmesao-defumado
compatibilidade por ID   = URL antiga por id → 200, servindo a MESMA canonical (slug)
```

Redirects de família legada (case-insensitive, via `.toUpperCase()`):

```
?familia=CONGELADOS      → 307 /emporio#congelados
?familia=CASA_CHURRASCO  → 307 /emporio#casa-churrasco
?familia=EMPORIO         → 307 /emporio
?familia=casa_churrasco  → 307 /emporio#casa-churrasco   (minúsculo também)
?cat=CONGELADOS          → 307 /emporio#congelados
?cat=EMPORIO             → 307 /emporio
```

(`?familia=minas` devolve 200 e isso está certo: "minas" não é uma categoria do catálogo
— os itens mineiros são `EMPORIO`. Não há redirect a fazer.)

---

## 18. Latência (3 amostras, pós-swap)

```
            TTFB                         total
/           0,136 · 0,147 · 0,158 s      0,152 · 0,163 · 0,174 s
/cardapio   0,140 · 0,133 · 0,144 s      0,165 · 0,151 · 0,169 s
/emporio    0,140 · 0,178 · 0,140 s      0,187 · 0,215 · 0,175 s
```

O Empório — a página que mais mudou e a única que ganhou consultas (4 → 8, sem N+1) —
fica ~20–40 ms acima das outras no total, dentro da variação normal. Nada aqui vira
trabalho de otimização.

---

## 19–21. Janela de observação

Swap às 17:55:50Z · 8 amostras entre 17:58:39Z e 18:12:22Z · **16 min 32 s** de
observação contínua a partir do swap.

| UTC | estado | `/` `/cardapio` `/emporio` `?combo=` | /emporio | err · 5xx · prisma | mem · cpu | OR · cupom · Sale |
|---|---|---|---|---|---|---|
| 17:58:39 | running · restarts 0 | 200 200 200 200 | 0,178 s | 1 · 0 · 2 | 4,39% · 0,09% | 36 · 0 · 202 |
| 18:00:36 | running · restarts 0 | 200 200 200 200 | 0,180 s | 0 · 0 · 0 | 4,39% · 0,00% | 36 · 0 · 202 |
| 18:02:34 | running · restarts 0 | 200 200 200 200 | 0,289 s | 0 · 0 · 0 | 4,40% · 0,01% | 36 · 0 · 202 |
| 18:04:32 | running · restarts 0 | 200 200 200 200 | 0,204 s | 0 · 0 · 0 | 4,40% · 0,01% | 36 · 0 · 202 |
| 18:06:29 | running · restarts 0 | 200 200 200 200 | 0,188 s | 0 · 0 · 0 | 4,42% · 0,00% | 36 · 0 · 202 |
| 18:08:27 | running · restarts 0 | 200 200 200 200 | 0,178 s | 0 · 0 · 0 | 4,42% · 0,01% | 36 · 0 · 202 |
| 18:10:25 | running · restarts 0 | 200 200 200 200 | 0,181 s | 1 · 0 · 0 | 4,57% · 0,54% | 36 · 0 · 202 |
| 18:12:22 | running · restarts 0 | 200 200 200 200 | 0,180 s | 0 · 0 · 0 | 4,06% · 0,01% | 36 · 0 · 202 |

**Todo o log de erros da janela — 2 linhas, ambas a mesma:**

```
2 × [Error: The Server Reference ID did not match the expected format. Received "x".
```

É a sonda automatizada que bate num Server Action com id inválido. Existia antes do RC1,
existia antes deste deploy, e é o mesmo piso de ruído registrado no deploy do RC1.
**Erros reais do app = 0.** As 2 linhas de "prisma" da primeira amostra são a saída de
boot do `migrate deploy` (*schema loaded* / *67 migrations found*), não erros.

```
restarts      = 0 do começo ao fim
5xx           = 0
Prisma errors = 0        Server Action errors reais = 0
memória       = 4,06% – 4,57%     CPU = 0,00% – 0,54%     (sem anomalia)
erros de impressão/comanda = 0
EtherHiding   = 0 detecções (só a linha de boot do próprio vigia: "[FAXINEIRO] scrubber+rastreador ativo")
```

**Mutações de negócio = 0.** Os três contadores ficaram congelados nas 8 amostras:

```
OrderRequest        = 36    (as mesmas 3 pendentes atravessaram o deploy)
requestedCouponCode = 0     não-nulos
Sale                = 202
```

### Canários

```
RC1 · builder canary            = PENDING   (0 encomenda nova desde o deploy do RC1)
RC1 · scheduled coupon canary   = PENDING   (0 requestedCouponCode não-nulo)
RC2 · Home → builder            = não observado na janela (sem tráfego de compra)
RC2 · Cardápio → builder/order  = não observado na janela
RC2 · compra de item movido de categoria (Empório) = não observado na janela
```

Nenhum pedido foi fabricado para forçar canário. Eles continuam valendo como canários
naturais: o primeiro tráfego real adjudica, **em leitura**, antes de qualquer alteração.

---

## 22–23. Rollback

```
ÚNICO rollback normal:  5db1fea → ac1c419
```

```bash
cd /opt/casaroxa
cp docker-compose.yml.bak-ac1c419-20260918-175550Z docker-compose.yml
docker compose up -d app
```

A imagem `casa-roxa-gestao:release-20260918-cozinha-bt-ac1c419` (`d9039de9c796`) está
carregada no host. Não há migration para desfazer.

**NÃO usar `745d68e`** — removeria a mudança de cozinha/impressão que está em produção
desde 17:20Z de hoje.
**NÃO usar `6b597c7`** — além do acima, ele aprova encomenda ignorando em silêncio a
intenção de cupom do cliente (problema semântico já documentado no RC1).

Gatilhos de rollback para `ac1c419`: 5xx público · regressão de Home/Cardápio/Empório ·
deep link do builder errado · divergência da fingerprint operacional · regressão severa
de SEO · regressão do builder · regressão de impressão/comanda · restart repetido.

---

## DELIVERY

```
prod baseline            = ac1c419  (encontrado no host, não 745d68e como o GO supunha)
combined RC              = 5db1fea
ancestry                 = 745d68e é pai direto de ac1c419 (1 commit, 5 arquivos de impressão);
                           745d68e ⊂ 5db1fea · ac1c419 ⊂ 5db1fea · c1f170e ⊂ 5db1fea
RC2 diff equivalence     = diff(ac1c419→5db1fea) em src/ == diff(745d68e→c508e87) em src/ — IDÊNTICO
overlapping files        = 0

printing regression      = NENHUMA — PARITY WITH ac1c419
                           5 arquivos byte a byte idênticos; única dependência comum
                           (monte-sua-marmita.ts) mudou +8/−0 e lerMontagemMarmita tem
                           sha256 idêntico; rota real validada em staging a 42 e 32 colunas,
                           saída sem ?w= byte a byte igual a w=42

artifact                 = casa-roxa-gestao:release-20260918-commerce-ux-rc2-cozinha-5db1fea
Image ID                 = sha256:7fec1e34d6264f06bb1710961a7c4dcb25e5bfa920377ce2068b0ec50ba5eddd
revision                 = 5db1fea   (/app/COMMIT confere: commit=5db1fea)
lock SHA                 = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa (inalterado)
tar SHA                  = 21d6daf5a79770028684ef6efb3cf72ec36c1d3bbe6ac8a5d28bd269db9ca4bd
tar bytes                = 425.934.848

migrations               = 67 antes · 67 depois · nenhuma nova · "No pending migrations to apply"

fingerprint SQL          = md5(string_agg(id|category|requiresKitchen|status|availableDays|salePrice,
                             E'\n' order by id)) sobre Product where active and showInMenu  (§7)
fingerprint before       = 2b82a701c6fab35f19288f3401fbf5b4
fingerprint after        = 2b82a701c6fab35f19288f3401fbf5b4      IDÊNTICA
item count before/after  = 82 / 82

swap → ready             = ~13 s
restarts                 = 0

health                   = / /cardapio /emporio /encomenda /encomenda/combos /encomenda/marmitas
                           /checkout = 200 · /encomendas = 307
5xx                      = 0
Prisma                   = 0 erro
Server Actions           = 0 erro real (2 linhas da sonda pré-existente em 16 min)
printing runtime         = 0 erro · rotas presentes e protegidas · agentes 9123 e 9124 no bundle

Home                     = Combo Costela + Combo Frango como primeiro par comercial,
                           deep links corretos, 0 promoção fake, 0 marmita primária
Empório                  = Congelados · Minas · Casa & Churrasco; 28 SOB_ENCOMENDA ocultos
                           sem viagem, URLs vivas, 28/28 no sitemap
Cardápio                 = Monte seu combo · Prefere o combo pronto? · Monte a sua marmita ·
                           Encomende seu assado · Acompanhamentos
Coxa                     = 0 no merchandising público (8 produtos, todos showInMenu=false)

sitemap                  = 87 URLs · 0 duplicadas · /emporio presente
canonical                = slug; URL antiga por id serve a MESMA canonical; redirects
                           legados de família funcionam (inclusive minúsculo)

Home latency             = TTFB 0,136–0,158 s · total 0,152–0,174 s
Cardápio latency         = TTFB 0,133–0,144 s · total 0,151–0,169 s
Empório latency          = TTFB 0,140–0,178 s · total 0,175–0,289 s

RC1 builder canary       = PENDING
RC1 coupon canary        = PENDING
RC2 canaries             = não observados (sem tráfego de compra na janela) — nenhum fabricado

EtherHiding              = 0 detecções
observation              = 16 min 32 s · 8 amostras · todas verdes

business mutations       = 0   (OrderRequest 36→36 · coupon intent 0→0 · Sale 202→202)
rollback target          = ac1c419   (nunca 745d68e, nunca 6b597c7)

final verdict            = COMMERCE UX RC2 REV-B = PROD DEPLOYED
                           RC2 e a funcionalidade de ac1c419 ambos preservados e provados
```

**PARADO.** Hub `/encomenda` não iniciado. Coxa/Sobrecoxa não publicada.
