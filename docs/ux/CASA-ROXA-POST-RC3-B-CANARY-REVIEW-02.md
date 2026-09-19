# CASA ROXA · POST RC3-B · WEEKEND NATURAL CANARY REVIEW

**2026-09-19 17:54Z · sábado, 14:54 em São Paulo** · produção **somente leitura**

> Resumo honesto antes dos números: **o fim de semana que este GO pede para revisar ainda
> não aconteceu.** A publicação entrou às 13:51 SP de sábado — 4 minutos depois da última
> venda do dia e 9 minutos antes de a cozinha fechar. Domingo ainda não começou.

---

## 1. Drift (§1)

```
revision        3add1d7                            ✔
ImageID         sha256:91bf4d19991a…               ✔
migrations      67                                 ✔
fingerprint     d8b839d9642163a286a6168dd74ab2a9   ✔
visíveis        88                                 ✔
Coxa públicos   3                                  ✔
produtos        240
restarts        0
uptime desde    2026-09-19T16:51:57Z  (o próprio swap — nunca reiniciou)
health          / · /cardapio · /encomenda/combos · /encomenda/assados = 200
catálogo alterado desde o deploy    0 produtos
```

Sem drift, nada a caracterizar antes de olhar vendas.

---

## 2. A linha do tempo que explica tudo

Horários de São Paulo:

```
07h     1 venda     R$ 140,00
08h     1 venda     R$  36,00
10h     1 venda     R$  61,00
11h     6 vendas    R$ 337,70
12h     6 vendas    R$ 232,90     ← última encomenda do dia: 12:55
13h     2 vendas    R$ 127,90     ← última venda do dia: 13:47
        ─────────────────────
        17 vendas   R$ 935,50     (16 delas com item de assado)

13:51   PUBLICAÇÃO DA COXA  ← aqui
14:00   cozinha de sábado FECHA (SAB 07:00–14:00)
14:54   agora

domingo 07:00–13:00 — ainda não começou
```

O sábado comercial inteiro aconteceu **antes** da publicação. A Coxa ficou visível por
9 minutos de janela de cozinha, já depois do movimento ter terminado.

---

## 3. Atividade natural desde o RC3-B (§2/§3)

```
OrderRequests novos   0
Sales novas           0
vendas por canal      (nenhuma linha)
```

```
Coxa e Sobrecoxa — 2 un.   pedidos 0 · vendas 0
Coxa e Sobrecoxa — 4 un.   pedidos 0 · vendas 0
Coxa e Sobrecoxa — 6 un.   pedidos 0 · vendas 0
views                      DESCONHECIDO — não existe tracking de visualização
```

**Não se conclui desinteresse a partir de zero venda**, porque não há dado de visualização
e porque a vitrine esteve exposta a praticamente nenhum tráfego comercial.

---

## 4. Atribuição (§4)

Nada a classificar: não houve nenhuma ocorrência para atribuir a canal nenhum
(`PUBLIC WEB / BUILDER`, `MANUAL / PDV`, `WHATSAPP`, `OTHER`).

Fica valendo a disciplina para quando houver: a primeira venda dos SKUs de porção só conta
como prova da vitrine nova se vier **pelo site/montador**. Venda manual no PDV não prova
conversão da publicação.

---

## 5. Canários (§5/§6/§7)

```
Coxa 2 canary     PENDENTE
Coxa 4 canary     PENDENTE
Coxa 6 canary     PENDENTE
thermal canary    PENDENTE
```

Nenhuma Coxa chegou à cozinha; nenhuma impressão foi disparada artificialmente.

---

## 6. Mix do fim de semana (§8)

```
total orders (desde o deploy)     0
total sales  (desde o deploy)     0
roast-category sales              16 — TODAS antes da publicação
Coxa traditional orders           0
Coxa traditional sales            0

2un / 4un / 6un                   0 / 0 / 0
standard builder                  0
customized builder                0
```

```
INSUFFICIENT SAMPLE
```

Nenhum ranking de tamanho é possível, e nenhum será insinuado.

---

## 7. Recheada — contexto histórico mantido separado (§9/§10)

```
sinal histórico de demanda   8 de 13 vendas da família Coxa no período medido
                             (02/08 → 13/09, LOJA · WHATSAPP · OUTRO, por peso)
```

Isso continua sendo **sinal de demanda**, e não autorização. A prontidão para publicar
segue bloqueada:

```
porção/peso padronizados       NÃO — todas as vendas foram por peso variável
capacidade/mão de obra medida  NÃO avaliada
foto adequada                  NÃO verificada
confiança de custo atual       NÃO verificada
economia do formato público    NÃO medida
```

### Portão de reabertura (§10)

A condição mais direta — "a Coxa tradicional recebe demanda natural" — **não foi
satisfeita**: ela ainda não teve um único pedido, porque ainda não teve exposição real.

```
stuffed = HOLD
```

---

## DELIVERY

```
prod baseline              = 3add1d7 · 67 migrations · restarts 0 · health 200
                             fingerprint d8b839d9642163a286a6168dd74ab2a9 · 88 visíveis
                             Coxa públicos 3 · catálogo alterado desde o deploy = 0

weekend OrderRequests      = 0 desde a publicação
weekend Sales              = 0 desde a publicação
                             (sábado teve 17 vendas / R$ 935,50, TODAS antes das 13:51)

Coxa 2 orders/sales        = 0 / 0        canal = n/a      canary = PENDENTE
Coxa 4 orders/sales        = 0 / 0        canal = n/a      canary = PENDENTE
Coxa 6 orders/sales        = 0 / 0        canal = n/a      canary = PENDENTE
thermal canary             = PENDENTE

standard vs customized     = indisponível (0 pedidos pelo montador)
size mix                   = indisponível

attribution confidence     = n/a — nenhuma ocorrência para atribuir
sample sufficiency         = INSUFFICIENT SAMPLE
                             causa: publicação às 13:51 SP, 4 min após a última venda de
                             sábado e 9 min antes de a cozinha fechar; domingo não começou

stuffed historical signal   = 8 de 13 vendas da família Coxa (02/08 → 13/09), por peso
stuffed publication readiness = HOLD — porção/peso, capacidade, foto, custo e economia
                                do formato público seguem não medidos; e a tradicional
                                ainda não recebeu demanda natural

runtime issues             = 0 (0 erros · 0 5xx · 0 restarts · uptime desde o swap)
business issues            = 0

production mutations       = 0

final verdict              = RC3-B WEEKEND SIGNAL = INSUFFICIENT SAMPLE
                             NO PRODUCT CHANGE REQUIRED
recommended next step      = repetir esta revisão depois de domingo (cozinha 07:00–13:00 SP),
                             que é a primeira janela comercial real com a Coxa publicada
```

**PARADO.**
