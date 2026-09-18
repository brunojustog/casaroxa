# CASA ROXA · COMMERCE UX RC3-A.2

**Fluxo do ponto parceiro + contrato de destino de pedido** · staging · 2026-09-18

> Staging apenas: nada deployado, nenhuma migration, catálogo de produção intocado.

---

## 1. A jornada real do ponto, rastreada (§1)

Call graph, lido no código — não inferido pelo nome da rota.

### `/encomenda?ponto=X` (antes do RC3-A)

```
EncomendaClient, modo PONTO
  catálogo    = catalog.filter(it => it.category === "CONGELADOS")
  POST        = /api/public/order-request  SEM kind  → default SEMANAL
                pickupPointId preenchido · supplyTripId ausente
  servidor    = createPublicOrderRequest → valida o ponto (ativo) e força PICKUP
                entra no ramo da viagem SÓ quando kind === "EMPORIO"
```

**Nenhuma dependência de `SupplyTrip`.** Essa é a capacidade histórica.

### `/emporio/encomenda?ponto=X` (o destino que o RC3-A.1 passou a usar)

```
catálogo    = prisma.product.findMany({ category: "EMPORIO" })   ← sem CONGELADOS
gate        = trips.length === 0  →  o cliente NEM É RENDERIZADO
POST        = kind: "EMPORIO" + supplyTripId obrigatório
```

Ou seja: catálogo errado **e** bloqueio total sem viagem.

---

## 2. Contrato histórico — e uma correção ao que o RC3-A.1 afirmou

```
UI antiga       = CONGELADOS, e só (provado em f65cb9f)
OrderRequest    = kind SEMANAL · deliveryMode PICKUP (forçado) · pickupPointId · supplyTripId NULL
```

**Correção.** O RC3-A.1 registrou que *"o servidor nunca restringiu categoria por ponto"*.
**Isso está errado.** Eu havia procurado a validação só perto da resolução do
`pickupPointId`; ela existe mais adiante em `order-request.service.ts`:

```ts
if (pickupPoint && input.kind !== "EMPORIO") {
  // rejeita combos e qualquer produto fora de CONGELADOS/EMPORIO
}
```

Então são **duas** regras, e ambas existiam desde sempre:

```
vitrine   = CONGELADOS            (o que o cliente vê)
servidor  = CONGELADOS + EMPORIO, nenhum combo   (o que ele aceita gravar)
```

A vitrine é a mais estreita de propósito; o servidor é a autoridade. As duas seguem
intactas — não relaxei uma para casar com a outra.

---

## 3–4. Teste de capacidade comercial — e a classificação

Fixture em staging: `PickupPoint "Ponto Lençóis"` ativo · **SupplyTrip NONE** ·
2 congelados ativos e visíveis.

**Antes da correção:**

```
/encomenda?ponto=lencois → /emporio/encomenda?ponto=lencois
→ "Ainda não há viagem marcada pra Minas."
→ sem catálogo, sem formulário, sem envio
```

```
PONTO_REGRESSION_CONFIRMED
```

Não é degradação. É uma capacidade comercial existente que deixou de funcionar: o
cliente **não conseguia** encomendar congelados para o ponto parceiro.

**Depois da correção**, a jornada completa foi executada de verdade na interface —
escolher itens, preencher dados, enviar. O que ficou no banco:

```
number 27593 · kind = SEMANAL · deliveryMode = PICKUP
pickupPointId = stg-pt-lencois
supplyTripId  = NULL            ← nenhuma viagem a Minas envolvida
status = PENDENTE · 2 itens: Coxinha congelada x2 · Torta congelada x1
```

```
PONTO_CAPABILITY_RESTORED
```

---

## 5–7. O que foi feito

`/emporio/encomenda` passou a ter **duas semânticas explícitas**, decididas por `?ponto=`:

```
com ?ponto= válido  → fluxo do PONTO PARCEIRO: congelados, sem SupplyTrip
sem ?ponto=         → encomenda de MINAS, atrelada à viagem (inalterada)
```

A URL continua a mesma, como o §7 preferia. O que mudou é a página assumir a semântica
certa quando o ponto está presente — e o catálogo vir de uma função pura nova,
`pontoParceiroCatalog(menu)`, que devolve exatamente o contrato histórico.

Nada foi acoplado: o ramo do ponto não consulta `SupplyTrip` e o ramo de Minas não mudou
uma linha.

### §8 — ponto inexistente ou desativado

```
/encomenda?ponto=nao-existe  →  "Não encontramos esse ponto de retirada — ele pode ter
                                 saído de operação."  + [Ver o Empório] [Encomendar de Minas]
ponto desativado (active=false) → mesmo tratamento
```

Verificado em staging nos dois casos. **Não cai na viagem de Minas por acidente** — o
cliente escolhe conscientemente para onde ir.

### §9 — o catálogo do ponto não foi ampliado

```ts
pontoParceiroCatalog(menu) = itens PRODUTO com category === "CONGELADOS"
```

Minas sob encomenda, Casa & Churrasco e combos **não** entraram só porque agora todos
moram comercialmente no Empório. Mudança de IA não autoriza ampliar fulfillment — há
teste para cada uma dessas três exclusões.

---

## 10. Semântica do pedido e autoridade do servidor

```
pickupPointId    preservado   ·  idempotência (submissionId)  preservada
quantidade       preservada   ·  identidade do produto        preservada
preço            resolvido no servidor (o client nunca dita)  ·  validação no servidor
```

O servidor **já** fazia o enforcement (§2), então não havia o que fortalecer: a proteção
nunca foi apenas client-side, ao contrário do que o RC3-A.1 registrou. Nenhuma regra
nova, nenhum hardcode de Lençóis, nenhuma migration.

O payload enviado não carrega categoria nenhuma — a recusa de item de cozinha vem de
consulta ao banco pelo id. Há teste afirmando as duas coisas.

---

## 11. Matriz permanente do ponto

`tests/integration/uxrc3-03-ponto-parceiro.test.ts`, contra o serviço real:

| caso | esperado | resultado |
|---|---|---|
| ponto ativo + congelado + **sem** SupplyTrip | sucesso | ✔ `supplyTripId = NULL` |
| ponto ativo + congelado + **com** SupplyTrip aberta | sucesso, independente da viagem | ✔ `supplyTripId = NULL` |
| ponto **inativo** | recusa | ✔ "Ponto de retirada indisponível" |
| ponto **desconhecido** | recusa | ✔ mesma recusa |
| item de **cozinha** pelo ponto | recusa | ✔ "No ponto parceiro entregamos só congelados…" |
| Minas `SOB_ENCOMENDA` na vitrine do ponto | não pode vazar | ✔ ausente do catálogo |
| combos na vitrine do ponto | não podem entrar | ✔ só `PRODUTO` |
| mesmo `submissionId`, mesmo pedido | uma encomenda (replay) | ✔ mesmo id, 1 linha |
| mesmo `submissionId`, pedido diferente | recusa, sem duplicar nem sobrescrever | ✔ conflito, 1 linha |

---

## 12. Decisão do redirect

`/emporio/encomenda?ponto=X` agora **suporta o contrato de ponta a ponta** — provado pela
encomenda real criada em staging. Então o redirect direto fica:

```
/encomenda?ponto=X  →  307  →  /emporio/encomenda?ponto=X
```

O critério não foi a estética da URL: foi a intenção original do cliente preservada de
ponta a ponta.

---

## 13–15. Auditoria dos call-sites e a precondição escondida

```
destinoDeItemSobEncomenda — 2 chamadores:
  src/components/public/MenuItemCard.tsx:23
  src/components/public/MenuItemDetail.tsx:23
renderizados por: /cardapio · /cardapio/produto/[id] · /cardapio/combo/[id] · /emporio
```

**Pergunta crítica do §13:** um item `EMPORIO` com `status = ATIVO`, de pronta entrega,
pode chegar ao resolvedor? **Sim, chega** — `/emporio` renderiza `minasProntaEntrega`
com o mesmo componente. Na prática o resultado nunca era usado (o JSX só o consultava
quando `item.sobEncomenda`), mas a precondição era **invisível no caller**: bastava
alguém usar o retorno sem o guarda para um queijo comprável virar "abre quando a próxima
viagem for marcada".

Corrigido colocando a precondição **no tipo** (§15):

```ts
destinoDeItemSobEncomenda(
  item: { category, requiresKitchen, sobEncomenda },
  { viagemAberta },
): { tipo: "rota" … } | { tipo: "indisponivel" … } | { tipo: "compra_normal" }
```

Pronta entrega devolve `compra_normal` — impossível cair no ramo da viagem. A função
também foi renomeada de `publicOrderDestination` para dizer a que universo se aplica, e
os dois componentes agora decidem pelo `tipo`, sem repetir a condição.

---

## 16–17. Invariantes preservados

```
EMPORIO ATIVO pronta entrega, sem viagem  → compra normal (carrinho), sem "abre quando a viagem…"
EMPORIO SOB_ENCOMENDA, sem viagem         → estado factual, sem CTA morto
EMPORIO SOB_ENCOMENDA, com viagem válida  → /emporio/encomenda
```

O comportamento aprovado no RC3-A.1 para Minas sob encomenda não foi reaberto.

---

## 18–19. Evento, impressão, Hub e assados

```
evento   = não tocado · testes verdes (11)
impressão = não tocada · thermal-print 41 ✔ · print-01-comanda 23 ✔
Hub      = 4 portas, zero grade de produto ✔
assados  = multi-item, PICKUP e DELIVERY, sem PONTO morto ✔
CEP · lead time · submissionId ✔
```

Um ajuste colateral em `EncomendaClient`: no fluxo do ponto, o atalho "Ver queijos, doces
e quitutes do empório →" apontava para a **própria página**. A explicação ficou; o link
para si mesmo saiu (`ehFluxoDoPonto`).

---

## 20. Coxa

```
menções novas em src/ = 0 · ?combo=coxa = 0 · showInMenu alterado = 0
produção: 0 de 8 produtos e 0 de 4 combos na vitrine
```

---

## 21. Revisão adversarial

| tentativa | resultado |
|---|---|
| PONTO legado não permite mais comprar congelado | **era verdade — corrigido**; encomenda real criada |
| estado "sem viagem" de Minas bloqueia o pedido do ponto | **não** — o ramo do ponto não consulta SupplyTrip |
| SupplyTrip controla o ponto parceiro | **não** — provado com e sem viagem aberta |
| item de cozinha passa contrabandeado pelo ponto | **não** — servidor recusa por consulta ao banco |
| ponto inválido é aceito | **não** — inativo e desconhecido recusados no servidor e na UI |
| EMPORIO de pronta entrega vira indisponível | **não** — `compra_normal` pelo tipo |
| o resolvedor tem precondição escondida | **tinha — corrigida**, agora está no tipo |
| Hub regrediu | **não** |
| evento regrediu | **não** |
| impressão regrediu | **não** |
| Coxa vazou | **não** |

Dois achados reais durante a revisão, ambos corrigidos antes de declarar pronto: o
autolink do bloco do ponto e a precondição invisível do resolvedor.

---

## 22. Gates

```
targeted
  ponto ponta a ponta (integração)      11 ✔
  destino / precondição (unit)          16 ✔
  roteamento sob encomenda (comp)       13 ✔
  Minas URL direta (integração)          6 ✔
  Hub (comp)                            18 ✔
  assados (comp)                        10 ✔
  evento (unit)                         11 ✔
  thermal-print (unit)                  41 ✔
  print-01-comanda (integração)         23 ✔

suítes completas
  unit         336 ✔ (31 arquivos)
  componentes  131 ✔ (16 arquivos)
  integração   614 ✔ (71 arquivos)
  segurança    189 ✔ (22 arquivos)
  tsc 0 · lint 0 · audit 0 e 0 · expected failures 0 · waiver 0
```

---

## DELIVERY

```
historical PONTO contract     = UI: CONGELADOS e só · OrderRequest: kind SEMANAL,
                                deliveryMode PICKUP forçado, pickupPointId, supplyTripId NULL
                                servidor: rejeita combos e produtos fora de CONGELADOS/EMPORIO
                                (CORREÇÃO ao RC3-A.1, que afirmou não haver validação no servidor)

/emporio/encomenda actual contract = catálogo category="EMPORIO"; POST kind="EMPORIO"
                                com supplyTripId obrigatório
SupplyTrip dependency         = TOTAL no ramo de Minas (sem viagem o cliente nem é
                                renderizado) · NENHUMA no ramo do ponto

no-trip frozen point journey before = IMPOSSÍVEL — PONTO_REGRESSION_CONFIRMED
no-trip frozen point journey after  = encomenda real criada em staging:
                                kind SEMANAL · pickupPointId preenchido · supplyTripId NULL
                                2 itens congelados · PONTO_CAPABILITY_RESTORED

PONTO catalog                 = pontoParceiroCatalog(menu) = PRODUTO + category CONGELADOS
                                (sem Minas, sem C&C, sem combos)
server enforcement            = já existia e foi preservado; nenhuma regra nova,
                                nenhum hardcode de ponto, nenhuma migration

legacy redirect final         = /encomenda?ponto=X → 307 → /emporio/encomenda?ponto=X
                                (mantido: o destino agora suporta o contrato)

active point                  = fluxo do ponto, com o ponto preselecionado
inactive point                = recusa factual + escolha (Empório ou Minas)
unknown point                 = mesma recusa factual; nunca cai na viagem por acidente

publicOrderDestination call sites = 2 (MenuItemCard, MenuItemDetail), em 4 páginas;
                                renomeado para destinoDeItemSobEncomenda
resolver precondition         = agora no TIPO: recebe sobEncomenda e devolve
                                "compra_normal" para pronta entrega

ready-stock Empório           = compra normal preservada, sem viagem aberta
Minas SOB_ENCOMENDA           = sem viagem → estado factual · com viagem → /emporio/encomenda

Event regression              = nenhuma (11 ✔)
Print regression              = nenhuma (41 + 23 ✔, arquivos intocados)
Hub regression                = nenhuma (18 ✔)

Coxa public                   = 0

targeted                      = 11 + 16 + 13 + 6 + 18 + 10 + 11 + 41 + 23 — todos verdes
integration                   = 614 ✔ (71 arquivos)
unit                          = 336 ✔ (31 arquivos)
components                    = 131 ✔ (16 arquivos)
security                      = 189 ✔ (22 arquivos)
tsc                           = 0
lint                          = 0
audit                         = 0 e 0

production mutations          = 0

reviewer verdict              = 11 tentativas; 1 confirmou o blocker (corrigido), 1 revelou
                                a precondição escondida (corrigida), as demais não procederam
final verdict                 = COMMERCE UX RC3-A.2 = READY FOR PROD RC BUILD
```

**PARADO.** RC não buildado. Nada deployado. RC3-B não iniciado.
