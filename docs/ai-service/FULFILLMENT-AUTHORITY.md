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

## Contrato proposto para `cx_get_fulfillment_policy`

Ainda **não implementado**, de propósito. Contrato para revisão:

```
entrada   { cidade?: string, bairro?: string }   // ambos opcionais

saída
  entregaHabilitada   boolean                  Settings.deliveryEnabled
  retiradaHabilitada  boolean                  Settings.pickupEnabled
  taxaEntregaCents    number | null            Product "Taxa de Entrega"
  taxaEntregaNome     string | null            idem — o nome já diz "moto — Jaú"
  politicaTexto       string | null            Settings.deliveryFeeNote
  pedidoMinimoCents   number | null            Settings.minimumOrderValue
  pontosDeRetirada    { nome, cidade }[]       PickupPoint active
  areaAtendida        "UNKNOWN"                ← enquanto não houver autoridade
  prazoEstimado       "UNKNOWN"                ← idem
  evidencia           timestamp
```

Duas decisões de desenho que são o ponto todo:

1. **`areaAtendida` e `prazoEstimado` nascem `"UNKNOWN"` explicitamente.** Campo ausente
   convida o modelo a preencher; campo `"UNKNOWN"` é um fato que o guardião pode exigir
   que seja respeitado. A tool afirma que não sabe, em vez de silenciar.

2. **A tool não calcula frete por endereço.** Ela devolve a taxa fixa que está no catálogo.
   Enquanto não existir autoridade de área, calcular seria inventar com aparência de
   sistema.

Com isso, "vocês entregam no Jardim América?" tem resposta honesta e sem invenção:
a taxa é R$ 8,00, a política é entrega em Jaú, e a confirmação do endereço é da equipe.

---

## Pré-requisito de F2

F2 não deve começar antes de (1) e (2) acima. As outras duas dá para tratar como
`"UNKNOWN"` sem perder utilidade; área e prazo são o que o cliente pergunta.
