# CASA ROXA · COMMERCE UX RC3-A.1

**Roteamento final e endurecimento de intenção** · staging · 2026-09-18

> Fecha os três findings abertos sobre o RC3-A. Staging apenas: nada deployado, nenhuma
> migration, catálogo de produção intocado.

---

## 1. Baseline

```
produção = casa-roxa-gestao:release-20260918-commerce-ux-rc2-cozinha-5db1fea · restarts 0
branch   = slice0-a · HEAD = b2fa32e (RC3-A) · árvore limpa
canários = RC1 builder PENDING · RC1 cupom PENDING · RC2 PENDING
Coxa     = 0 de 8 produtos e 0 de 4 combos na vitrine
```

---

## H1 — o link legado `?ponto=` preserva a intenção, não o formato

### Semântica histórica, provada no código (§2)

Não bastava o relatório. Conferido contra `f65cb9f` (o código anterior ao RC3-A):

```ts
// EncomendaClient.tsx:163-169, antes do RC3-A
const visibleCatalog = useMemo(
  () => (isPontoMode ? catalog.filter((it) => it.category === "CONGELADOS") : catalog),
  [catalog, isPontoMode],
);
```

```
modo PONTO aceitava: CONGELADOS — e só.
```

Um detalhe que a leitura do código acrescenta ao relatório: **o servidor nunca restringiu
categoria por ponto**. `createPublicOrderRequest` só valida que o `pickupPointId` existe e
está ativo, e força `deliveryMode = PICKUP`. O gate sempre foi este filtro do cliente.
Isso não muda a decisão, mas muda o que se pode afirmar: a regra é de apresentação.

### Destino final

```
/encomenda?ponto=<X>  →  307  →  /emporio/encomenda?ponto=<X>
```

E **não** mais por `/encomenda/assados`. O motivo é o encadeamento dos fatos: PONTO só
vendia congelados; congelados moram no Empório desde o RC2; logo o fluxo de assados nunca
teria item de ponto para vender. Passar por lá seria um pulo a mais até uma lista vazia.

Verificado em staging — `/encomenda?ponto=lencois` abre a encomenda do Empório, que diz
a verdade do momento: *"Ainda não há viagem marcada pra Minas. Assim que a próxima data
for definida, as encomendas abrem aqui."*

```
valor preservado      ✔   encoding preservado ✔ ("ponto com espaço" → ponto%20com%20espa%C3%A7o)
ponto desconhecido    ✔   segue o mesmo caminho; quem decide é a página de destino
sem loop              ✔   o destino não começa com /encomenda (teste explícito)
```

---

## §3 — `/encomenda/assados` não oferece mais PONTO

Elegibilidade medida pela regra histórica, agora numa função pura:

```ts
elegivelParaPontoParceiro(item) === (item.category === "CONGELADOS")
```

```
itens elegíveis a PONTO no catálogo de assados = 0 — e por construção, não por acaso:
o catálogo exclui CONGELADOS desde o RC3-A §6
```

Então a modalidade **não é apresentada**. Não é remoção do suporte: `EncomendaClient`
continua sabendo fazer PONTO inteiro, e a disponibilidade virou context-driven —
`pickupPoints.length > 0 && catalog.some(elegivelParaPontoParceiro)`. Se congelados
voltarem a um catálogo que use este componente, a opção reaparece sozinha.

Também corrigido: `?ponto=` na URL **não** força mais o modo PONTO quando ele não está
disponível — antes o cliente ficaria preso num modo sem botão para sair. Verificado:
`/encomenda/assados?ponto=lencois` abre em *Retirar no local*, com catálogo cheio e
apenas *Retirar* e *Delivery* como modalidades.

---

## H2 — o CTA de `SOB_ENCOMENDA` era largo demais

### A condição antiga

```ts
href={item.category === "EMPORIO" ? "/emporio/encomenda" : "/encomenda/assados"}
```

Para **os dados de hoje** isso acerta: em produção, os 28 `SOB_ENCOMENDA` da vitrine são
todos `EMPORIO`. Mas é um acerto por acidente: qualquer `CONGELADOS` ou `CASA_CHURRASCO`
marcado como sob encomenda — coisa que o admin cria em dois cliques — cairia no fluxo de
assados, contra a decisão do RC2. É defeito latente, não defeito vivo; registro assim.

### O resolvedor (§7)

`src/domain/public-order-destination.ts`, puro, sem framework:

```ts
publicOrderDestination(item, { viagemAberta }) →
  { tipo: "rota", href, rotulo } | { tipo: "indisponivel", aviso }
```

| item | destino |
|---|---|
| `EMPORIO` **com** viagem aberta | `/emporio/encomenda` · "Encomendar na próxima viagem" |
| `EMPORIO` **sem** viagem | *sem CTA* · "Sob encomenda — abre quando a próxima viagem para Minas for marcada." |
| `CONGELADOS` | `/emporio#congelados` · "Ver no Empório" |
| `CASA_CHURRASCO` | `/emporio#casa-churrasco` · "Ver no Empório" |
| qualquer prateleira de família nova | `/emporio` · "Ver no Empório" |
| famílias da cozinha | `/encomenda/assados` · "Fazer encomenda" |

**O status não entra na conta.** O discriminador é categoria + `requiresKitchen` — o
mesmo do merchandising do RC2. `SOB_ENCOMENDA` diz *como* o item é produzido ou comprado;
não diz onde ele mora comercialmente.

Há teste que varre `EMPORIO`, `CONGELADOS` e `CASA_CHURRASCO` nos dois estados de viagem
e falha se qualquer um apontar para `/encomenda/assados`.

---

## §8/§9 — o item de Minas aberto direto pelo Google

Os 28 `SOB_ENCOMENDA` estão fora da vitrine, mas **URL e sitemap continuam vivos** — é
isso que torna o caso real. Sem viagem aberta, a página de detalhe agora mostra o fato,
sem botão:

```
SOB ENCOMENDA
Queijo Parmesão Defumado
peça ~500g
R$ 47,00
Sob encomenda — abre quando a próxima viagem para Minas for marcada.
```

**Achado durante a validação em staging:** com o CTA removido, sobrava o parágrafo
*"Este item é preparado sob encomenda. Faça seu pedido com antecedência…"* — instrução
que o cliente não conseguia seguir. Ele agora só aparece quando existe caminho de fato.

Com viagem aberta, o mesmo item volta a oferecer *"Encomendar na próxima viagem"* →
`/emporio/encomenda`, e a explicação volta junto.

Provado contra o banco em `tests/integration/uxrc3-02-minas-direct-url.test.ts`, que
exercita a mesma fonte que a página lê (`listOpenSupplyTrips`):

```
sem viagem                  → viagemAberta=false → tipo "indisponivel"
com viagem AGENDADA futura  → viagemAberta=true  → /emporio/encomenda
viagem com cutoff vencido   → NÃO conta como aberta → volta a "indisponivel"
```

O contexto é lido nas duas páginas de detalhe (produto e combo) e passado aos cards do
Empório a partir do `nextTrip` que aquela página já calculava.

---

## H3 — o telefone do evento não tinha consumidor

```
antes: nome · telefone · data · pessoas · descrição
       lead persistence = NONE
       mensagem do WhatsApp = nome, data, pessoas, descrição
       telefone → não gravado, não enviado  ⇒  consumidor = NENHUM
depois: nome · data · pessoas · descrição
```

Atrito sem função, removido. O canal **é** o WhatsApp: quem manda a mensagem já se
identifica pelo próprio número. Não criei persistência para justificar o campo.

```
mensagem        = nome · data · pessoas · necessidade (inalterada no formato)
envio           = só pelo clique explícito do cliente
dado interno    = nenhum (sem id, rota, versão ou metadado de analytics)
analytics       = pedido_evento_whatsapp + origem — nunca PII
```

Sem sobras: o tipo `PedidoEvento` não tem mais o campo, não há validador de telefone
órfão, e o formulário não tem nenhum input `tel`/`inputmode="tel"` — há teste para cada
uma dessas três coisas.

---

## §14 — a impressão não foi reaberta

```
git diff HEAD -- src/domain/thermal-print.ts src/app/api/pdv/   = vazio
thermal-print (unit)      41 ✔
print-01-comanda (integr) 23 ✔
```

---

## §15 — contratos existentes revalidados

```
Hub = 4 portas · /encomenda = zero card de produto · /encomenda/assados = multi-item
CEP no DELIVERY ✔ · lead time 0 → sem copy / >0 → valor real ✔ · submissionId intocado ✔
Combo e Marmita abrem normalmente ✔ · console e log do servidor sem erro ✔
```

---

## §16 — Coxa

```
menções novas em src/ = 0 · ?combo=coxa = 0 · showInMenu alterado = 0
produção: 0 de 8 produtos e 0 de 4 combos na vitrine
```

---

## §17 — revisão adversarial

| tentativa | resultado |
|---|---|
| ponto legado tem pulo inútil | **não** — vai direto ao Empório; teste proíbe passar por assados |
| assados expõe PONTO morto | **não** — modalidade ausente; verificado também com `?ponto=` na URL |
| produto de Minas aponta para assados | **não** — resolvedor + teste que varre as três famílias |
| congelado aponta para assados | **não** — `/emporio#congelados` |
| Casa & Churrasco aponta para assados | **não** — `/emporio#casa-churrasco` |
| queda direta do Google em Minas oculto gera CTA morto | **não** — mostra o fato; sem botão |
| com SupplyTrip aberta ainda roteia errado | **não** — `/emporio/encomenda`, provado contra o banco |
| formulário pede informação sem uso | **não** — telefone removido, sem sobras |
| PII entra no analytics | **não** — só `origem`; teste varre os atributos |
| impressão regrediu | **não** — arquivos intocados, 23+41 verdes |
| Hub regrediu | **não** — 4 portas, zero catálogo, ponte factual |

Um achado real surgiu **durante** a revisão e foi corrigido antes de declarar pronto: o
parágrafo "faça seu pedido com antecedência" sobrevivendo num item que não tinha como ser
pedido.

---

## §18 — gates

```
targeted
  public-order-destination (unit)   15 ✔
  pedido-evento (unit)              11 ✔
  sob-encomenda-routing (comp)      11 ✔
  encomenda-hub (comp)              18 ✔
  encomenda-assados (comp)          10 ✔
  uxrc3-02-minas-direct-url (integ)  6 ✔
  thermal-print (unit)              41 ✔
  print-01-comanda (integ)          23 ✔

suítes completas
  unit         333 ✔ (31 arquivos)
  componentes  129 ✔ (16 arquivos)
  integração   603 ✔ (70 arquivos)
  segurança    189 ✔ (22 arquivos)
  tsc 0 · lint 0 · audit 0 e 0 · expected failures 0 · waiver 0
```

O flake `opsext-02` não apareceu nesta rodada; ele segue caracterizado no documento do
RC3-A, com tarefa própria aberta para corrigir o isolamento.

---

## §19 — produção

```
deploy 0 · UPDATE/INSERT/DELETE 0 · migration 0 · edição de catálogo 0
leituras: runtime, canários, censo de SOB_ENCOMENDA por categoria, viagem aberta
```

---

## DELIVERY

```
baseline                     = prod 5db1fea · HEAD b2fa32e · árvore limpa
                               canários RC1/RC2 PENDING · Coxa 0 na vitrine

legacy ponto historical semantics = modo PONTO aceitava SOMENTE CONGELADOS
                               (provado em f65cb9f: catalog.filter(category === "CONGELADOS"));
                               o servidor nunca restringiu categoria — o gate era do cliente
legacy ponto final redirect  = /encomenda?ponto=X → 307 → /emporio/encomenda?ponto=X
                               valor e encoding preservados · sem loop · nunca por assados

assados PONTO eligibility    = 0 itens elegíveis, por construção (congelados moram no Empório)
assados PONTO UI             = modalidade NÃO oferecida; ?ponto= não prende o cliente
                               no modo; suporte genérico do EncomendaClient preservado
                               e agora context-driven

SOB_ENCOMENDA old routing condition = category === "EMPORIO" ? /emporio/encomenda
                               : /encomenda/assados — correto para os dados de hoje,
                               largo demais por construção (um CONGELADOS/C&C sob
                               encomenda cairia nos assados)
final routing resolver       = publicOrderDestination(item, { viagemAberta }) — puro,
                               decide por categoria + requiresKitchen, nunca por status

direct Minas no-trip behavior  = sem CTA; texto factual sobre a próxima viagem; o
                               parágrafo "faça seu pedido" também some (achado da revisão)
direct Minas open-trip behavior = "Encomendar na próxima viagem" → /emporio/encomenda

event fields before          = nome · telefone · data · pessoas · descrição
event fields after           = nome · data · pessoas · descrição
phone consumer before        = NENHUM (não gravado, não enviado)

event WhatsApp               = wa.me de Settings.whatsappNumber, aberto só pelo clique
analytics PII                = nenhuma — apenas origem

print regression             = nenhuma; arquivos intocados; 23 + 41 verdes

Hub                          = 4 portas, zero catálogo, ponte factual ao Empório
assados                      = multi-item, PICKUP e DELIVERY
CEP                          = presente e exigido no DELIVERY
lead time                    = 0 → sem copy · >0 → valor real
idempotency                  = submissionId intocado, suíte verde

Coxa public                  = 0

targeted                     = 15 + 11 + 11 + 18 + 10 + 6 + 41 + 23 — todos verdes
integration                  = 603 ✔ (70 arquivos)
unit                         = 333 ✔ (31 arquivos)
components                   = 129 ✔ (16 arquivos)
security                     = 189 ✔ (22 arquivos)
tsc                          = 0
lint                         = 0
audit                        = 0 e 0

production mutations         = 0

reviewer verdict             = 11 tentativas de quebrar, nenhuma procedeu; 1 achado real
                               corrigido antes de declarar pronto
final verdict                = COMMERCE UX RC3-A.1 = READY FOR PROD RC BUILD
```

**PARADO.** RC não buildado. Nada deployado. Coxa não iniciada.
