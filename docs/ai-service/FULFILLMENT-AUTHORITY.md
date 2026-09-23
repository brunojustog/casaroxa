# Autoridade das regras de entrega e retirada

**Para a Phase F2.** Descoberta feita lendo schema, código e o banco de produção
(read-only). Nenhuma regra foi copiada do relatório da E-H para cá: o que vale é o que o
sistema consegue afirmar sozinho.

**Nenhuma tool foi criada.** §12 é explícito: descobrir e especificar, não implementar.

---

## O que JÁ tem autoridade determinística

| Regra | Autoridade | Valor hoje em produção | Estruturado? |
|---|---|---|---|
| Taxa de entrega | `Product` com nome iniciado em `"Taxa de Entrega"`, `active=true`, `salePrice>0` | **"Taxa de Entrega (moto — Jaú)" · R$ 8,00** · `showInMenu=false` | **sim** |
| Entrega habilitada | `Settings.deliveryEnabled` | `true` | sim |
| Retirada habilitada | `Settings.pickupEnabled` | `true` | sim |
| Pedido mínimo | `Settings.minimumOrderValue` | `NULL` (não há) | sim |
| Horário da cozinha | `Settings.kitchenHours` (JSON) | `SAB 07:00–14:00 · DOM 07:00–13:00` | **sim, por dia** |
| Antecedência | `Settings.orderLeadTimeHours` · `kitchenCutoffHours` | `0` · `1` | sim |
| Ponto de retirada externo | `PickupPoint` | "Lençóis Paulista" (ativo) | sim |
| Item exige cozinha | `Product.requiresKitchen` / `Combo.requiresKitchen` | por item | sim |

O caminho que já usa isso: `order-request.service.ts:323` — `appendDeliveryFeeItem` acha o
produto de taxa por prefixo de nome e anexa como item quando `deliveryMode === "DELIVERY"`.
Ou seja, **a taxa é um preço de catálogo**, não um número solto no código. Uma tool de
leitura pode usar exatamente a mesma consulta e herdar a mesma autoridade.

> ⚠️ **Correção de memória.** O registro antigo dizia *"frete Jaú R$ 7 (nota, não cobra)"*.
> Produção hoje diz **R$ 8,00 e cobra** — a taxa entra como item do pedido. O registro
> estava desatualizado; vale o banco.

---

## Texto livre — autoridade fraca

| Regra | Autoridade | Valor hoje |
|---|---|---|
| Política de entrega | `Settings.deliveryFeeNote` | "Entrega em Jaú de moto: taxa fixa de R$ 8,00 · Retirada na loja sem taxa" |
| Horário da loja | `Settings.openingHours` | "Ter a sex 9h-18h (encomendas e empório) · Sáb e dom 7h-14h · Segunda fechado" |

São campos de `Settings`, então **são** autoridade — o Bruno edita e o sistema obedece. Mas
são string livre: a IA só consegue repetir, não comparar. "Vocês entregam no Jardim
América?" não se responde com `deliveryFeeNote`; responde-se repetindo a frase inteira e
deixando o cliente concluir.

Para F2 isso é aceitável como **primeira** camada (repetir a política é honesto), e
insuficiente como única.

---

## `BUSINESS_RULE_AUTHORITY_REQUIRED`

Regras que os clientes perguntam e que **não existem em lugar nenhum do sistema** —
nem tabela, nem campo, nem constante. Hoje vivem só na rotina operacional.

### 1. Área atendida

Não existe model de zona, bairro, faixa de CEP ou raio. `PickupPoint` é ponto de
**retirada**, não área de **entrega**. O único dado geográfico da entrega é a palavra
"Jaú" dentro de uma frase.

Peso real: `FULFILLMENT` aparece em **18,7%** dos turnos, e `sends_address` em 24 turnos
do censo — o cliente manda o endereço esperando um sim ou não.

Precisa do Bruno: **entrega em toda Jaú, ou há corte?** Bairro, distância, ou caso a caso?

### 2. Prazo de entrega

Nada. Nem campo, nem estimativa, nem faixa. `orderLeadTimeHours=0` é antecedência de
pedido, não tempo de viagem.

Foi exatamente aqui que o agente inventou: *"Chega em 40 minutos aí."*

Precisa do Bruno: **existe uma faixa que dá para prometer?** Se a resposta honesta for
"depende do movimento", a regra é *não prometer prazo* — e isso também é uma regra, que a
tool pode devolver.

### 3. Dias em que há entrega

Derivável em parte (`kitchenHours` dá sábado e domingo; `openingHours` é texto), mas nada
diz se a moto roda de terça a sexta para itens de pronta-entrega.

Precisa do Bruno: **a entrega segue o horário da loja ou só o da cozinha?**

### 4. Lençóis Paulista

`PickupPoint` ativo, e a memória registra "Lençóis domingo". A restrição de dia **não está
no model** — `PickupPoint` não tem campo de dia.

Precisa do Bruno: **confirmar a regra e onde ela deve morar.**

---

## Decisão do Bruno (F1.1): F2 NÃO fica bloqueada

Revi minha recomendação anterior. Eu disse que a F2 deveria esperar as regras de área e
prazo; o Bruno decidiu o contrário, e a decisão é melhor que a minha.

**O contrato representa o desconhecimento explicitamente em vez de esperar por ele.**

Motivo: esperar não torna a resposta mais honesta — só adia uma resposta que já pode ser
honesta hoje. "Não sei se entregamos no seu bairro, a taxa é R$ 8,00 e quem confirma é a
equipe" é verdadeiro, útil e não inventa nada. Segurar a F2 inteira por causa disso
troca informação correta por silêncio.

O que muda em relação ao que eu tinha escrito: `UNKNOWN` deixa de ser sinal de "falta
requisito" e passa a ser **um valor de primeira classe do contrato**.

```
areaAtendida           UNKNOWN
prazoEstimado          UNKNOWN
diasEntregaEspecificos UNKNOWN
regraLencois           UNKNOWN
```

---

## O que a F2 PODE afirmar (§12)

Tudo isto tem autoridade determinística hoje:

```
deliveryEnabled          Settings.deliveryEnabled
pickupEnabled            Settings.pickupEnabled
taxa fixa de entrega     Product "Taxa de Entrega (moto — Jaú)" — R$ 8,00
texto da política        Settings.deliveryFeeNote
pedido mínimo            Settings.minimumOrderValue (hoje nulo)
horário da cozinha       Settings.kitchenHours (JSON por dia)
pontos de retirada       PickupPoint ativos
```

**A autoridade da taxa é o banco, não a memória.** O registro antigo de "R$ 7, nota, não
cobra" está errado: produção diz **R$ 8,00** e a taxa **é cobrada** — entra como item do
pedido via `appendDeliveryFeeItem`.

---

## O que a F2 NÃO PODE afirmar (§13)

Sem autoridade adicional, estas frases precisam ser bloqueadas ou responder `UNKNOWN`:

```
"entregamos neste bairro"
"seu endereço está coberto"
"chega em 40 minutos"
"entregamos hoje às X"
"Lençóis funciona neste dia"
```

Não é lista de estilo — é a lista do que o sistema não sabe. A última linha do replay que
motivou tudo isto foi exatamente uma dessas: *"Chega em 40 minutos aí."*

---

## Contrato de `cx_get_fulfillment_policy`

**Ainda não implementado** (§12 do GO anterior: descobrir e especificar, não construir).

```
entrada   { cidade?: string, bairro?: string }   // ambos opcionais

saída
  entregaHabilitada      boolean                 Settings.deliveryEnabled
  retiradaHabilitada     boolean                 Settings.pickupEnabled
  taxaEntregaCents       number | null           Product "Taxa de Entrega"
  taxaEntregaNome        string | null           o nome já diz "moto — Jaú"
  politicaTexto          string | null           Settings.deliveryFeeNote
  pedidoMinimoCents      number | null           Settings.minimumOrderValue
  pontosDeRetirada       { nome, cidade }[]      PickupPoint active
  areaAtendida           "UNKNOWN"               ← valor de primeira classe
  prazoEstimado          "UNKNOWN"               ← idem
  diasEntregaEspecificos "UNKNOWN"               ← idem
  regraLencois           "UNKNOWN"               ← idem
  evidencia              timestamp
```

Duas decisões de desenho, e elas são o ponto:

1. **Campo ausente convida o modelo a preencher; `"UNKNOWN"` é um fato que o guardião pode
   exigir que seja respeitado.** A tool afirma que não sabe, em vez de calar.

2. **A tool não calcula frete por endereço.** Devolve a taxa fixa do catálogo. Calcular sem
   autoridade de área seria inventar com aparência de sistema.

Quando o Bruno definir área e prazo, os campos deixam de ser `UNKNOWN` e **o contrato não
muda** — só o valor.

---

## Ainda `BUSINESS_RULE_AUTHORITY_REQUIRED`

Continuam sem existir em lugar nenhum do sistema. Não bloqueiam mais a F2, mas limitam o
que ela responde:

1. **Área atendida** — não há model de zona, bairro, CEP ou raio. `FULFILLMENT` é 18,7% dos
   turnos e 24 clientes mandaram endereço esperando um sim ou não.
2. **Prazo de entrega** — nada. Se a resposta honesta for "depende do movimento", *não
   prometer prazo* também é uma regra, e a tool pode devolvê-la.
3. **Dias com entrega** — a moto roda de terça a sexta para pronta-entrega?
4. **Lençóis** — `PickupPoint` não tem campo de dia; a restrição "domingo" não está no model.
