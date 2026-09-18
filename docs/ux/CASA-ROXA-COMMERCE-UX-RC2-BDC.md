# CASA ROXA · COMMERCE UX RC2 — HOME + EMPÓRIO + CARDÁPIO (B + D + C)

**Data:** 2026-09-18 · **Branch:** `slice0-a` · **Produção:** READ ONLY neste GO
**Runtime em produção:** `745d68e` (RC1 Slice 0+A+0.1), restarts 0 — **nada deployado aqui**

> A pergunta do site deixa de ser "qual dos dezenas de produtos você quer?" e passa a ser
> **"como você quer resolver sua refeição?"**. Home vende os dois montadores, Cardápio é
> refeição, Empório é tudo que se leva para casa.

---

## 1. Baseline e canários (produção, somente leitura)

```
runtime            = casa-roxa-gestao:release-20260918-commerce-ux-rc1-slice0a-745d68e
restarts           = 0
encomendas criadas depois do deploy = 0
requestedCouponCode não-nulo        = 0
vendas criadas depois do deploy      = 0
⇒ canário natural do BUILDER  = PENDENTE
⇒ canário natural do CUPOM    = PENDENTE   (nada fabricado, nada modificado)

SupplyTrip aberta = NENHUMA
```

**Censo do catálogo em produção (vitrine = `active` + `showInMenu` + preço > 0):**

| Categoria | Vitrine | Ativos | `requiresKitchen` |
|---|---|---|---|
| EMPORIO | 51 (23 pronta entrega + 28 sob encomenda) | 113 | false |
| CONGELADOS | 12 | 45 | false |
| CASA_CHURRASCO | 10 | 13 | false |
| ACOMPANHAMENTOS | 4 | 14 | true |
| COSTELA | 3 | 5 | true |
| FRANGO | 2 | 7 | true |
| SUINOS / EXTRAS / BEBIDAS | 0 | 9 / 13 / 13 | — |
| Combos (SKU) | 2 (`Combo Costela 1kg` 119,90 · `Combo Frango` 99,90) | 22 | true |

O `requiresKitchen` já separava **refeição (true)** de **prateleira (false)** — virou o
discriminador estrutural do merchandising, sem inventar campo novo.

### Reuso do commit `815c904` (Home antiga)

Comparado item a item, **não foi cherry-pick**:

| Do `815c904` | Decisão |
|---|---|
| ideia do deep link `?combo=` | **reusada** — mas reimplementada no motor novo (o código antigo era do client pré-Slice A) |
| cards de montador na Home | ideia reusada; virou `CommerceEntryCard` compartilhado |
| **marmita como terceiro card principal** | **descartado** (§2: primeira dupla é só Costela + Frango) |
| **"só aos sábados" escrito na mão** | **descartado** (é o P9; dia vem do dado) |
| hero com CTAs concorrentes | **descartado** (§3) |
| rótulo "Hoje — Sexta, 18/09" nos funis | **fora de escopo** deste GO; segue disponível para um slice futuro |

---

## 2. Arquitetura de consulta (§36/§37)

Nada de merchandising espalhado em `WHERE` de Prisma pela UI. As páginas continuam chamando
os **mesmos serviços de sempre** e um domínio PURO reagrupa o resultado:

```
src/domain/merchandising.ts   (0 Prisma, 0 consulta)
  cardapioMerchandising(menu, nomesDeMontador)
    → { combosProntos, assados, acompanhamentos, movidosParaEmporio, resolvidosPorMontador }
  emporioMerchandising(menu, emporio)
    → { congelados, minasProntaEntrega, casaChurrasco, outrosProntaEntrega, minasSobEncomenda }
  tituloAcompanhamentos(itens)   // só cita "bebidas" se houver bebida
```

Consultas por página (antes → depois):

| Página | Antes | Depois |
|---|---|---|
| Home | 7 chamadas de serviço | **7** (mesmas; `getEmporioMenu` agora alimenta os atalhos) |
| Cardápio | 5 (incl. `getEmporioMenu`) | **5** (troca `getEmporioMenu` por um `Settings.findUnique` enxuto p/ o dia da marmita) |
| Empório | 3 | **4** (+`getPublicMenu`, que traz congelados e Casa & Churrasco) |

Sem N+1 e sem uma consulta por seção: as seções são fatias em memória do mesmo resultado.

---

## 3. HOME (Slice B)

**Antes:** hero com dois títulos alternativos ("Assados fresquinhos" / "Praticidade pra sua
semana"), parágrafo longo, três CTAs concorrentes (Ver assados · Encomendar · WhatsApp),
painel de promo com selo **"Promoção"** fixo, e só então 4 cards de família.

**Depois:**

```
1. faixa de apresentação enxuta   (status da cozinha em chip secundário + nome + slogan)
2. PRIMEIRO BLOCO COMERCIAL       ← Combo Costela | Combo Frango  (2 cards grandes)
3. pré-venda (só se houver)
4. "Tem mais na Casa Roxa"        ← até 4 atalhos pequenos (Cardápio, Empório, Congelados, C&C)
5. sorteio (só se houver rifa aberta)
6. "Quer para outro dia?" → /encomenda
7. avaliações do Google + info prática (onde, horário, falar com a gente)
```

- **Desktop:** os dois cards lado a lado (`grid md:grid-cols-2`, medido: 2 colunas em 1024px).
  **Mobile:** empilhados (medido: 1 coluna em 360/390/430, sem overflow horizontal).
- **Marmita não é card principal** (verificado no DOM: só `costela` e `frango` no primeiro bloco).
- **Sem "Praticidade pra sua semana", sem selo "Promoção"** (o painel de promo do hero saiu;
  `Settings.heroPromo*` deixa de ser usado pela Home — hoje ele já apontava para o próprio
  montador, virou redundante. Nada foi apagado no admin).
- Status operacional continua vindo de `getPublicCommerceContext()` (cardapioClosed + horários),
  agora como chip discreto; o selo "Dá tempo de pedir pra hoje" só aparece com a cozinha ABERTA.
- Preço do card é derivado do catálogo real: `MSC_CARNES.comboCents` **filtrado pelas carnes que
  existem na vitrine** — se a costela de 500 g sumir, o "a partir de" sobe sozinho.

---

## 4. EMPÓRIO (Slice D)

```
Para levar para casa
  atalhos das seções (só as que existem)
  1. Congelados da casa
  2. Sabores de Minas            (pronta entrega)
  3. Casa & Churrasco
  4. Outros de pronta entrega    (hoje vazio → seção não existe)
  [ Sob encomenda de Minas ]     ← só com viagem aberta
  [ bloco da viagem a Minas ]    ← só com viagem aberta
  ponte: "Procurando refeição pronta? Ver o cardápio"
```

- **Merchandising ≠ operação (§11):** teste de integração prova que `category`,
  `requiresKitchen`, `status` e `availableDays` do congelado continuam **idênticos** depois de
  renderizar a vitrine. Nada virou `EMPORIO`, nenhuma regra de data/parceiro mudou.
- **Seção vazia não existe** (§16): nada de "0 produtos" nem carrossel vazio.
- **Sem viagem aberta não há CTA morto** (§15): o bloco da viagem some. No lugar, se o grupo do
  WhatsApp estiver configurado, aparece um convite real ("ser avisado da próxima viagem").

⚠️ **Impacto de descoberta a registrar:** hoje, sem `SupplyTrip` aberta, os **28 itens
`SOB_ENCOMENDA` do Empório saem da vitrine**. Foi a decisão do §15 (não mostrar o que não dá
para comprar): eles não podem ser encomendados hoje, já que o único caminho é a viagem. As URLs
continuam vivas e eles voltam sozinhos assim que uma viagem for aberta. **Se o Bruno preferir
mantê-los visíveis com aviso, é uma linha de configuração — está fora do que este GO decidiu.**

---

## 5. CARDÁPIO (Slice C)

```
H1 Cardápio — "Como você quer resolver sua refeição?"
H2 1. Monte seu combo        → 2 cards (Costela, Frango) + "Prefere o combo pronto?" (SKUs)
H2 2. Monte sua marmita      → 1 card, dia derivado do dado
H2 3. Encomende seu assado   → frango/costela/suínos à la carte
H2 4. Acompanhamentos        → título vira "Acompanhamentos e bebidas" só se houver bebida
     sorteio (se houver) · ponte para o Empório
```

- **Coxa/Sobrecoxa não aparece** — nem card desabilitado, nem "em breve" (verificado por grep
  nas três páginas novas: zero menção).
- **Combos prontos preservados:** os 2 SKUs (`Combo Costela 1kg`, `Combo Frango`) continuam na
  vitrine, agora dentro da seção 1 como "prefere o combo pronto?" — não sumiram nem viraram
  duplicata do montador.
- **Marmita:** os SKUs `Marmita de Costela G/Frango G` saem da grade (quem vende é o montador),
  **com URL e dados intactos** (§20). A lista vem de `MARMITA_PRODUTOS`, a mesma constante que a
  página `/encomenda/marmitas` usa — uma fonte só.
- **Disponibilidade da marmita** vem de `availableDays ∩ kitchenHours` (`diasDisponiveis`), com
  frase factual ("Sai sábado"). Zero dia escrito na mão.
- **Congelados / Casa & Churrasco / Empório saíram da descoberta** e ganharam uma ponte no fim.

---

## 6. Deep links, SEO e compatibilidade

| Item | Antes | Depois |
|---|---|---|
| `/cardapio?familia=CONGELADOS` | abria a aba no cardápio | **redireciona** para `/emporio#congelados` |
| `/cardapio?familia=CASA_CHURRASCO` | idem | **redireciona** para `/emporio#casa-churrasco` |
| `/cardapio?familia=EMPORIO` | link para /emporio | **redireciona** para `/emporio` |
| `/cardapio?cat=CONGELADOS` (legado) | aba | **redireciona** (mesma ponte) |
| `/cardapio?familia=ASSADOS` | aba | **fica no cardápio** (sem loop) |
| `/cardapio/produto/<slug>` e `<id>` | ambos 200, sem canônica | **ambos 200**, canônica declarada |
| canonical | não existia | **`/cardapio/{produto\|combo}/{slug ?? id}`** — uma função (`publicItemPath`) usada por card, sitemap e página |
| sitemap | URLs por **id**, sem `/emporio`, sem produtos do Empório | **URLs canônicas**, `+/emporio`, **+produtos do Empório**, sem duplicata |

Isso fecha o **P5** (sitemap por id × links por slug) que estava aberto desde o RC1.

---

## 7. Analytics (§38)

Reuso do primitivo que já existe (atributos `data-umami-event`), **sem implementar o Slice G**:

```
montador_click + familia(costela|frango|marmita) + origem(home|cardapio)   ← evento novo, um só
category_click + familia(...)                                             ← já existia
clique-whatsapp + origem(...)                                             ← já existia
```

O evento é emitido **dentro do `CommerceEntryCard`**, uma vez por card (teste garante
`length === 1`), então Home Costela / Home Frango / Cardápio Costela / Cardápio Frango /
Cardápio Marmita são distinguíveis sem disparo duplicado.

---

## 8. Métricas de vitrine (§36)

Itens renderizados por página, projetando o catálogo de produção:

| Página | Antes | Depois |
|---|---|---|
| Home | 4 cards de família (+ painel de promo) | **2 cards grandes + até 4 atalhos**, 0 card de produto |
| Cardápio | **33 cards** (31 produtos + 2 combos) | **3 entradas + 11 cards** (2 combos SKU, 5 assados, 4 acompanhamentos) — **−67%** |
| Empório | 51 cards | **45 cards** em 3 seções (23 Minas + 12 congelados + 10 C&C); 28 sob encomenda só com viagem |

Medições no staging (catálogo de 16 produtos + 2 combos): Home 112 KB / 2 entradas / 0 produtos ·
Cardápio 189 KB / 3 entradas / 9 produtos · Empório 128 KB / 6 produtos. Nenhum componente
client novo: `CommerceEntryCard` é server component (JS do cliente não cresce).

---

## 9. Testes

| Suíte | O que cobre | Resultado |
|---|---|---|
| `src/domain/merchandising.test.ts` | seções do cardápio e do empório, marmita dobrada no montador, congelados/C&C fora do cardápio, nada se perde, prateleira x cozinha | **13** ✅ |
| `src/domain/public-urls.test.ts` | canônica por slug, fallback por id, sitemap = detalhe, sem colisão | **6** ✅ |
| `src/domain/kitchen-copy.test.ts` | dia derivado (`availableDays ∩ kitchenHours`), aviso factual, "liberou domingo → some o sábado" | **6** ✅ |
| `src/app/sitemap.xml/route.test.ts` | canônica no sitemap, `/emporio`, produtos do Empório, zero duplicata, domínio errado → vazio | **6** ✅ |
| `tests/components/commerce-entry-card.test.tsx` | destino, 1 evento com familia+origem, sem selo falso, alt, heading | **9** ✅ |
| `tests/components/monte-combo-deeplink.test.tsx` | `?combo=costela/frango` abre a família certa, `replace`, valor inválido, família indisponível | **6** ✅ |
| `tests/integration/uxrc2-01-merchandising.test.ts` | fiação banco→vitrine, **operação inalterada**, descoberta preservada, URLs vivas | **9** ✅ |

**Gates:** unit **265** · componentes **85** · integração **568** · segurança **189** ·
`tsc` **0** · `lint` **0** · `audit` **0** · falhas esperadas **0** · waiver **0**.

---

## 10. Validação visual e fluxos (staging)

Larguras **360 / 390 / 430 / desktop (1024)** — sem overflow horizontal em nenhuma página;
Home com 1 coluna no celular e **2 colunas no desktop**; hierarquia de seções preservada.

Fluxos percorridos (todos 200, destino correto):

```
Home Costela   → /encomenda/combos?etapa=carne  ("Qual o tamanho da costela?", rascunho = costela 1kg)
Home Frango    → /encomenda/combos?combo=frango
Cardápio Costela / Frango / Marmita → montadores certos (origem=cardapio)
Cardápio assado / combo SKU         → página de detalhe
Cardápio → Empório · Empório → Cardápio (pontes nos dois sentidos)
Empório congelado / Casa & Churrasco → página de detalhe
deep links legados (?familia=, ?cat=) → /emporio, sem loop
```

**Acessibilidade:** ordem semântica H1 → H2 → H3 correta nas três páginas; 0 link sem nome
acessível; 0 imagem sem `alt`; foco visível nos cards. *Observação pré-existente (não do RC2):*
os links do header (36 px) e do rodapé (16 px) ficam abaixo de 44 px de altura — nenhum deles é
componente deste slice.

---

## 11. Revisão adversarial (§50)

| Pergunta | Resposta |
|---|---|
| Algum produto ficou indescobrível? | **Sim, com decisão registrada:** 28 itens `SOB_ENCOMENDA` do Empório enquanto não houver viagem (§15) — URLs vivas, voltam com a viagem. As 2 marmitas saem da grade mas são vendidas pelo montador, com URL viva. O resto todo continua alcançável. |
| Congelados mudaram semântica de fulfillment? | Não — provado por teste de integração (campos idênticos depois de renderizar). |
| Casa & Churrasco sumiu? | Não — seção própria no Empório + atalho na Home + deep link legado. |
| Empório ficou gigante/confuso? | 45 itens em 3 seções com navegação por âncora; seção vazia não renderiza. |
| Home virou catálogo? | Não — 0 card de produto; 2 cards grandes + no máximo 4 atalhos. |
| Marmita virou card principal da Home? | Não — verificado no DOM e por teste. |
| Coxa vazou? | Não — zero menção nas páginas públicas. |
| Canônica quebrou link antigo? | Não — `/produto/<id>` continua 200; a canônica aponta para o slug. |
| Sitemap duplicou produto? | Não — dedup por URL + teste. |
| Deep link do builder abre família errada? | Não — 6 testes + verificação no navegador. |
| Alegação comercial falsa? | Não — o selo "Promoção" fixo foi removido; "Mais pedido" do card de produto vem de venda real (top 3 em 30 dias). |
| Analytics dispara duplicado? | Não — 1 evento por card, emitido no componente compartilhado. |

**Veredito do revisor: APROVADO.**

---

## DELIVERY

```
baseline runtime       = 745d68e (RC1 Slice 0+A+0.1), restarts 0, produção READ ONLY

natural builder canary = PENDENTE (0 encomendas desde o deploy)
natural coupon canary  = PENDENTE (0 intenções de cupom)

HOME
first block            = Combo Costela + Combo Frango (2 cards grandes; desktop lado a lado, mobile empilhados)
Costela CTA            = /encomenda/combos?combo=costela  → abre na escolha da costela
Frango CTA             = /encomenda/combos?combo=frango   → abre na escolha do frango
Marmita primary card   = NÃO (nem no primeiro bloco, nem como terceiro card)
campaign behavior      = sorteio só com rifa aberta e fora do primeiro bloco; promo fixa "Promoção" removida

EMPÓRIO
Congelados             = seção própria (12 em produção)
Minas pronta entrega   = seção própria (23)
Casa & Churrasco       = seção própria (10)
SupplyTrip behavior    = sem viagem → bloco e itens sob encomenda escondidos, sem CTA morto;
                         com viagem → seção + CTA "Encomendar de Minas"
fulfillment semantics changed = NÃO (provado por teste de integração)

CARDÁPIO
section 1              = Monte seu combo (Costela, Frango) + "Prefere o combo pronto?" (2 SKUs)
section 2              = Monte sua marmita (dia derivado de availableDays × kitchenHours)
section 3              = Encomende seu assado (frango/costela/suínos à la carte)
section 4              = Acompanhamentos (vira "e bebidas" só se houver bebida)

Coxa public            = NÃO publicada (zero menção)

product discovery regression = 28 itens sob encomenda do Empório ocultos enquanto não há viagem
                         (decisão §15, reversível); 2 marmitas saem da grade mas são vendidas
                         pelo montador. Nenhuma outra perda.

canonical              = /cardapio/{produto|combo}/{slug ?? id}, uma função compartilhada
sitemap                = canônicas + /emporio + produtos do Empório, sem duplicata
old ID links           = continuam 200 (apenas declaram a canônica)

query count before/after   = Home 7→7 · Cardápio 5→5 · Empório 3→4 (sem N+1, sem consulta por seção)
rendered items before/after = Cardápio 33→11 (−67%) · Empório 51→45 em 3 seções · Home 4 famílias→2 cards

analytics              = montador_click(familia, origem) + category_click + clique-whatsapp;
                         1 disparo por card, sem duplicata, sem Slice G

mobile 360             = OK (1 coluna, sem overflow)
mobile 390             = OK
mobile 430             = OK
desktop                = OK (2 colunas no primeiro bloco)

Home tests             = DOM verificado + CommerceEntryCard 9
Empório tests          = domínio 13 + integração 9 (seções, vazio, viagem, operação intacta)
Cardápio tests         = domínio 13 + integração 9 (ordem, sem congelados/C&C, sem Coxa, ponte)
SEO tests              = public-urls 6 + sitemap 6
builder regression     = deep link 6 + motor 10 + marmita 6 + encomenda 8 (componentes 85 no total)
integration            = 568
unit                   = 265
components             = 85
security               = 189
tsc                    = 0
lint                   = 0
audit                  = 0

production mutations   = 0

reviewer verdict       = APROVADO

final verdict          = COMMERCE UX RC2 · B + D + C = READY FOR PROD RC BUILD
recommended next GO    = RC BUILD do RC2 (B+D+C juntos, como o GO exige) — sem migration,
                         só código; depois deploy two-boundary simples (swap de runtime).
```

**PARADO aqui.** `/encomenda` não virou hub, Coxa/Sobrecoxa não foi publicada, nada foi deployado.
