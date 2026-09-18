# CASA ROXA · COMMERCE UX RC3-B

**Coxa/Sobrecoxa tradicional — 2 un à-la-carte + 4/6 un no montador** · staging · 2026-09-18

> Implementação em STAGING. **Produção somente leitura**: os três SKUs continuam
> `showInMenu = false` e nenhuma Coxa foi publicada. Sem migration, sem mudança de schema.

---

## 1. Baseline

```
produção   = casa-roxa-gestao:release-20260918-commerce-ux-rc3a-e0f111a
             running · restarts 0 · migrations 67 · health 200
branch     = slice0-a · HEAD = 9ca4132 (antes) · árvore limpa
canários   = RC1/RC2/RC3-A todos PENDING (0 encomendas, 0 vendas desde o RC3-A)
Coxa em prod = 0 de 8 produtos e 0 de 4 combos na vitrine
```

Sem drift.

---

## 2. Contrato de negócio (congelado no RC3-B0.1, não reaberto)

```
Coxa 2 un   preço 13,90   À LA CARTE ONLY
Coxa 4 un   preço 26,90   COMBO BUILDER   comboCents 5690
Coxa 6 un   preço 39,90   COMBO BUILDER   comboCents 6990
recheada    NOT PUBLISHED
```

Nenhum preço foi recalculado aqui.

---

## 3. A terceira família — no mesmo motor

```ts
type MscTipo = "costela" | "frango" | "coxa";
```

Nenhum `MonteSuaCoxaClient`, nenhum motor novo, nenhum funil duplicado. `BuilderShell`,
`BuilderConfig`, rascunho, agenda, dados e envio são os mesmos. O que entrou foi **dado**:

```ts
"Coxa e Sobrecoxa — 4 un.": { tipo: "coxa", comboCents: 5690, label: "4 unidades",
   padrao: { arroz: "Arroz Branco", mandioca: "Mandioca … 500g",
             farofa: "Farofa da Casa 180g", maionese: "Maionese 350g" } },
"Coxa e Sobrecoxa — 6 un.": { …, comboCents: 6990, farofa: "Farofa da Casa 280g" }
```

O SKU de **2 un não está em `MSC_CARNES`** — ele não é carne de combo.

Duas funções puras novas sustentam o resto sem espalhar regra: `familiaDoProduto(nome)` e
`carnesDaFamilia(tipo)`.

---

## 4. A separação comercial mora numa lista

```ts
COXA_BUILDER_PRODUTOS = ["Coxa e Sobrecoxa — 4 un.", "Coxa e Sobrecoxa — 6 un."]
PRODUTOS_DE_MONTADOR  = [...MARMITA_PRODUTOS, ...COXA_BUILDER_PRODUTOS]
```

O 2 un fica **fora de propósito** — é exatamente isso que o mantém como card à-la-carte.
`src/domain/montadores.ts` é a fonte única; Cardápio, `/encomenda/assados` e o Hub leem
dela.

---

## 5. Autoridade do servidor

O cliente **não tem como mandar preço**: o contrato do combo carrega só ids.

```ts
monteSeuCombo: [{ carneId: "<id>", lados: { arroz: "<id>", … } }]
```

O servidor resolve produto por id, lê `salePrice` do banco, resolve os acompanhamentos
padrão, calcula elegibilidade e desconto, distribui pelas linhas e grava os snapshots.
Provado com o banco real:

```
Coxa 4 un padrão                → 5690   (linhas somam exatamente isso)
Coxa 6 un padrão                → 6990   (5 linhas, nenhuma negativa)
payload com totalCents/comboCents injetados → IGNORADO, total continua 6990
carneId do SKU de 2 un          → recusado: "Combo indisponível"
carneId da recheada             → recusado: "Combo indisponível"
sem maionese                    → perde o combo, vira soma avulsa (6180)
mesmo submissionId duas vezes   → uma encomenda só
```

---

## 6. Contrato de detalhe — o furo que existia

Um SKU do montador é `ATIVO`, não sob encomenda. Sem tratamento, a página de detalhe dele
mostraria o botão de carrinho — ou seja, **a URL direta criaria uma segunda oferta
comercial** (comprar 4/6 un avulso) só porque a página técnica continua viva.

O resolvedor de destino passou a decidir em ordem:

```
1. produto resolvido por montador  → { rota: /encomenda/combos?combo=coxa, "Montar combo" }
2. sob encomenda                   → regra de casa comercial (RC3-A.1/A.2)
3. resto                           → compra normal
```

Verificado em staging:

```
/cardapio/produto/<coxa-4un>  →  "Montar combo"   (sem botão de carrinho)
/cardapio/produto/<coxa-6un>  →  idem
/cardapio/produto/<coxa-2un>  →  "Adicionar"      (compra normal — papel diferente)
```

Não criei parâmetro `?tamanho=`: o deep link `?combo=coxa` já abre a família com as duas
escolhas, e inventar uma gramática a mais seria superfície frágil sem ganho.

---

## 7. Rótulo de comanda

O problema, medido: em 32 colunas a cozinha lê **14 caracteres** em letra dobrada, e
`"Coxa e Sobreco"` é **idêntico** nos três SKUs — e também na recheada.

`src/domain/print-label.ts`, fonte única, sem migration e sem mexer no nome comercial:

```
Coxa e Sobrecoxa — 2 un.  →  COXA TRAD 2UN
Coxa e Sobrecoxa — 4 un.  →  COXA TRAD 4UN
Coxa e Sobrecoxa — 6 un.  →  COXA TRAD 6UN
quem não está no mapa      →  o próprio nome, como sempre
```

O 2 un entra no mapa **porque é público e chega à cozinha pelo fluxo de assados**, mesmo
não sendo do montador.

Provado nas duas rotas (`comanda-encomenda` e `comanda-texto`), em 42 e 32 colunas:
família, `TRAD` e tamanho visíveis, quantidades preservadas, nenhuma linha estourando, e
o nome comercial longo **não** vai para o papel.

---

## 8. Vitrine — provado com o banco

Com os três SKUs públicos em staging:

```
Cardápio · "Monte seu combo"      Costela · Frango · Combo Coxa e Sobrecoxa (A partir de R$ 56,90)
Cardápio · "Encomende seu assado" Coxa e Sobrecoxa — 2 un. (R$ 13,90) · Frango · Costela
                                  4 un e 6 un AUSENTES
/encomenda/assados                Coxa 2 un presente · 4 e 6 ausentes
                                  Costela, Frango e acompanhamentos intactos
ponto parceiro                    só congelados — nenhuma Coxa
Home                              só Costela e Frango (0 menção a Coxa)
Hub /encomenda                    4 portas, nenhuma quinta porta de Coxa
```

---

## 9. Recheada e combos prontos

```
recheada em / /cardapio /encomenda /encomenda/assados /encomenda/combos /emporio = 0
detalhe da recheada (showInMenu=false) = 404
4 Combo prontos antigos = sem superfície pública, não reutilizados
```

Sem placeholder, sem "em breve", sem botão desabilitado.

---

## 10. SEO

```
canonical (slug)   https://casaroxa.com.br/cardapio/produto/stg-coxa-4un
URL por id         200, servindo a MESMA canonical
sitemap            produto resolvido por montador CONTINUA no sitemap
                   (caso permanente em src/app/sitemap.xml/route.test.ts)
recheada           não publicada ⇒ não descoberta
```

---

## 11. Analytics

Reuso do que já existe — nada do Slice G:

```
montador_click · familia=coxa · origem=cardapio
3 cards de montador, 1 evento por card (nenhum evento aninhado)
```

---

## 12. Fronteiras de rollout (§38) — provadas

**Boundary 1 — runtime novo, Coxa ainda oculta.** Validado em staging antes de publicar:
com os três `showInMenu = false`, o Cardápio mostra **apenas Costela e Frango**, sem card
de Coxa vazio, sem erro. A feature fica inerte.

**Boundary 2 — publicar.** `showInMenu = true` para exatamente os três SKUs aprovados.
Foi assim que validei tudo acima.

### Rollback (§39)

```
1º  showInMenu = false nos 3 SKUs  →  remove a exposição na hora, sem tocar em pedidos
2º  se necessário: runtime RC3-B → e0f111a
```

Nunca apagar pedidos, nunca mudar preço histórico, nunca remover produto.

---

## 13. Mutação de dados

```
STAGING   showInMenu false → true nos 3 SKUs (estado anterior registrado: os quatro
          SKUs de Coxa criados com showInMenu=false, como em produção)
          nada mais foi tocado: preço, active, categoria, requiresKitchen, dias e BOM
          seguem como estavam
PRODUÇÃO  0 escritas. Os três continuam showInMenu=false; nenhuma Coxa publicada
```

---

## 14. Revisão adversarial

| tentativa | resultado |
|---|---|
| Coxa 2 un vazou para o montador | **não** — fora de `MSC_CARNES` e de `COXA_BUILDER_PRODUTOS` |
| Coxa 4/6 duplicados como cards de assado | **não** — `resolvidosPorMontador`, provado com o banco |
| detalhe de 4/6 permite compra avulsa | **era verdade — corrigido**; CTA vira "Montar combo" |
| recheada vazou | **não** — 0 em toda superfície pública, detalhe 404 |
| combo pronto antigo vazou | **não** |
| cliente forja 56,90/69,90 | **não** — o contrato só carrega ids; campo injetado é ignorado |
| tirar acompanhamento mantém preço de combo | **não** — perde elegibilidade, vira avulso |
| rascunho de Costela sobrepõe o CTA de Coxa | **não** |
| ponto parceiro recebe Coxa | **não** |
| Home ganha card de Coxa | **não** |
| comanda diz só "Coxa e Sobreco…" | **não** — `COXA TRAD 4UN` |
| mutação de staging chegou à produção | **não** — 0/8 e 0/4 em produção |

Um achado real durante a validação visual, corrigido antes de fechar: a página de detalhe
de um SKU do montador exibia *"Este item é preparado sob encomenda. Faça seu pedido com
antecedência…"*. O parágrafo é de **sob encomenda**, e o item não é — a condição foi
apertada para exigir as duas coisas, com teste.

---

## 15. Gates

```
alvo do RC3-B
  monte-seu-combo (unit)        16 ✔   (Coxa: preço, remoção, troca, distribuição)
  montadores + rótulo (unit)    15 ✔
  monte-combo-coxa (comp)       12 ✔
  sob-encomenda-routing (comp)  16 ✔
  uxrc3b-01-coxa (integração)   16 ✔
  print-01-comanda (integração) 26 ✔   (3 casos novos de rótulo)
  sitemap (unit)                 7 ✔

suítes completas
  unit         359 ✔ (32 arquivos)
  componentes  146 ✔ (17 arquivos)
  integração   633 ✔ (72 arquivos)
  segurança    189 ✔ (22 arquivos)
  tsc 0 · lint 0 · npm audit 0 e 0 · expected failures 0 · waiver 0
```

Nota honesta: numa rodada, `data-001` e `data-007` falharam por **dado residual de
staging** — o seed recria `Combo`/`ComboItem` e o FK bloqueia o `clearAll` desses testes.
É condição conhecida, não causada por este RC; limpei as 56 linhas de `Combo` e as 16 de
`ComboItem` do staging e a suíte fechou 633/633.

---

## 16. Validação visual

```
360 px   sem overflow horizontal · 3 cards de montador empilhados (328 px de largura)
         funil da Coxa legível: "Quantas unidades?", 4 un e 6 un, total fixo no rodapé
desktop  3 famílias lado a lado, sem quebra
```

Observação, não regressão: no passo 1 o total fixo mostra **R$ 79,70** (soma de tabela) e
o desconto só materializa na revisão (**R$ 79,70 − 22,80 = R$ 56,90**). É o comportamento
que já existia para Costela e Frango; na Coxa ele fica mais visível porque o desconto é
maior. Conecta com a pergunta em aberto do Bruno sobre mostrar o desconto enquanto soma.

---

## DELIVERY

```
baseline                 = prod e0f111a · restarts 0 · canários PENDING · sem drift
prod Coxa visibility     = 0 de 8 produtos e 0 de 4 combos (INALTERADO)

Coxa family              = terceira família do MESMO montador (MscTipo += "coxa")
builder choices          = 4 un · 6 un
standalone choice        = 2 un

4un product price        = R$ 26,90      4un combo price = R$ 56,90 (5690)
6un product price        = R$ 39,90      6un combo price = R$ 69,90 (6990)

builder server authority = o payload só carrega ids; preço, desconto e linhas são do
                           servidor; campo de valor injetado é ignorado; carne inválida
                           (2 un ou recheada) é recusada

deep link                = /encomenda/combos?combo=coxa abre a família com 4 e 6 un;
                           valor desconhecido não abre o funil no vazio
draft isolation          = CTA explícito vence rascunho de outra família; entrar pela Coxa
                           não traz Costela/Frango e vice-versa; rascunho com id morto não
                           quebra a tela

Cardápio Coxa entry      = "Combo Coxa e Sobrecoxa · A partir de R$ 56,90", foto do próprio
                           SKU, copy factual (sem "mais vendido", "promoção" ou "campeão")
Cardápio 2un             = card à-la-carte em "Encomende seu assado"
Cardápio 4un/6un         = ausentes da lista à-la-carte (resolvidos pelo montador)

/encomenda/assados 2un   = presente      4un/6un = ausentes

direct detail 2un        = compra normal ("Adicionar")
direct detail 4un/6un    = "Montar combo" → /encomenda/combos?combo=coxa
                           (e sem o texto de sob encomenda — achado corrigido)

ready-made combos        = os 4 seguem ativos como dado, sem superfície pública
stuffed Coxa             = 0 em toda superfície pública · detalhe 404 · sem placeholder

print 2un/4un/6un        = COXA TRAD 2UN / 4UN / 6UN em w=42 e w=32, família + variante +
                           tamanho no primeiro segmento, sem overflow, quantidade intacta

PONTO                    = só congelados; nenhuma Coxa
Home                     = só Costela e Frango; 0 card de Coxa
Hub                      = 4 portas; nenhuma quinta porta

staging showInMenu mutations = 3 (Coxa 2/4/6 false → true), estado anterior registrado
production mutations     = 0

targeted                 = 16 + 15 + 12 + 16 + 16 + 26 + 7 — todos verdes
unit                     = 359 ✔ (32 arquivos)
components               = 146 ✔ (17 arquivos)
integration              = 633 ✔ (72 arquivos)
security                 = 189 ✔ (22 arquivos)
tsc = 0 · lint = 0 · audit = 0 e 0

future boundary 1        = runtime novo com Coxa oculta → Cardápio mostra só Costela e
                           Frango, sem card vazio (VALIDADO em staging)
future boundary 2        = showInMenu=true nos 3 SKUs aprovados → Coxa fica pública
rollback                 = 1º showInMenu=false nos 3 · 2º runtime → e0f111a

reviewer verdict         = 12 tentativas de quebrar; 1 achado real (texto de sob encomenda
                           no detalhe do SKU de montador) corrigido antes de fechar
final verdict            = COMMERCE UX RC3-B = READY FOR PROD RC BUILD
recommended next GO      = "COMMERCE UX RC3-B · PROD RC BUILD"
```

**PARADO.** RC não buildado. Nada deployado. Coxa não publicada em produção.
