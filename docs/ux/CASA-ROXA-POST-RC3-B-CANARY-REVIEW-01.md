# CASA ROXA · POST RC3-B · NATURAL CANARY REVIEW #1

**2026-09-19 17:48Z** (14:48 em São Paulo) · ~57 min após o deploy · produção **somente leitura**

---

## 1. Drift (§1)

```
revision        3add1d7                ✔
ImageID         sha256:91bf4d19991a…   ✔
migrations      67                     ✔
restarts        0
uptime desde    2026-09-19T16:51:57Z   (o próprio swap — nunca reiniciou)
health          / · /cardapio · /encomenda/combos · /encomenda/assados = 200
fingerprint     d8b839d9642163a286a6168dd74ab2a9   ✔ esperado
visíveis        88                                  ✔ esperado
produtos        240
Coxa públicos   3
catálogo alterado desde o deploy   0 produtos
erros de runtime / 5xx             0 / 0
```

Sem drift e sem mudança administrativa a separar: o catálogo não foi tocado desde o deploy.

---

## 2. Atividade natural desde o RC3-B (§2)

```
OrderRequests novos   0
Sales novas           0
```

A última venda de produção foi **16:47:29Z — quatro minutos antes** do swap (16:51:56Z).
Ou seja: **nenhum tráfego real passou pelo runtime novo ainda**. Sábado de manhã em Jaú
ainda não começou.

---

## 3. Canários (§3/§4/§5)

```
Coxa 2 canary        PENDENTE
Coxa 4 canary        PENDENTE
Coxa 6 canary        PENDENTE
thermal canary       PENDENTE
```

Nada foi fabricado para fechar status.

### Um dado que vale registrar: os 3 SKUs publicados nunca venderam

```
Coxa e Sobrecoxa — 2 un.    vendas na história = 0
Coxa e Sobrecoxa — 4 un.    vendas na história = 0
Coxa e Sobrecoxa — 6 un.    vendas na história = 0
```

É o esperado — estavam ocultos desde sempre. O efeito colateral é bom: o baseline é limpo,
então **a primeira venda de qualquer um dos três é atribuível, sem ambiguidade, à
publicação de hoje**.

---

## 4. Sinal de produto (§6) — lido do que já existe

Não há tabela interna de visualização ou clique (`WaWebhookEvent`, `SalesEvent`,
`CustomerSession` não são analytics de vitrine). Nenhum analytics novo foi adicionado.
Logo, o único sinal disponível é pedido/venda — e ele é zero para os três SKUs.

### O que o histórico de Coxa mostra (tudo **anterior** ao RC3-B)

13 vendas, nenhuma dos SKUs publicados:

| variante | vendas | período | canais | faixa |
|---|---|---|---|---|
| Coxa e Sobrecoxa **Recheada Assada** | **8** | 02/08 → 13/09 | LOJA · WHATSAPP · OUTRO | R$ 19,00 – 85,53 |
| Coxa e Sobrecoxa Assada por kg | 4 | 08/08 → 19/09 | LOJA · WHATSAPP | R$ 17,24 – 44,90 |
| Coxa e Sobrecoxa Temperada Crua (congelada) | 1 | 11/08 | LOJA | R$ 27,90 |

Mais 1 encomenda (08/08, SEMANAL, ENTREGUE) — também da recheada.

```
mix de tamanho observado      indisponível (0 vendas dos SKUs de porção)
customização observada        indisponível (0 pedidos pelo montador)
ticket médio dos 3 SKUs       indisponível
cancelamentos                 0
```

---

## 5. Decision gate da recheada (§7) — NÃO proposta

O histórico mostra que a **recheada é a Coxa que vende hoje** (8 de 13), sem nunca ter tido
vitrine. Isso é evidência de demanda real, e é honesto dizer.

Mas o §7 pede mais do que demanda, e o resto **não está satisfeito**:

```
demanda real              SIM — 8 vendas + 1 encomenda, em 6 semanas
capacidade operacional    não avaliada
padronização de peso      NÃO — todas as vendas são por PESO variável
                          (0,38 · 0,50 · 0,55 · 1,00 · 1,09 · 1,71 kg)
                          é exatamente o problema que o formato de porção resolve,
                          e não há nenhum dado ainda sobre o formato de porção funcionar
foto                      não verificada neste GO
confiança de custo        não verificada neste GO
```

E o principal: a Coxa tradicional **ainda não tem um único pedido real**. Abrir a próxima
variante agora seria decidir sobre um formato que ninguém testou. **Nenhuma ação proposta.**

---

## DELIVERY

```
prod baseline              = 3add1d7 · 67 migrations · restarts 0 · health 200
                             fingerprint d8b839d9642163a286a6168dd74ab2a9 · 88 visíveis
                             catálogo alterado desde o deploy = 0

natural orders since RC3-B = 0
natural sales since RC3-B  = 0
                             (última venda: 16:47:29Z, 4 min ANTES do swap)

Coxa 2 canary              = PENDENTE
Coxa 4 canary              = PENDENTE
Coxa 6 canary              = PENDENTE
thermal canary             = PENDENTE

observed size mix          = indisponível (0 vendas dos SKUs de porção)
observed customization     = indisponível (0 pedidos pelo montador)

runtime issues             = 0 (0 erros · 0 5xx · 0 restarts · uptime desde o swap)
business issues            = 0

production mutations       = 0

final verdict              = RC3-B NATURAL CANARIES = PENDING · NO ACTION REQUIRED
```

**PARADO.** Coxa recheada não iniciada.
