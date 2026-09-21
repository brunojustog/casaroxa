# Catálogo de tools do agente de cliente — Fase C

Todas read-only. Prefixo `cx_` obrigatório, validado no boot. Registro disjunto das 33
tools de admin.

---

## A autoridade

Uma constante, um lugar: `src/server/services/public-merchandise.ts`

```ts
PUBLICAMENTE_A_VENDA = { showInMenu: true, active: true, salePrice: { gt: 0 } }
```

O site e o agente importam **a mesma constante**. Despublicar um item no admin o remove
dos dois caminhos no mesmo instante — não há snapshot, cópia nem cache a invalidar.

`category` fica de fora de propósito: decide **onde** o item aparece (`/cardapio` x
`/emporio`), não **se** está à venda. Misturar as duas coisas esconderia o empório inteiro.

---

## As tools

| Tool | Estabelece | **Não** estabelece |
|---|---|---|
| `cx_get_public_menu` | itens à venda hoje (produtos **e** combos), nome, preço | estoque, dia de produção |
| `cx_search_products` | se um item está à venda e por quanto | estoque, data, prazo |
| `cx_get_product` | nome, preço, porção, descrição oficiais | estoque |
| `cx_get_product_media` | quais fotos reais existem | — |
| `cx_get_product_link` | link oficial | — |
| `cx_get_store_hours` | horário da loja **e** da cozinha, separados | — |
| `cx_get_availability` | listado à venda, dias, se depende da cozinha | **estoque** |

As descrições dizem ao modelo o que a tool **não** prova. `cx_search_products` não promete
estoque porque só confirma presença no cardápio — prometer mais seria convidar o modelo a
afirmar o que ninguém verificou.

---

## Campos que chegam ao cliente

Lista de **permissão**, não de bloqueio:

```
kind · publicRef · name · description · priceCents · priceLabel
portionLabel · category · hasPhoto · canonicalUrl
```

Se amanhã alguém acrescentar um campo de custo ao `Product`, ele não vaza por omissão —
teria que ser adicionado aqui de propósito.

Fora, deliberadamente: `totalCost`, `targetCmv`, margem, fornecedor, histórico de compra,
notas internas, status administrativo, saldo de estoque.

---

## Semântica do item oculto

```
produto oculto  ≡  produto inexistente
```

Ambos devolvem `NOT_AVAILABLE`, com o mesmo conteúdo. O cliente não precisa saber que a
Coxa existe no banco e está despublicada — isso é estado interno de merchandising.

A fronteira vale em **todos** os caminhos: id exato, slug exato, nome exato, nome parcial,
caixa e acento. Uma fronteira que só vale na busca principal não é fronteira.

---

## CAPABILITY_GAP · estoque por produto

`cx_get_availability` devolve `inventoryConfirmed: null` **sempre**, e isso é deliberado.

O sistema não tem contagem de estoque por **produto**. O saldo vive por **ingrediente**
(`StockMovement`), e a ligação produto→ingrediente só é 1:1 para revenda. O atendente
legado inferia "ESGOTADO" a partir dessa ligação — uma dedução apresentada como fato.

Preferimos devolver quatro conceitos separados a fundir tudo num `available: true`:

```
listedForSale      · autoritativo (predicado público)
dateEligibility    · autoritativo (Product.availableDays)
requiresKitchen    · autoritativo
inventoryConfirmed · NULL — não existe autoridade
```

Fechar esse gap exige decisão de negócio sobre contagem por SKU, não mais código.

---

## Contrato de erro

```
OK · NOT_AVAILABLE · INVALID_INPUT · TEMPORARILY_UNAVAILABLE · TOOL_NOT_ALLOWED
```

Falha de banco vira `TEMPORARILY_UNAVAILABLE`, **nunca** resposta plausível. O detalhe
fica no log do servidor; o modelo recebe só a classe do problema — sem Prisma, SQL ou
stack trace.

---

## Executor

Porta única (`src/ai/customer/executor.ts`). Recusa tool desconhecida **sem casamento
aproximado** — `cx_search_produtos` não vira `cx_search_products`, e nome de tool de admin
não vira nada. Aproximação aqui seria um caminho lateral.

Nada pergunta **quem** chamou. A política vale igual para o simulador, os testes, a OpenAI
na Fase D e um eventual MCP. Política que depende do chamador se contorna trocando de
chamador.

Envelope de auditoria por chamada: `toolCallId`, `toolName`, `status`, `startedAt`,
`finishedAt`, `durationMs`, e `evidencia.fetchedAt` + `authority` no payload — a cadeia
que responde *"por que a IA falou R$ 54,90?"*.

---

## Adaptador OpenAI

`src/ai/customer/openai-adapter.ts` — função **pura**, 0 chamadas à API nesta fase.

Usa `zodResponsesFunction` do próprio SDK em vez de conversor próprio ou dependência
extra: o schema estrito é definido pela OpenAI, e reimplementá-lo à mão criaria
divergência silenciosa a cada atualização.

O modo estrito exige que campo `.optional()` seja também `.nullable()` — por isso os
opcionais usam `.nullish()`.

O SDK **não** executa a tool: o callback lança. Toda chamada passa pelo nosso executor,
que valida schema, normaliza erro e monta o envelope.
