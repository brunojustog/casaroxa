# CASA ROXA · COMMERCE UX RC3-B0

**Coxa tradicional — congelamento de negócio e preço** · 2026-09-18 · runtime `e0f111a`

> Análise somente leitura. Nada implementado, nada publicado, nenhum preço alterado.
> Produção foi lida, nunca escrita.

---

## 1. Baseline de produção

```
runtime   = casa-roxa-gestao:release-20260918-commerce-ux-rc3a-e0f111a
/app/COMMIT = commit=e0f111a · running · restarts 0
health    = / /cardapio /emporio /encomenda /encomenda/assados /encomenda/combos = 200
```

```
OrderRequests desde o RC3-A = 0      Sales desde o RC3-A = 0
requestedCouponCode não-nulo = 0     totais: OrderRequest 36 · Sale 203
```

Canários RC1, RC2 e os cinco do RC3-A seguem **PENDING**. Sem drift.

### Os três SKUs por unidade

| produto | vitrine | preço | custo | CMV | foto | ficha |
|---|---|---|---|---|---|---|
| Coxa e Sobrecoxa — 2 un. (~300 g) | não | 13,90 | 5,2460 | 37,7% | sim | sim, **não revisada** |
| Coxa e Sobrecoxa — 4 un. (~600 g) | não | 26,90 | 9,6420 | 35,8% | sim | sim, **não revisada** |
| Coxa e Sobrecoxa — 6 un. (~900 g) | não | 39,90 | 14,0380 | 35,2% | sim | sim, **não revisada** |

Todos `active`, `FRANGO`, `requiresKitchen = true`, sem restrição de dia.

### Os quatro `Combo` ocultos

```
Individual 29,90 (CMV 32,2%) · Individual Recheado 35,90 (39,5%)
Casal 49,90 (34,7%)          · Família 69,90 (36,9%)
todos active, todos fora da vitrine, todos com foto
```

---

## 2. Como o builder cobra hoje — referência medida

`precoCombo()` (em produção): o desconto é **`base − comboCents`**, onde `base` = carne +
os 4 acompanhamentos **sugeridos**, a preço de tabela. Tirar um acompanhamento derruba a
elegibilidade (paga avulso); trocar por outro tamanho cobra a diferença, porque o desconto
é fixo. `distribuirDesconto()` espalha o desconto pelas linhas proporcionalmente.

Preços de tabela em produção: Arroz Branco 12,00 · Mandioca 500 g 15,90 ·
Farofa 180 g 7,00 · Farofa 280 g 10,00 · Maionese 350 g 17,90 · Maionese 500 g 20,00.

| família | carne | lados | base | combo | desconto | % | custo | CMV | bruto |
|---|---|---|---|---|---|---|---|---|---|
| Costela 500g | 39,90 | 52,80 | 92,70 | **84,90** | 7,80 | 8,4% | 39,75 | 46,8% | 45,15 |
| Costela 1kg | 79,90 | 52,80 | 132,70 | **119,90** | 12,80 | 9,6% | 60,17 | 50,2% | 59,73 |
| Costela 1,5kg | 119,90 | 55,80 | 175,70 | **159,90** | 15,80 | 9,0% | 82,66 | 51,7% | 77,24 |
| Frango inteiro | 54,90 | 55,80 | 110,70 | **99,90** | 10,80 | 9,8% | 47,27 | 47,3% | 52,63 |

**Modelo observado:** desconto ao cliente de **8,4% a 9,8%**, CMV resultante de **46,8% a
51,7%**, e o preço final sempre num número redondo terminado em `,90`.

---

## 3. Composição padrão proposta para a Coxa

Mesma gramática de hoje — arroz, mandioca, farofa, maionese —, escalando a farofa com o
tamanho da carne, como já acontece entre Costela 500g/1kg (180 g) e 1,5kg/Frango (280 g):

```
Coxa 2 un → Arroz Branco · Mandioca 500g · Farofa 180g · Maionese 350g   = 52,80
Coxa 4 un → idem                                                        = 52,80
Coxa 6 un → Arroz Branco · Mandioca 500g · Farofa 280g · Maionese 350g   = 55,80
```

### Comparação obrigatória com os combos legados

Não reaproveitei as quantidades dos `Combo` antigos. As diferenças são grandes:

| | Combo legado | Builder proposto |
|---|---|---|
| acompanhamentos | **3** (arroz, farofa, mandioca) | **4** (inclui maionese) |
| SKU usado | porção (Arroz 4,90 · Farofa 5,90 · Mandioca 6,90) | pote (12,00 · 7,00/10,00 · 15,90 · 17,90) |
| quantidades | fracionárias e variáveis (2,0 / 3,5 / 5,0 de arroz) | 1 pote de cada |
| valor dos lados | 23,10 (Individual) · 40,30 (Casal) · 60,95 (Família) | 52,80 / 52,80 / 55,80 |

**Os preços legados não são transferíveis.** Eles pagam 3 acompanhamentos em porções; o
builder entrega 4 potes. É a mesma dualidade de catálogo já registrada no discovery.

---

## 4. D2b — os cenários de `comboCents`

Cada linha: carne · lados · base · preço do combo · desconto ao cliente · % · custo · CMV · bruto (R$).

### A. Preço do `Combo` legado (29,90 / 49,90 / 69,90)

| | carne | lados | base | combo | desconto | % | custo | CMV | bruto |
|---|---|---|---|---|---|---|---|---|---|
| 2 un | 13,90 | 52,80 | 66,70 | 29,90 | 36,80 | 55,2% | 21,14 | **70,7%** | 8,76 |
| 4 un | 26,90 | 52,80 | 79,70 | 49,90 | 29,80 | 37,4% | 25,53 | 51,2% | 24,37 |
| 6 un | 39,90 | 55,80 | 95,70 | 69,90 | 25,80 | 27,0% | 32,00 | 45,8% | 37,90 |

**Inviável no 2 un** — CMV de 70,7%, muito acima de qualquer alvo. É o efeito de colar um
preço de 3 porções num conjunto de 4 potes.

### B. Mesmo desconto percentual dos builders atuais (~9%)

| | carne | lados | base | combo | desconto | % | custo | CMV | bruto |
|---|---|---|---|---|---|---|---|---|---|
| 2 un | 13,90 | 52,80 | 66,70 | 59,90 | 6,80 | 10,2% | 21,14 | 35,3% | 38,76 |
| 4 un | 26,90 | 52,80 | 79,70 | 72,90 | 6,80 | 8,5% | 25,53 | 35,0% | 47,37 |
| 6 un | 39,90 | 55,80 | 95,70 | 86,90 | 8,80 | 9,2% | 32,00 | 36,8% | 54,90 |

Coerente com as outras famílias na **mecânica**, mas deixa 8–10 pontos de margem na mesa
e coloca um combo de coxa a R$ 59,90–86,90 — acima do Combo Frango inteiro (99,90) por
porção servida.

### C. Alvo econômico de combos (`defaultCmvCombos = 45%`)

| | carne | lados | base | combo | desconto | % | custo | CMV | bruto |
|---|---|---|---|---|---|---|---|---|---|
| 2 un | 13,90 | 52,80 | 66,70 | 46,90 | 19,80 | 29,7% | 21,14 | 45,1% | 25,76 |
| 4 un | 26,90 | 52,80 | 79,70 | 56,90 | 22,80 | 28,6% | 25,53 | 44,9% | 31,37 |
| 6 un | 39,90 | 55,80 | 95,70 | 69,90 | 25,80 | 27,0% | 32,00 | 45,8% | 37,90 |

Atinge o alvo configurado e, no 6 un, **cai exatamente no R$ 69,90 do Combo Família
legado** — o preço que o Bruno já tinha escolhido para essa porção, por outro caminho.

---

## 5. O achado que muda a conversa

**Os acompanhamentos dominam o combo de Coxa.** No 2 un, a carne é R$ 13,90 e os lados
R$ 52,80 — **79% da base são acompanhamentos**. No Combo Costela 1,5kg é o inverso (a
carne é 68%).

E o próprio sistema diz por quê. Os rótulos de porção do funil:

```
Mandioca 500g  "serve 2 a 3"     Farofa 180g  "serve 2 a 3"     Maionese 350g  "serve 2 a 3"
Coxa 2 un (~300 g)  → serve 1
Coxa 4 un (~600 g)  → serve ~2
Coxa 6 un (~900 g)  → serve ~3
```

Ou seja: **o combo de 2 unidades entrega acompanhamentos para 2–3 pessoas junto de carne
para 1.** Não é um problema de preço — é incoerência de tamanho. Qualquer preço que feche
a margem vai parecer caro, e qualquer preço que pareça justo vai quebrar a margem. É
exatamente o que os cenários A e B mostram nas duas pontas.

**Recomendação adicional (decisão sua):** lançar como combo apenas **4 un e 6 un**, e
manter o **2 un como SKU avulso** — ele continua existindo, com URL, comprável no cardápio
e em `/encomenda/assados`, só não vira uma porta de combo. Isso não reabre a decisão de
tamanhos do §1: os três SKUs continuam publicáveis; o que muda é quais viram combo.

---

## 6. Recomendação de preço

```
Coxa 4 un  comboCents = 5690   (R$ 56,90 · desconto 22,80 = 28,6% · CMV 44,9%)
Coxa 6 un  comboCents = 6990   (R$ 69,90 · desconto 25,80 = 27,0% · CMV 45,8%)
Coxa 2 un  comboCents = 4690   (R$ 46,90 · desconto 19,80 = 29,7% · CMV 45,1%)
           — apenas se você decidir mantê-lo como combo (§5)
```

CMV recomendado: **~45%**, o alvo já configurado em `Settings.defaultCmvCombos`.
Desconto ao cliente: **27–30%**.

**Ressalva que precisa ficar visível:** esse desconto é ~3× o que Costela e Frango anunciam
(8–10%). Ele não é generosidade — é consequência de a coxa ser uma proteína barata
(CMV 35–38% avulsa) num conjunto de acompanhamentos caros. Se você preferir alinhar a
*percepção* de desconto entre as famílias, o cenário B é o caminho, ao custo de ~10 pontos
de margem e de um preço alto para o tamanho servido.

---

## 7. Confiança dos custos

```
proteína "Coxa e sobrecoxa"  R$ 6,49/kg   última compra 2026-08-06   MEDIUM (43 dias)
embalagem coxa/sobrecoxa     R$ 0,85/un   nunca comprada pelo sistema  LOW (arbitrado)
tempero da casa              R$ 2,00/porção  rateio                    LOW
rateio gás e perdas          R$ 2,50/porção  rateio                    LOW
Arroz Branco                 custo 0,0000 — SEM ficha                  UNKNOWN
Mandioca 500g / Farofa / Maionese                                      HIGH (têm ficha)
fichas dos 3 SKUs de Coxa: reviewed = FALSE nas três
```

```
ECONOMICS_INCOMPLETE
```

Os CMVs acima são **ordem de grandeza defensável, não número contábil**. Dois pontos
específicos os empurram para baixo de forma artificial: o `Arroz Branco` com custo zero
(sem ficha) e três insumos de valor arbitrado. Corrigir o arroz e revisar as três fichas
antes de congelar preço é barato e melhora a confiança — mas é operação de retaguarda, não
código.

---

## 8. Semântica de publicação — provado contra o código do RC2

Pergunta dura: **o que acontece se os 3 SKUs virarem `showInMenu = true`?**

Executei `cardapioMerchandising` e `encomendaAssadosCatalog` com e sem a Coxa na lista de
"resolvidos por montador":

```
SEM a lista  → os 3 SKUs entram em "Encomende seu assado" como 3 cards à-la-carte,
                competindo com a própria porta do montador          (5 assados no lugar de 2)
COM a lista  → saem da vitrine do Cardápio e de /encomenda/assados,
                mas continuam em `menu` ⇒ URL e sitemap seguem vivos
                e nunca vazam para o catálogo do ponto parceiro
```

O desenho aprovado é o segundo, e o mecanismo **já existe**: é a mesma lista que resolve as
marmitas (`MARMITA_PRODUTOS`). Basta uma constante nova com os três nomes.

```
Coxa 2/4/6 = públicos e vendáveis · resolvidos pelo montador · sem card duplicado
```

---

## 9. Combos prontos e recheada

```
Combo Coxa Individual / Casal / Família / Individual Recheado
  → permanecem como estão nos dados (active), OCULTOS da vitrine
  → NÃO entram em "Prefere o combo pronto?" neste lançamento
```

Motivo: medir o builder sem uma segunda oferta de Coxa competindo com ele.

```
Coxa recheada (assada, congelada, combo recheado) = NÃO PUBLICADA
sem foto própria · porção não padronizada · trabalho manual extra · capacidade não medida
```

Ela simplesmente **não aparece** — sem "em breve", sem opção desabilitada, sem placeholder.

---

## 10. Contrato do nome de comanda

Requisito, medido no formatador que está em produção: em 32 colunas, o primeiro segmento
visível em letra dobrada tem **14 caracteres**. Ele precisa identificar família, variante e
tamanho.

```
COXA TRAD 2UN     (13 caracteres)
COXA TRAD 4UN
COXA TRAD 6UN
```

Cabe com folga, e já distingue de um futuro `COXA RECH 6UN`.

**Mecanismo preferido:** rótulo em nível de configuração — um mapa `nome do produto → nome
de comanda` no domínio, consultado pelas rotas de impressão. Sem migration, sem campo novo,
testável puro. O nome comercial ("Coxa e Sobrecoxa — 6 un.") continua intacto na vitrine.

---

## 11. Lançamento controlado

```
Cardápio / Monte seu combo         Coxa disponível
/encomenda/combos?combo=coxa       disponível
Home                               SEM card primário de Coxa (segue Costela + Frango)
campanha paga                      fora de escopo
banner promocional                 nenhum
```

Exposição moderada de propósito: o sistema **não tem controle de capacidade nem mecanismo
de "esgotado"** (registrado no discovery), e a cozinha só roda sábado e domingo.

---

## 12. Impacto de implementação

```
src/domain/monte-seu-combo.ts        3 entradas novas em MSC_CARNES (dados)
src/domain/coxa (ou monte-seu-combo) constante COXA_PRODUTOS + rótulos de comanda
MonteSeuComboClient.tsx              terceira família (Tipo hoje é "costela" | "frango")
/encomenda/combos/page.tsx           carregar a Coxa + porta + foto
cardapio/page.tsx                    passar COXA_PRODUTOS aos nomes de montador
rotas de comanda                     consultar o rótulo curto
testes                               §13
```

```
schema change = 0     migration = 0     reescrita de serviço financeiro = 0
```

---

## 13. Plano de teste do RC3-B

```
terceira família aparece na tela de carne, sem quebrar Costela/Frango
os 3 SKUs (2/4/6) com preço de tabela correto
comboCents é autoridade do SERVIDOR — o client não consegue forjar preço de Coxa
deep link ?combo=coxa abre direto na família certa
rascunho antigo de Costela/Frango NÃO sobrepõe o CTA explícito de Coxa
rascunho de Coxa isolado (chave própria de storage)
voltar do navegador entre etapas
tirar acompanhamento derruba a elegibilidade (paga avulso)
extras/addons continuam funcionando
idempotência de submissão
rótulo de comanda em 42 e 32 colunas, com a variante visível no primeiro segmento
Cardápio NÃO mostra cards de Coxa à-la-carte duplicados
Home continua só com Costela + Frango
recheada ausente de toda superfície pública
os 4 Combo ocultos continuam ocultos
```

---

## DELIVERY

```
prod runtime                 = e0f111a · restarts 0 · health 200 · canários todos PENDING

Coxa 2/4/6 current products  = 3 SKUs FRANGO, active, fora da vitrine, com foto,
                               requiresKitchen, sem restrição de dia
current product prices       = 13,90 / 26,90 / 39,90
current cost confidence      = ECONOMICS_INCOMPLETE — proteína MEDIUM (43 dias sem compra),
                               embalagem e 2 rateios LOW, Arroz Branco com custo 0 e sem
                               ficha, e as 3 fichas de Coxa com reviewed = false

Frango builder pricing model = base 110,70 → 99,90 · desconto 10,80 (9,8%) · CMV 47,3%
Costela builder pricing model = 500g 92,70→84,90 (8,4%, CMV 46,8%) · 1kg 132,70→119,90
                               (9,6%, 50,2%) · 1,5kg 175,70→159,90 (9,0%, 51,7%)

Coxa legacy combo model      = 3 acompanhamentos em PORÇÃO (arroz 4,90 · farofa 5,90 ·
                               mandioca 6,90), sem maionese, quantidades fracionárias
                               ⇒ preços NÃO transferíveis para o builder
Coxa proposed builder sides  = 2 un e 4 un: Arroz Branco · Mandioca 500g · Farofa 180g ·
                               Maionese 350g (52,80)
                               6 un: idem com Farofa 280g (55,80)

D2b candidate A              = 29,90 / 49,90 / 69,90 → CMV 70,7% / 51,2% / 45,8%
                               INVIÁVEL no 2 un
D2b candidate B              = 59,90 / 72,90 / 86,90 → desconto 8,5–10,2% · CMV 35,0–36,8%
                               coerente na mecânica, caro para o tamanho, ~10 pp de margem
                               deixados na mesa
D2b candidate C              = 46,90 / 56,90 / 69,90 → desconto 27,0–29,7% · CMV 44,9–45,8%
                               atinge o alvo configurado; o 6 un cai no mesmo 69,90 legado

comparison                   = A quebra a margem no tamanho pequeno; B preserva a
                               aparência de desconto mas encarece e sub-precifica a margem;
                               C fecha o alvo econômico com desconto visivelmente maior que
                               o das outras famílias — consequência de proteína barata com
                               acompanhamentos caros, não de generosidade

recommended 2 un comboCents  = 4690  (só se o 2 un for mesmo virar combo — ver §5)
recommended 4 un comboCents  = 5690
recommended 6 un comboCents  = 6990
recommended CMV              = ~45% (Settings.defaultCmvCombos)
recommended customer discount = 27–30%

ACHADO / DECISÃO ADICIONAL   = no 2 un, 79% da base são acompanhamentos, e os rótulos do
                               próprio funil dizem que os lados servem 2–3 pessoas contra
                               carne para 1. Recomendo lançar como COMBO apenas 4 un e
                               6 un, mantendo o 2 un como SKU avulso (URL, cardápio e
                               /encomenda/assados seguem). Decisão sua.

showInMenu impact            = SEM lista de montador, os 3 SKUs viram 3 cards à-la-carte em
                               "Encomende seu assado", competindo com a porta do montador
builder-resolved design      = adicionar os 3 nomes à lista de resolvidos por montador
                               (mesmo mecanismo das marmitas) → fora da vitrine e de
                               /encomenda/assados, URL e sitemap vivos, sem vazar para o
                               ponto parceiro. PROVADO contra o código do RC2.

ready-made Coxa combos       = os 4 permanecem como estão, OCULTOS; não entram em
                               "Prefere o combo pronto?" neste lançamento
stuffed Coxa                 = NÃO PUBLICADA, sem placeholder e sem "em breve"

kitchen label contract       = COXA TRAD 2UN / 4UN / 6UN — cabe nos 14 caracteres do
                               primeiro segmento em 32 colunas; rótulo em configuração,
                               sem migration

schema change                = 0
migration                    = 0

implementation files         = monte-seu-combo.ts · MonteSeuComboClient.tsx ·
                               /encomenda/combos/page.tsx · cardapio/page.tsx ·
                               rotas de comanda · testes
test plan                    = §13 (16 casos)

production mutations         = 0

final verdict                = RC3-B0 = BUSINESS PRICE DECISION READY
```

**PARADO.** RC3-B não implementado. Coxa não publicada. Nenhum preço alterado.
