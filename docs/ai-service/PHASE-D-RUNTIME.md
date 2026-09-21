# Fase D — runtime tool-grounded (read-only)

## Decisões

### Paridade de combo (§3) — opção A, generalizar

A Fase C deixou uma inconsistência: menu e busca listavam combos, mas detalhe, foto e
link só resolviam `Product`. "O que vem no Combo Frango?" — uma oferta real de R$ 99,90 —
devolvia `NOT_AVAILABLE`.

Escolhi **generalizar** `resolverPublico` em vez de criar quatro tools `cx_get_combo_*`:
são as mesmas perguntas sobre outro tipo de item, e duplicar a API dobraria a superfície
sem responder nada novo.

Onde combo tem semântica própria (§4), ela entrou no lugar certo: `contents` no detalhe,
preenchido só para `kind=COMBO`. Apenas nome e quantidade — `ComboItem` carrega
`unitCostSnapshot` e `totalCost`, que nunca chegam perto do cliente.

### Renomear `cx_get_availability` (§7) — sim

Novo nome: **`cx_get_fulfillment_availability`**.

Não é estética. "availability" convida o modelo a ler a tool como "está disponível?" — e
ela explicitamente **não** confirma estoque (`inventoryConfirmed` é sempre `null`). Um
nome que promete mais do que entrega é um convite à alucinação. O novo nome, mais a
descrição que diz o que a tool **não** estabelece, reduzem risco real de interpretação.

### Semântica de disponibilidade (§6) — quatro conceitos, nunca um booleano

```
listedForSale      · autoritativo
dateEligibility    · autoritativo
requiresKitchen    · autoritativo
inventoryConfirmed · NULL — não existe autoridade
```

O guardião bloqueia "temos em estoque" enquanto `inventoryConfirmed` for nulo. Deixa
passar "está no nosso cardápio" — que é o fato que se sabe.

## Disposição do atendente legado

| Parte de `attendant.service.ts` | Decisão |
|---|---|
| `normalizePhone` | **KEEP** — testada em 1 499 eventos reais |
| persistência de conversa/mensagem | **KEEP** |
| captura de origem (anúncio) | **KEEP** |
| `HANDOFF_PATTERNS` / `doHandoff` | **KEEP** |
| `buildLiveContext` | **REFACTOR feito na Fase C** (vazamento fechado); **REMOVE na troca de runtime** |
| invocação do modelo legado | **REMOVE na troca** — substituída por `agent.ts` |
| gate de telefone fail-open | **REMOVE na troca** — substituído pelo modo de rollout |

**Nada foi apagado.** O legado continua intacto e é ele que roda em produção; o runtime
novo existe em paralelo e só é exercitado por teste e harness. Sem dois cérebros no mesmo
turno elegível (§57): a seleção de runtime é explícita, e produção não conhece o novo.

## Limites do loop (§13)

```
maxTurnosDoModelo       4    pesquisar, refinar e responder cabe em 4
maxToolsPorTurno        8    acima disso não é pesquisa, é desorientação
maxRepeticoesIdenticas  2    mesma tool + mesmos args = loop, não progresso
historico              12    nunca a conversa inteira
```

Estourou qualquer um → fallback seguro + handoff. Nunca continua indefinidamente.

## Ordem dos passos — e por que importa

```
elegibilidade → takeover → MODELO → tools → guardião → saída
```

Elegibilidade e takeover vêm **antes** do modelo. Uma conversa entregue a humano ou uma
mensagem de backlog não deve custar uma chamada paga. Os testes provam
`vezesChamado === 0` nos dois casos.

## Chave da OpenAI

```
EXTERNAL_CONFIGURATION_REQUIRED · OPENAI_API_KEY
```

Ausente em todos os `.env` e no ambiente. Lida do ambiente no momento da chamada, nunca
guardada em campo, nunca logada, nunca commitada.

Isso bloqueia **apenas** a avaliação com modelo real. O runtime inteiro é provado com
provedor falso, que deixa o teste roteirizar o modelo — inclusive mal comportado. Com o
modelo real não dá para exigir que ele erre sob demanda, e é justamente o erro sendo
barrado que precisa de prova.

**`READY FOR LIVE OPENAI EVAL` ≠ `LIVE MODEL VALIDATED`.**
