# CASA ROXA · COMMERCE UX RC3-B0.1

**Coxa — refresh de custo e contrato de publicação** · 2026-09-18 · runtime `e0f111a`

> Análise somente leitura. Nada implementado, nenhum `showInMenu` ou preço alterado,
> nenhuma ficha marcada como revisada.

---

## 1. Contrato comercial congelado

```
Coxa 2 un  = À LA CARTE ONLY        (não entra no builder)
Coxa 4 un  = COMBO BUILDER
Coxa 6 un  = COMBO BUILDER
Coxa recheada = NOT PUBLISHED
```

---

## 2. Custo do arroz — o dado que faltava

O RC3-B0 registrou `Arroz Branco` com custo `0,0000` e **sem ficha**. Investigando as
fontes internas, o custo **é derivável**, mas falta um dado específico.

O SKU de porção legado **`Arroz`** tem ficha completa e revisável:

```
Arroz 60 g · Alho 3 g · Cebola 8 g · Sal 1 g · Óleo 5 ml   =  R$ 0,7020
portionLabel = "1 porção (~150 g)"
```

Disso sai uma taxa defensável:

```
R$ 4,68 por kg de arroz pronto   (0,7020 ÷ 150 g)
```

O que **falta** é um único dado: **o peso do pote "Arroz Branco"**. Seu `portionLabel` diz
apenas `"porção"`, sem gramatura — enquanto os outros lados do builder declaram
(Mandioca 500 g, Farofa 180/280 g, Maionese 350 g).

```
RICE_COST_UNKNOWN — falta declarar a gramatura de "Arroz Branco"
```

Banda derivada, para trabalhar enquanto isso:

| se o pote for | custo |
|---|---|
| 150 g (igual à porção legada) | R$ 0,70 |
| 400 g | R$ 1,87 |
| **500 g (hipótese conservadora)** | **R$ 2,34** |
| 600 g | R$ 2,81 |

Também sem ficha: `Arroz Temperado` (R$ 18,00, custo 0).
Nenhuma compra de arroz confirmada no sistema — o `unitCost` de R$ 0,0080/g é cadastro,
não nota.

---

## 3. BOM da Coxa — melhor do que o RC3-B0 sugeriu

As três fichas são consistentes e lineares: **0,2 kg de coxa crua por unidade**, embalagem
fixa, tempero e rateio proporcionais ao peso.

| produto | coxa crua | embalagem | rateio gás/perdas | tempero | total |
|---|---|---|---|---|---|
| 2 un | 0,400 kg = 2,5960 | 0,8500 | 1,0000 | 0,8000 | **5,2460** |
| 4 un | 0,800 kg = 5,1920 | 0,8500 | 2,0000 | 1,6000 | **9,6420** |
| 6 un | 1,200 kg = 7,7880 | 0,8500 | 3,0000 | 2,4000 | **14,0380** |

**Correção ao RC3-B0:** eu classifiquei as três fichas como preocupantes por estarem com
`reviewed = false`. Recalculando cada uma com o **custo atual** dos ingredientes:

```
recalculado = 5,24600  ·  9,64200  ·  14,03800
snapshot    = 5,2460   ·  9,6420   ·  14,0380
divergência = ZERO nas três
```

`reviewed = false` aqui significa "ninguém re-aprovou depois de alguma edição", **não**
"custo defasado". O custo está sincronizado com o cadastro.

O que continua limitando a confiança é a **origem** de três insumos:

```
Coxa e sobrecoxa          R$ 6,49/kg   última compra confirmada 2026-08-06   MEDIUM
Embalagem coxa/sobrecoxa  R$ 0,85/un   nunca comprada pelo sistema           LOW
Tempero da casa           R$ 2,00/porção   rateio                            LOW
Rateio gás e perdas       R$ 2,50/porção   rateio                            LOW
```

---

## 4. Custo dos acompanhamentos do padrão

| lado | preço | custo | ficha | revisada | confiança |
|---|---|---|---|---|---|
| Arroz Branco | 12,00 | **0,0000** | **não** | — | **UNKNOWN** |
| Mandioca Cozida c/ Bacon e Alho 500g | 15,90 | 7,6040 | sim | **sim** | HIGH |
| Farofa da Casa 180g | 7,00 | 4,1670 | sim | **sim** | HIGH |
| Farofa da Casa 280g | 10,00 | 6,2431 | sim | **sim** | HIGH |
| Maionese 350g | 17,90 | 4,1185 | sim | não | MEDIUM |

```
custo dos lados (4 un, farofa 180g) = arroz + 15,8895
custo dos lados (6 un, farofa 280g) = arroz + 17,9656
```

---

## 5. Economia recalculada — e uma correção ao RC3-B0

| cenário de arroz | custo 4 un | CMV @ 56,90 | bruto | custo 6 un | CMV @ 69,90 | bruto |
|---|---|---|---|---|---|---|
| hoje no cadastro (custo 0) | 25,53 | 44,9% | 31,37 | 32,00 | 45,8% | 37,90 |
| pote de 150 g | 26,23 | 46,1% | 30,67 | 32,71 | 46,8% | 37,19 |
| pote de 400 g | 27,40 | 48,2% | 29,50 | 33,88 | 48,5% | 36,02 |
| **pote de 500 g (conservador)** | **27,87** | **49,0%** | 29,03 | **34,34** | **49,1%** | 35,56 |
| pote de 600 g | 28,34 | 49,8% | 28,56 | 34,81 | 49,8% | 35,09 |

```
base de tabela        4 un R$ 79,70   ·   6 un R$ 95,70
desconto ao cliente   4 un R$ 22,80 (28,6%)   ·   6 un R$ 25,80 (27,0%)
```

**Correção ao RC3-B0:** lá eu disse "CMV ~45%, o alvo configurado". Aquele número
**assumia arroz custando zero**. Com um custo de arroz defensável, o CMV real fica entre
**46% e 49%** — ainda assim exatamente onde as outras famílias do builder já estão
(Frango 47,3% · Costela 1kg 50,2% · Costela 1,5kg 51,7%). O preço recomendado não muda; a
afirmação sobre atingir 45% muda.

---

## 6. Banda de segurança

Partindo do cenário conservador (pote de 500 g):

| choque no custo | custo 4 un | CMV @ 56,90 | custo 6 un | CMV @ 69,90 |
|---|---|---|---|---|
| +0% | 27,87 | 49,0% | 34,34 | 49,1% |
| +5% | 29,27 | 51,4% | 36,06 | 51,6% |
| +10% | 30,66 | 53,9% | 37,78 | 54,0% |
| +15% | 32,05 | 56,3% | 39,50 | 56,5% |

Leitura: mesmo com o custo **10% subestimado**, o CMV (≈54%) continua **dentro da faixa
que a casa já pratica** nos assados avulsos (Frango 53,4% · Costela 1kg 55,4%) e apenas
2 pontos acima do Combo Costela 1,5kg. A +15% é que passa de tudo.

---

## 7. Decisão final D2b

```
4 un @ R$ 56,90  =  APPROVE
6 un @ R$ 69,90  =  APPROVE
```

```
COMMERCIALLY SAFE WITH MEDIUM CONFIDENCE
```

Fundamento: a estrutura de custo existe e está sincronizada (§3); os dois lados de maior
peso têm ficha revisada (§4); a única lacuna real — a gramatura do arroz — foi limitada
por uma banda derivada de ficha real, e no pior caso dessa banda o CMV ainda é **igual ao
que a casa já aceita** nas outras famílias; e a sensibilidade mostra folga até +10%.

Não é confiança ALTA, e não vou chamar de alta: falta a gramatura do arroz, a proteína
está 43 dias sem recompra, e três insumos são valor arbitrado.

---

## 8. Linguagem — sem anunciar o desconto

O cálculo dá 27–29%, e **isso é matemática interna do combo**. O RC3-B **não** deve
acrescentar "29% OFF", "promoção", "mega desconto" ou selo equivalente. A Coxa usa a mesma
linguagem que Costela e Frango já usam: **preço do combo**, e o valor economizado aparece
onde o builder já o mostra hoje, com a frase que já existe.

---

## 9. Combos prontos e recheada

```
Combo Coxa Individual · Casal · Família · Individual Recheado
  = permanecem ACTIVE como dado histórico
  = public merchandising 0 — seguem ocultos, não reutilizados
Coxa recheada (assada, congelada, combo) = NOT PUBLISHED, sem placeholder
```

---

## 10. Contrato de publicação

```
2 un →  showInMenu = true
        aparece em "Encomende seu assado"
        aparece em /encomenda/assados
        URL e sitemap vivos
        NÃO é escolha do builder

4 un →  showInMenu = true
        resolvido pelo builder — sem card à-la-carte duplicado
        URL e sitemap vivos

6 un →  igual ao 4 un
```

A lista de "resolvidos pelo montador" **não** pode conter os três. O nome já diz a
semântica:

```ts
COXA_BUILDER_PRODUTOS = ["Coxa e Sobrecoxa — 4 un.", "Coxa e Sobrecoxa — 6 un."]
```

O 2 un fica fora dela de propósito — é justamente o que faz ele aparecer como card
à-la-carte no Cardápio e no fluxo de assados.

*(O mecanismo foi provado no RC3-B0 contra o código do RC2: com a lista, o item sai da
vitrine e de `/encomenda/assados` mas continua em `menu`, logo URL e sitemap seguem vivos;
sem a lista, ele vira card à-la-carte. É exatamente o comportamento que queremos para os
dois grupos.)*

---

## 11. Contrato de implementação futura

```ts
type Tipo = "costela" | "frango" | "coxa";

MSC_CARNES += {
  "Coxa e Sobrecoxa — 4 un.": { tipo: "coxa", comboCents: 5690, label: "4 unidades",
      padrao: { arroz: "Arroz Branco", mandioca: "Mandioca Cozida com Bacon e Alho 500g",
                farofa: "Farofa da Casa 180g", maionese: "Maionese 350g" } },
  "Coxa e Sobrecoxa — 6 un.": { tipo: "coxa", comboCents: 6990, label: "6 unidades",
      padrao: { …, farofa: "Farofa da Casa 280g", … } },
};

COXA_BUILDER_PRODUTOS = [4 un, 6 un]        // resolvidos pelo montador
Coxa 2 un                                    // à-la-carte, fora da lista
```

```
/encomenda/combos?combo=coxa  →  abre a família Coxa com DUAS escolhas: 4 un e 6 un
                                 (o 2 un não aparece no builder)
schema change = 0   ·   migration = 0
```

Rótulo de comanda (contratado no RC3-B0, sem migration): `COXA TRAD 4UN` / `COXA TRAD 6UN`.

---

## DELIVERY

```
rice cost                = DERIVÁVEL, não declarado. Taxa R$ 4,68/kg de arroz pronto,
                           da ficha real do SKU legado "Arroz" (60 g cru + temperos =
                           R$ 0,7020 por ~150 g). Banda: 0,70 (150 g) · 1,87 (400 g) ·
                           2,34 (500 g) · 2,81 (600 g)
rice confidence          = RICE_COST_UNKNOWN — falta UM dado: a gramatura do pote
                           "Arroz Branco" (portionLabel diz só "porção")

Coxa 2 cost              = R$ 5,2460   (0,4 kg coxa + embalagem + rateio + tempero)
Coxa 4 cost              = R$ 9,6420   (0,8 kg …)
Coxa 6 cost              = R$ 14,0380  (1,2 kg …)
                           snapshot == recálculo com custo atual → divergência ZERO
                           (correção ao RC3-B0: reviewed=false NÃO significa custo defasado)

4un sides cost           = arroz + R$ 15,8895  (mandioca 7,6040 HIGH · farofa180 4,1670 HIGH ·
                           maionese 4,1185 MEDIUM · arroz UNKNOWN)
6un sides cost           = arroz + R$ 17,9656  (farofa280 6,2431 HIGH)

4un total cost           = 25,53 (arroz 0) → 27,87 (arroz 500 g)
6un total cost           = 32,00 (arroz 0) → 34,34 (arroz 500 g)

4un @ 56,90 CMV          = 44,9% (arroz 0) · 46,1% (150 g) · 49,0% (500 g)
6un @ 69,90 CMV          = 45,8% (arroz 0) · 46,8% (150 g) · 49,1% (500 g)
                           CORREÇÃO ao RC3-B0: o "~45%" assumia arroz custando zero;
                           o real defensável é 46–49%, alinhado com Frango 47,3% e
                           Costela 1kg 50,2%

+5% sensitivity          = CMV 51,4% (4 un) · 51,6% (6 un)
+10% sensitivity         = CMV 53,9% · 54,0%   — ainda dentro do que a casa pratica
+15% sensitivity         = CMV 56,3% · 56,5%   — aí passa de todas as outras famílias

final 4un comboCents     = 5690
final 6un comboCents     = 6990
price confidence         = COMMERCIALLY SAFE WITH MEDIUM CONFIDENCE
                           (folga comprovada até +10% de erro de custo)

standalone products      = Coxa 2 un — showInMenu true, card à-la-carte no Cardápio e em
                           /encomenda/assados, URL e sitemap vivos
builder products         = Coxa 4 un · Coxa 6 un
resolved-by-builder list = COXA_BUILDER_PRODUTOS = [4 un, 6 un] — o 2 un NÃO entra

hidden ready-made combos = Individual · Casal · Família · Individual Recheado
                           active como dado, public merchandising 0, não reutilizados
stuffed Coxa             = NOT PUBLISHED, sem placeholder e sem "em breve"

desconto anunciado       = NENHUM. 27–29% é matemática interna; a linguagem pública
                           continua sendo "preço do combo"

production mutations     = 0

final verdict            = RC3-B0.1 = IMPLEMENTATION CONTRACT FROZEN
```

### Pendência de retaguarda (não bloqueia o contrato)

```
declarar a gramatura do pote "Arroz Branco" e criar a ficha
  → fecha o único UNKNOWN e sobe a confiança de MEDIUM para HIGH
  → é cadastro, não código
```

**PARADO.** RC3-B não implementado. Coxa não publicada.
