# CASA ROXA · COMMERCE UX RC2 — RC BUILD (B + D + C)

**Home + Empório + Cardápio** · **Data:** 2026-09-18 · **Branch:** `slice0-a`
**Produção:** READ ONLY neste GO — nenhum deploy, nenhuma escrita, nenhuma migration.

---

## 1. Escopo congelado

| | |
|---|---|
| Baseline em produção | `745d68e` (RC1 Slice 0+A+0.1), restarts 0 |
| **SHA funcional** | **`5edd19d`** — o código de runtime aprovado no staging |
| **RC SHA** | **`c1f170e`** = `5edd19d` + 4 testes do ciclo de vida do deep link (§5). `git diff 5edd19d..c1f170e -- src` é **vazio**: runtime idêntico ao aprovado |
| Diff vs produção | 25 arquivos (`+2764 / −568`), incluindo os 3 docs de RC |
| Worktree no build | limpa (só `prototipos/` não rastreado, que o stage runner não copia) |

**Não entrou nada incidental** (verificado no diff e dentro da imagem):

```
/encomenda Hub          = ausente (rotas: [id], combos, marmitas, page — as de hoje)
Coxa pública            = ausente (0 ocorrência no bundle público)
migration nova          = nenhuma (67 migrations, as mesmas do RC1)
preço / estoque / cupom / financeiro = intocados
protótipos / .env / dumps / docs     = fora da imagem
```

---

## 2. Canários de produção (leitura, antes do build)

```
runtime                      = 745d68e · restarts 0
encomendas após o deploy RC1 = 0
requestedCouponCode não-nulo = 0
vendas após o deploy RC1     = 0

builder natural canary          = PENDING
scheduled coupon natural canary = PENDING
```

Nenhum canário fabricado, nenhum registro alterado. Nenhuma regressão relacionada → RC2 segue.

---

## 3. Alvo de rollback (congelado)

```
ROLLBACK PRIMÁRIO DO RC2 = 745d68e
```

`745d68e` entende `OrderRequest.requestedCouponCode` e a semântica de cupom agendado, e já está
validado em produção. **`6b597c7` NÃO é rollback normal** — ele ignora a intenção de cupom e, no
momento em que existir qualquer `requestedCouponCode != NULL`, passa a ser
`NOT SEMANTICALLY SAFE` sem exceção. Ele fica como artefato histórico de emergência, sujeito à
fronteira do RC1.

Hoje `requestedCouponCode` não-nulo = 0 — mas o alvo de rollback do RC2 continua sendo `745d68e`.

---

## 4. Contrato da HOME (congelado)

Primeiro bloco comercial = **Combo Costela + Combo Frango**, e só.

```
desktop (1024) = 2 colunas   (medido: grid-template-columns com 2 faixas)
mobile 360/390/430 = empilhado, sem overflow horizontal
cards de produto na Home = 0

ausentes, como exigido:
  Marmita no primeiro bloco  ✗
  selo "Promoção" fixo       ✗
  "Praticidade pra sua semana" ✗
  CTA de WhatsApp dominante  ✗ (virou ação secundária no cartão "Falar com a gente")
```

`Settings.heroPromo*` não é mais lido pela Home — o painel que trazia o selo fixo saiu, então não
há caminho para promo velha reaparecer no hero. (Os campos continuam no admin, sem uso na Home.)

Sorteio: renderiza **apenas** com rifa aberta, e depois do primeiro bloco — sem rifa, nada é
renderizado (nenhum bloco comercial morto).

---

## 5. Contrato do deep link (§5) — ciclo de vida completo

```
URL inicial      /encomenda/combos?combo=costela        (ou ?combo=frango)
config lida      COMBO_BUILDER (passos) + catálogo real da página
efeito no draft  cria/mantém `atual` da família pedida
URL resultante   /encomenda/combos?etapa=carne          (history.replace)
família          costela | frango
1ª pergunta      "Qual o tamanho da costela?" | "Seu frango"
```

Provado (6 + 4 testes de componente e conferido no navegador):

| Cenário | Resultado |
|---|---|
| navegador limpo, sem rascunho | abre a família do link, rascunho novo com a carne mais pedida |
| **rascunho de Costela + clique em Frango** | **abre Frango** (CTA explícito vence; sem restauração silenciosa) — confirmado ao vivo |
| rascunho da mesma família | progresso preservado (não zera quem voltou) |
| rascunho velho (carne fora do catálogo) | descartado pela sanitização; deep link abre certo |
| aba anônima (localStorage bloqueado) | deep link continua funcionando |
| `?combo=` inválido / família indisponível | fica na vitrine, sem abrir nada no vazio |
| `history.replace` | o voltar do navegador sai do funil, não cai na vitrine |

---

## 6. Projeção com o catálogo REAL de produção (releitura read-only)

**Empório**

| Seção | Itens |
|---|---|
| Congelados da casa | **12** |
| Sabores de Minas (pronta entrega) | **23** |
| Casa & Churrasco | **10** |
| Outros de pronta entrega | 0 → seção não existe |
| *Minas sob encomenda* | *28 — ocultos, sem viagem aberta* |

**Cardápio**

| Seção | Conteúdo projetado |
|---|---|
| 1 Monte seu combo | 2 entradas (Costela, Frango) + 2 SKUs prontos (`Combo Costela 1kg` 119,90 · `Combo Frango` 99,90) |
| 2 Monte sua marmita | 1 entrada; dia derivado (`availableDays=SAB` × `kitchenHours`) |
| 3 Encomende seu assado | **3 produtos**: `Frango Assado Inteiro` 54,90 (FRANGO) · `Costela 500g` 39,90 · `Costela 1kg` 79,90 (COSTELA) — todos `requiresKitchen=true`, `active`, `showInMenu`, preço > 0 |
| 4 Acompanhamentos | **4 produtos**; **BEBIDAS = 0 e EXTRAS = 0** → o título permanece **"Acompanhamentos"**, sem prometer bebida |

Nenhum congelado, item de Minas ou Casa & Churrasco entra nas seções de refeição (regra é
estrutural: `requiresKitchen` + categoria, nunca nome).

**Coxa/Sobrecoxa:** existem **8 produtos** no catálogo de produção e **todos com
`showInMenu = false`** — não entram em `getPublicMenu()` por construção. Zero menção no bundle
público do artefato.

**Marmitas:** `Marmita de Costela G` e `Marmita de Frango G` seguem `active` + `showInMenu`, com
slug e página vivas; apenas saem da grade do cardápio (quem vende é o montador).

---

## 7. Minas sob encomenda — decisão congelada

```
SupplyTrip aberta = NÃO (produção hoje: 0)  → seção e itens OCULTOS
SupplyTrip aberta = SIM                      → seção volta a existir, com prazo da viagem
```

Verificado por código que o único portão é `nextTrip` (a página é `force-dynamic`, sem cache):
abrir uma viagem traz os 28 de volta na hora, sem deploy.

Não existe grade desabilitada, nem CTA indisponível, nem "fale no WhatsApp" por item. **As URLs
continuam vivas e no sitemap** (ver §9) — esconder da vitrine não apaga o produto.

---

## 8. Semântica operacional — hard gate

Impressão digital do conjunto operacional da vitrine em produção **antes** (para conferir depois
do deploy):

```
fingerprint md5(id|category|requiresKitchen|status|availableDays|preço) = b745cdc361a39547cb0637625a6fed67
itens na vitrine = 82
```

Amostra representativa (sem PII):

| id | categoria | requiresKitchen | status | dias | preço |
|---|---|---|---|---|---|
| cmoxicr7m001z… | COSTELA | true | ATIVO | — | 39,90 |
| cmsamsqul0001… | COSTELA | true | ATIVO | SAB | 28,00 |
| cmrqsjtit0010… | EMPORIO | false | ATIVO | — | 9,90 |
| cmrqtoiy90002… | EMPORIO | false | SOB_ENCOMENDA | — | 47,00 |
| cmrwlbuly0000… | CONGELADOS | false | ATIVO | — | 31,90 |
| cmtedr2nb0001… | CASA_CHURRASCO | false | ATIVO | — | 69,90 |

RC2 não escreve nada: o teste de integração `uxrc2-01` compara esses campos antes e depois de
renderizar a vitrine e exige igualdade. **RC2 muda descoberta, apresentação e navegação — não o
significado operacional.**

---

## 9. SEO — canônica, sitemap e compatibilidade

Amostra por tipo, no artefato: **slug e id respondem 200** e o acesso por id **declara a canônica
do slug**:

| Tipo | slug | id | canônica declarada |
|---|---|---|---|
| comida (Costela 1kg) | 200 | 200 | `/cardapio/produto/costela-1kg` |
| congelado | 200 | 200 | `/cardapio/produto/congelado-1` |
| Minas (pronta entrega) | 200 | 200 | `/cardapio/produto/minas-1` |
| Minas sob encomenda | 200 | 200 | `/cardapio/produto/minas-enc-1` |
| Casa & Churrasco | 200 | 200 | `/cardapio/produto/casa-churrasco-1` |
| combo SKU | 200 | 200 | `/cardapio/combo/combo-frango` |

Sitemap gerado **pelo próprio artefato**, com o catálogo projetado (51 Empório + 12 congelados +
10 C&C + refeição + 2 combos):

```
URLs                     = 82
duplicadas               = 0
/cardapio e /emporio     = presentes
produtos do Empório      = 73 (inclui os 28 sob encomenda)
Coxa (showInMenu=false)  = 0
URLs por id (sem slug)   = 4  → fallback correto para itens sem slug
```

**Tratamento dos 28 sob encomenda:** ocultos da vitrine enquanto não há viagem, **mas presentes no
sitemap e com página 200** — "escondido do merchandising" nunca virou "URL some". Projeção para
produção: 3 páginas fixas + 33 itens do cardápio + 51 do Empório = **87 URLs** (antes: 35, por id,
sem Empório).

Convergência: `card destino` = `canônica renderizada` = `URL do sitemap` — os três usam a mesma
função `publicItemPath`.

**Deep links legados** (medidos): `?familia=CONGELADOS`, `?cat=CONGELADOS`, `?familia=CASA_CHURRASCO`
e `?familia=EMPORIO` → `/emporio` (200, sem loop); `?familia=ASSADOS` permanece no `/cardapio`.

---

## 10. Consultas e vitrine (medido, não estimado)

Operações de banco por página, medidas com middleware no mesmo client dos serviços, com o catálogo
projetado (73 itens de prateleira + refeição):

| Página | Antes | Depois | Observação |
|---|---|---|---|
| Home | 11 | **11** | mesmo conjunto de serviços |
| Cardápio | 9 | **9** | troca `getEmporioMenu` (1) por um `Settings.findUnique` (1) |
| Empório | 4 | **8** | +`getPublicMenu` (4), que traz congelados e Casa & Churrasco |

Custo unitário medido: `getPublicMenu` 4 · `getSiteSettings` 2 · `getEmporioMenu` 1 ·
`listGoogleReviews` 1 · `listOpenRaffles` 1 · `getActiveSalesEvent` 1 · `listOpenSupplyTrips` 1 ·
`getPublicCommerceContext` 1.

**Sem N+1:** 73 itens no Empório com **8** operações constantes — o número não acompanha a
quantidade de cards nem de seções. `merchandising` custa **0 consultas** e é determinístico
(mesmo input → mesmo output, verificado em execução).

Itens renderizados (catálogo projetado de produção):

```
Home      = 2 entradas comerciais · 0 cards de produto · 112 KB de HTML
Cardápio  = 3 entradas + 9 cards (2 combos SKU, 3 assados, 4 acompanhamentos) · 189 KB
Empório   = 45 cards em 3 seções (12 + 23 + 10) · 437 KB
```

Antes do RC2 o cardápio renderizava 33 cards e o Empório 51 (23 + 28 sob encomenda).

---

## 11. Analytics

```
montador_click + familia + origem
  home/costela · home/frango · cardapio/costela · cardapio/frango · cardapio/marmita
```

Emitido dentro do `CommerceEntryCard` — **um elemento, um evento** (teste exige exatamente 1 por
card). `category_click` e `clique-whatsapp` seguem como antes. Nada do Slice G foi implementado.

---

## 12. Acessibilidade, mobile e fluxos

- **Ordem semântica:** Home `H1>H2>H3…`, Cardápio `H1` + 4 `H2` na ordem canônica, Empório
  `H1>H2>H3*` por seção — hierarquia real, não tamanho de fonte.
- **360 / 390 / 430 / desktop 1024:** sem overflow horizontal em nenhuma das três páginas; Home
  1 coluna no celular e 2 no desktop; Empório com 45 cards legível e navegável por âncora.
- **Âncoras do Empório** (`#congelados`, `#minas`, `#casa-churrasco`): HTML puro, sem JS —
  hash direto posiciona a seção (topo a 96 px, livre do header), **voltar** retorna ao topo e
  **avançar** volta à seção.
- 0 link sem nome acessível · 0 imagem sem `alt` · foco visível nos cards.
- *Achado pré-existente mantido fora deste RC:* links do header (36 px) e do rodapé (16 px) abaixo
  de 44 px — nenhum é componente do RC2.

**Fluxos percorridos** (navegador limpo e com rascunho): Home Costela/Frango → montador correto ·
Cardápio Costela/Frango/Marmita → montadores · Cardápio assado e combo pronto → detalhe ·
Cardápio ↔ Empório · Empório congelado / Minas / Casa & Churrasco → detalhe. Todos 200.

---

## 13. Revisão adversarial (§28)

| Tentativa de quebrar | Resultado |
|---|---|
| produto sumiu por acidente | não — só os 28 sob encomenda (decisão §7/§8, reversível abrindo viagem) e as 2 marmitas (vendidas pelo montador, URL viva) |
| semântica operacional mudou | não — fingerprint + teste de integração |
| Home manda Costela para Frango | não — testes + verificação ao vivo |
| rascunho velho sobrepõe o CTA explícito | não — provado ao vivo e por teste |
| Coxa vazou | não — 8 produtos, todos `showInMenu=false`, 0 no bundle |
| itens de Minas ocultos ficam irrecuperáveis | não — portão único é `nextTrip`, página dinâmica; URLs vivas e no sitemap |
| sitemap e canônica divergem | não — mesma função; 82 URLs, 0 duplicata |
| link antigo por id quebrou | não — 200 em todos os tipos amostrados |
| Empório ficou inutilizável de tão longo | não — 3 seções + âncoras, sem overflow em 360 |
| Cardápio ainda parece despejo de catálogo | não — 9 cards em 4 seções com entradas comerciais |
| analytics dispara duplicado | não — 1 evento por card |

**Veredito do revisor: APROVADO.**

---

## 14. Gates

| Gate | Resultado |
|---|---|
| merchandising (domínio) | 13 ✅ |
| SEO (public-urls + sitemap) | 6 + 6 ✅ |
| deep link do combo | **10** ✅ |
| entrada comercial (card) | 9 ✅ |
| kitchen-copy (dia derivado) | 6 ✅ |
| integração do merchandising | 9 ✅ |
| **unit** | **265** ✅ |
| **componentes** | **89** ✅ |
| **integração** | **568** ✅ |
| **segurança** | **189** ✅ |
| `tsc` | **0** |
| `lint` | **0** |
| `npm audit` / `--omit=dev` | **0 / 0** |
| falhas esperadas / waiver | **0 / 0** |

---

## 15. Artefato (congelado)

```
tag          = casa-roxa-gestao:release-20260918-commerce-ux-rc2-c1f170e
Image ID     = sha256:67c44667500fc7b54c8d6573fb1b60f300fcfb28fa288e67638c217694b54076
revision     = c1f170e
created      = 2026-09-18T15:55:29Z
lock-sha256  = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa
/app/COMMIT  = commit=c1f170e · lock_sha256=38d121c7… · build_date=2026-09-18T15:55:29Z

tar          = F:\tmp\casa-roxa-rc2-c1f170e.tar
tar sha256   = 97421214a26b0afd68f649d1df91505adbc6bbb0ee39489733daa31bc19ed4a7
tar bytes    = 425.940.992  (406,2 MiB)

node v20.20.2 · next 15.5.24 · react 19.0.0 · react-dom 19.0.0 ·
@prisma/client 5.22.0 · sharp 0.35.4 · js-yaml 4.3.2
```

**`lock-sha256` idêntico ao do RC1 e ao de produção** — RC2 não mexeu em nenhuma dependência.
Um build só (`npm ci` + `docker build --no-cache`); nada reconstruído depois do freeze.

### Smoke do artefato (staging)

`No pending migrations to apply` · seeds OK · `[FAXINEIRO] scrubber+rastreador ativo` ·
`Ready in 294ms` · `/` `/cardapio` `/emporio` `/encomenda` `/encomenda/combos`
`/encomenda/marmitas` `/checkout` `/sitemap.xml` **200**, `/encomendas` **307** ·
**0 erro no log**.

### Supply

```
npm audit / --omit=dev     = 0 / 0
dependências alteradas     = nenhuma
pacotes com script install = 4 (core-js, esbuild, prisma, unrs-resolver) — mesmo conjunto
EtherHiding em assets      = 0
marcadores do drainer      = só dentro do próprio detector (instrumentation.js + source map)
FAXINEIRO/RASTREADOR       = presente e ativo no boot
```

### Contaminação

```
/encomenda Hub = ausente     Coxa pública = ausente     migration nova = nenhuma (67)
protótipos = ausentes        .env/segredos = ausentes   dumps = ausentes   docs/ = fora da imagem
trabalho financeiro não relacionado = ausente
```

---

## 16. Plano de deploy (desenho — NÃO executado)

**Sem migration.** É swap de runtime puro:

```
PREPARO   scp do tar → sha256sum -c → docker load → conferir Image ID/revision/lock
          cp docker-compose.yml docker-compose.yml.bak-745d68e-<UTC>

SWAP      sed da linha 3 do compose: 745d68e → c1f170e
          docker compose up -d app → aguardar "Ready" → health 200/307, restarts 0

SMOKE     / · /cardapio · /emporio · /encomenda/combos · /encomenda/marmitas · /checkout
          + conferir a fingerprint operacional (deve seguir b745cdc3…) e as contagens
            12 congelados · 23 Minas · 10 Casa & Churrasco · 3 assados · 4 acompanhamentos

OBSERVAR  ≥10 min: restarts, 5xx, Prisma, Server Actions, erros do público

ROLLBACK  swap de volta para 745d68e (imagem já carregada no host)
          NUNCA para 6b597c7 como rollback normal
```

**Canários naturais do RC2** (observar, nunca fabricar): primeira jornada real Home → montador;
primeiro pedido real vindo do Cardápio; primeira compra de item que mudou de casa (congelado ou
Casa & Churrasco descoberto pelo Empório). Os canários do RC1 (builder e cupom agendado) seguem
independentes e pendentes.

---

## DELIVERY

```
baseline               = 745d68e (RC1 Slice 0+A+0.1) · restarts 0 · produção READ ONLY
functional SHA         = 5edd19d
RC SHA                 = c1f170e  (= 5edd19d + testes; diff de runtime vazio)
diff                   = 25 arquivos (+2764 / −568), sem nada incidental

production canaries    = builder PENDING · cupom agendado PENDING (0 encomendas, 0 cupons, 0 vendas)

Home contract          = primeiro bloco = Combo Costela + Combo Frango; 2 colunas no desktop,
                         empilhado no celular; 0 card de produto; sem Marmita, sem "Promoção",
                         sem "Praticidade pra sua semana", sem CTA de WhatsApp dominante
Home deep links        = ?combo=costela|frango → ?etapa=carne na família certa; CTA explícito
                         vence rascunho da outra família; rascunho da mesma família preservado;
                         rascunho órfão descartado; aba anônima OK; replace no histórico

Empório projection     = 12 congelados · 23 Minas pronta entrega · 10 Casa & Churrasco · 0 outros
hidden Minas behavior  = 28 sob encomenda ocultos sem viagem; voltam com viagem aberta (portão
                         único = nextTrip, página dinâmica); URLs vivas e presentes no sitemap

Cardápio projection    = 1 Monte seu combo (2 entradas + 2 SKUs) · 2 Monte sua marmita ·
                         3 Encomende seu assado (3 produtos) · 4 Acompanhamentos (4; sem bebidas
                         no catálogo → título sem "bebidas")
Coxa public            = ausente (8 produtos no banco, todos showInMenu=false; 0 no bundle)

operational semantics  = inalterada (fingerprint b745cdc361a39547cb0637625a6fed67 · 82 itens;
                         teste de integração compara campo a campo)

canonical              = /cardapio/{produto|combo}/{slug ?? id} — uma função para card, página e sitemap
sitemap                = 82 URLs no artefato com catálogo projetado · 0 duplicata · /emporio +
                         produtos do Empório (incl. 28 sob encomenda) · 0 Coxa · projeção de
                         produção = 87 URLs
ID compatibility       = slug e id 200 em comida, congelado, Minas, Minas sob encomenda, C&C e combo

query counts           = Home 11→11 · Cardápio 9→9 · Empório 4→8 (constante; sem N+1)
render counts          = Home 2 entradas/0 cards · Cardápio 3 entradas/9 cards · Empório 45 cards

analytics              = montador_click(familia, origem), 1 por card, sem duplicata; Slice G não implementado

mobile                 = 360/390/430 sem overflow; Home empilhada
desktop                = 1024 com 2 colunas no primeiro bloco

tests                  = merchandising 13 · public-urls 6 · sitemap 6 · kitchen-copy 6 ·
                         deep link 10 · commerce card 9 · integração RC2 9
integration            = 568
unit                   = 265
components             = 89
security               = 189
tsc                    = 0
lint                   = 0
audit                  = 0

Image ID               = sha256:67c44667500fc7b54c8d6573fb1b60f300fcfb28fa288e67638c217694b54076
revision               = c1f170e
lock SHA               = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa
tar SHA                = 97421214a26b0afd68f649d1df91505adbc6bbb0ee39489733daa31bc19ed4a7
tar bytes              = 425940992

EtherHiding            = 0 (só o próprio detector casa com a lista de assinaturas)
artifact contamination = 0

rollback target        = 745d68e (NUNCA 6b597c7 como rollback normal)

RC verdict             = COMMERCE UX RC2 · B + D + C = READY FOR PROD DEPLOY REVIEW
recommended next GO    = PROD DEPLOY do RC2 (swap de runtime, sem migration), com smoke da
                         fingerprint operacional e observação de 10 min
```

**PARADO aqui.** Nada deployado.
