# CASA ROXA · COMMERCE UX RC3 — DISCOVERY

**Encomenda Hub + prontidão de negócio da Coxa/Sobrecoxa** · 2026-09-18 · runtime `5db1fea`

> Discovery, análise de negócio e desenho técnico. **Nada implementado, nada deployado,
> nada alterado.** Produção foi lida, nunca escrita. Todo número aqui veio do banco de
> produção ou do código em execução; onde o dado não existe, está escrito que não existe.

---

## 1. Estado atual de produção (somente leitura)

```
runtime   = casa-roxa-gestao:release-20260918-commerce-ux-rc2-cozinha-5db1fea
/app/COMMIT = commit=5db1fea · lock 38d121c7… · build 2026-09-18T17:39:52Z
status    = running · restarts = 0 · no ar desde 17:55:51Z
health    = / /cardapio /emporio /encomenda /encomenda/combos /encomenda/marmitas
            /checkout = 200 · admin = 307
erros     = 5 linhas em 60 min, todas a mesma sonda pré-existente
            ("Server Reference ID … Received \"x\"") — 0 erro real do app
```

### Canários

```
requestedCouponCode não-nulo         = 0
OrderRequests desde o deploy do RC1  = 0
Sales desde o deploy do RC1          = 0
OrderRequests desde o RC2 REV-B      = 0
Sales desde o RC2 REV-B              = 0
totais: OrderRequest = 36 · Sale = 202
```

```
RC1 builder canary          = PENDING
RC1 scheduled coupon canary = PENDING
RC2 canaries                = PENDING (nenhum tráfego de compra desde o deploy)
```

Nada foi fabricado. Não há canário para adjudicar.

---

## 2. Dívida de teste da impressão (`ac1c419`)

`ac1c419` entrou sem suíte. O RC2 REV-B validou funcionalmente, mas com um arquivo
avulso que foi removido. Hoje **não existe nenhum teste permanente** cobrindo impressão:
as suítes existentes cobrem os funis (`builder-engine`, `monte-combo-deeplink`,
`monte-marmita`, `builder-payload`) e o domínio da marmita, nunca as rotas de comanda.

### Achado novo: a linha do item estoura o papel

Medi a fórmula real do código (`NOME_MAX = max(8, floor(W/2) − 2)`, linha montada como
`qty + " " + name.slice(0, NOME_MAX)`, tudo em letra dobrada = 2 colunas por caractere):

| quantidade | nome | papel 42 (80 mm) | papel 32 (58 mm) |
|---|---|---|---|
| `1x` | Costela 1kg | 28 col — cabe | 28 col — cabe |
| `2x` | Coxa e Sobrecoxa — 6 un. | **44 col — estoura** | **34 col — estoura** |
| `1x` | Coxa e Sobrecoxa Recheada Assada | **44 col — estoura** | **34 col — estoura** |
| `0,440kg` | Coxa e Sobrecoxa Recheada Assada | **54 col — estoura** | **44 col — estoura** |
| `1,250kg` | Coxa e Sobrecoxa Assada por kg | **54 col — estoura** | **44 col — estoura** |

Duas causas distintas:

1. **O espaço entre quantidade e nome não entra no orçamento.** `NOME_MAX` desconta 2
   caracteres para um prefixo de 2 (`2x`), mas a linha usa `qty + espaço + nome` = 3.
   Todo nome que atinge o limite estoura **exatamente 2 colunas**. Isso é
   **pré-existente** e já acontece hoje com nomes longos (apareceu na validação do
   RC2 REV-B: `2x zzcomanda-Marm`). Consequência prática: a térmica quebra a linha
   sozinha, então não se perde informação — fica feio, não errado.
2. **Quantidade por peso quebra de verdade.** `qty()` devolve `0,440kg` (7 caracteres)
   quando a quantidade não é inteira. Aí a linha vai a **54 colunas num papel de 42**.
   Isso é exatamente o caso da Coxa recheada, que é vendida **por kg**.

Não é gatilho de rollback — é dívida que **precisa ser paga antes** de publicar uma
família vendida por peso.

### Plano de teste permanente (para o GO de implementação — não implementado aqui)

Arquivo sugerido: `tests/integration/print-01-comanda.test.ts` (integração, porque a
rota consulta o banco; `auth` mockado como no arquivo de verificação já usado).

| # | o que prova | por que existe |
|---|---|---|
| 1 | `w=42` renderiza cabeçalho, `ENCOMENDA ER-n`, modo, cliente, régua de 42 | contrato do cupom do caixa |
| 2 | **sem `?w=` == `w=42` byte a byte** | garante que o 80 mm de hoje não mudou |
| 3 | `w` fora de 24–48 (`9`, `99`, `abc`) cai no padrão 42 | entrada hostil |
| 4 | `w=32` renderiza a mesma informação com régua de 32 | contrato da térmica da cozinha |
| 5 | quantidade inteira → `2x`; fracionária → `0,440kg` | formato da quantidade |
| 6 | **nenhuma linha de item excede W colunas** (contando letra dobrada) | o achado acima; falha HOJE |
| 7 | bloco `MONTAGEM:` com `SEM …` em destaque, por marmita | regra de ouro da cozinha |
| 8 | `OBS:` quebra em W colunas sem cortar palavra | legibilidade |
| 9 | sem sessão → não vaza conteúdo (401/redirect) | a rota é autenticada |
| 10 | mesma bateria para `comanda-texto` (venda) | a outra via |

Testes 1–5 e 7–10 devem passar já. **O teste 6 nasce vermelho** — é a caracterização do
bug de largura; corrigi-lo é parte do RC3-A.

---

## 3. `/encomenda` hoje — censo

`src/app/(site)/encomenda/page.tsx` (127 linhas) + `EncomendaClient.tsx` (783 linhas).

**Dados do servidor:** produtos `active && showInMenu && salePrice > 0` excluindo
`EMPORIO` e `CASA_CHURRASCO`, mais combos visíveis, mais `Settings`, mais
`PickupPoint` ativos, mais `orderLeadTimeHours`.

**O que isso traz hoje, de verdade:**

```
produtos = 21   CONGELADOS 12 · ACOMPANHAMENTOS 4 · COSTELA 3 · FRANGO 2
combos   =  2   (Combo Costela 1kg, Combo Frango)
```

Toda categoria carregada tem seção em `CATEGORY_ORDER` — o bug P12 (itens carregados e
nunca renderizados) segue fechado.

**Capacidades do cliente:** seleção por quantidade com acordeão por categoria · data
(`requestedFor`) · `PICKUP` / `DELIVERY` / `PONTO` (ponto de retirada) · **CEP com
validação de 8 dígitos** · endereço completo · nome e telefone · observações livres ·
`submissionId` (idempotência) · aviso de antecedência via `leadTimeNotice`.

### Correção importante ao enunciado do GO

O GO lista "coupon" entre as capacidades de `/encomenda`. **Não existe cupom nesta
página** — `grep coupon` em `EncomendaClient.tsx` = 0 ocorrências. As três correções do
RC1 caíram assim:

```
P1 CEP na entrega        → /encomenda          (EncomendaClient)   ✔ aqui
P2 copy de antecedência  → /encomenda          (header + hint)     ✔ aqui
P3 cupom estrutural      → /checkout           (CheckoutClient)    ✘ NÃO é aqui
```

O cupom vive em `CheckoutClient` / `ConfirmOrderDialog` (carrinho do cardápio →
encomenda agendada). Então o que **não pode se perder** ao virar Hub é: CEP,
antecedência, seleção de itens, pontos de retirada, data, observações e idempotência.
O cupom não está em risco nesta mudança — mas *também não está disponível* em
`/encomenda`, e isso é uma assimetria a decidir mais tarde, não agora.

### Segunda tensão, gerada pelo RC2

`/encomenda` ainda carrega **12 CONGELADOS** — a família que o RC2 mudou de endereço
comercial para o Empório. Hoje a mesma família tem duas vitrines com propósitos
diferentes. Qualquer desenho de Hub precisa resolver isso; hoje é contradição de IA.

---

## 4. `/encomenda` alvo

A direção aprovada (Hub, não segundo catálogo) continua certa **e ficou mais certa**
depois do RC2: a Home já resolve "quero o combo pronto", o Cardápio resolve "quero
refeição", o Empório resolve "quero levar para casa". Sobrou para `/encomenda` o papel
que nenhum dos três cobre: **"quero para outro dia / em quantidade"**.

Proposta, revista com os dados acima:

```
O que você quer encomendar?

[ Monte seu Combo ]        → /encomenda/combos          (existe, deep link ?combo=)
[ Monte a sua Marmita ]    → /encomenda/marmitas        (existe, só sábados)
[ Carnes e Assados ]       → fluxo avançado preservado  (§5)
[ Pedido maior / evento ]  → §6
```

Duas mudanças que os dados pedem:

- **Congelados sai do Hub** e aponta para `/emporio` — mesma regra de redirect legado
  que o RC2 já aplica em `?familia=CONGELADOS`. Um único endereço por família.
- **Acompanhamentos não viram porta.** Os 4 acompanhamentos existem para compor, não
  para ancorar uma decisão — o attach rate real é 26 de 122 pedidos com carne (21%),
  e eles já aparecem dentro dos funis.

---

## 5. Preservar o fluxo avançado de assados

O que precisa sobreviver é a **combinação** que só `/encomenda` oferece: vários itens
+ quantidade + data livre + retirada/entrega/ponto + CEP + observações. Nenhum funil faz
isso (os funis são 1 item montado por vez, com data restrita ao horário da cozinha).

**Recomendação: `/encomenda/assados`, reaproveitando o componente existente.**

| caminho | risco | duplicação | URL | compatibilidade |
|---|---|---|---|---|
| **`/encomenda/assados` reusando `EncomendaClient`** | **baixo** | **zero** — a página nova só passa outro `catalog` | clara | `/encomenda` vira Hub; links antigos precisam de redirect |
| `/encomenda/carnes` | igual ao acima | zero | "carnes" exclui os acompanhamentos que o fluxo carrega | igual |
| manter tudo em `/encomenda` com abas | médio | zero | confunde Hub com catálogo | melhor |
| reescrever o fluxo dentro de um funil | alto | alta | — | pior |

Por que `assados` e não `carnes`: o fluxo carrega assados **e** acompanhamentos, e
"Carnes e Assados" é o rótulo que o próprio GO usa na porta do Hub.

Compatibilidade: `/encomenda?ponto=lencois` é um **link vivo e divulgado** (memória do
ponto de retirada de Lençóis). O Hub precisa preservá-lo — o mais seguro é `/encomenda`
com `?ponto=` continuar entregando o fluxo de itens (ou redirecionar para
`/encomenda/assados?ponto=…`), nunca o Hub cru.

---

## 6. Pedido maior / evento

Não há dado histórico de "evento" no sistema: `OrderRequest` não tem tipo de ocasião, e
as 36 encomendas têm **1,9 item em média** (máximo 7) — ou seja, hoje ninguém usa
`/encomenda` para evento. Qualquer escolha aqui é sobre criar o canal, não medir um
existente.

| | A. WhatsApp direto | B. formulário curto → WhatsApp | C. OrderRequest estruturado |
|---|---|---|---|
| operação | conversa desde o zero | chega com contexto | cai na fila com itens |
| perda de lead | menor atrito, mas some se ninguém responde | registro fica mesmo sem resposta | idem |
| qualidade da informação | depende do atendente | data + nº pessoas + descrição garantidos | máxima, mas exige o cliente saber os itens |
| desenvolvimento | ~zero | pequeno (1 form + 1 modelo ou notes) | alto (evento não é o modelo de hoje) |
| CRM | nenhum | telefone capturado | cliente ligado |
| mensuração | nenhuma | evento de analytics + contagem | funil completo |
| manutenção | nenhuma | baixa | média |

**Recomendação: B.** A razão é operacional, não técnica: evento é conversa (cardápio sob
medida, orçamento, logística) e forçar isso dentro de `OrderRequest` cria pedidos que a
cozinha não consegue produzir sem negociação. B captura o lead com contexto e entrega a
conversa ao WhatsApp — que é onde o negócio já acontece. C fica como evolução quando
existir um cardápio de evento fechado.

**Decisão do Bruno.** Não implementado.

---

## 7. Censo completo da Coxa/Sobrecoxa

8 produtos, **todos `active = true`, todos `showInMenu = false`**, todos `status = ATIVO`.

| produto | categoria | cozinha | preço | custo | CMV | porção | foto | ficha |
|---|---|---|---|---|---|---|---|---|
| Coxa e Sobrecoxa — 2 un. | FRANGO | sim | 13,90 | 5,2460 | 37,7% | 2 un (~300 g) | sim | sim (não revisada) |
| Coxa e Sobrecoxa — 4 un. | FRANGO | sim | 26,90 | 9,6420 | 35,8% | 4 un (~600 g) | sim | sim (não revisada) |
| Coxa e Sobrecoxa — 6 un. | FRANGO | sim | 39,90 | 14,0380 | 35,2% | 6 un (~900 g) | sim | sim (não revisada) |
| Coxa e Sobrecoxa Assada por kg | FRANGO | sim | 44,90 | 15,5029 | 34,5% | por kg | sim | sim (não revisada) |
| **Coxa e Sobrecoxa Recheada Assada** | FRANGO | sim | 49,90 | 22,2241 | 44,5% | por kg | **NÃO** | sim (revisada) |
| Coxa e Sobrecoxa Recheada (congelada) | CONGELADOS | não | 39,90 | 15,4175 | 38,6% | por kg | **NÃO** | sim (revisada) |
| Coxa e Sobrecoxa Temperada Crua (congelada) | CONGELADOS | não | 22,90 | 9,3400 | 40,8% | por kg | **NÃO** | sim (não revisada) |
| Coxa e Sobrecoxa Desossada Temperada (congelada) | CONGELADOS | não | 39,90 | **0,0000** | — | por kg | **NÃO** | **NÃO** |

```
availableDays = nenhum tem restrição de dia
estoque       = não existe estoque de produto acabado no sistema (StockMovement é de
                INGREDIENTE). Não há mecanismo de "esgotado" por produto.
```

**Não são 8 candidatos a lançamento.** São três blocos:
os **3 por unidade** (vitrine de refeição), os **2 assados por kg** (balcão/peso) e os
**3 congelados** (Empório). `Desossada Temperada` está sem ficha e com custo zero —
não deve ser publicada em nenhum cenário enquanto estiver assim.

---

## 8. Combos ocultos de Coxa

4 combos, todos `active`, nenhum na vitrine, **todos com foto**.

| combo | preço | soma de tabela | desconto | custo | CMV | componentes |
|---|---|---|---|---|---|---|
| Combo Coxa Individual | 29,90 | 37,00 | 7,10 (19,2%) | 9,6374 | 32,2% | Coxa 2 un + arroz 2 + farofa 0,5 + mandioca 1,5 |
| Combo Coxa Casal | 49,90 | 67,20 | 17,30 (25,7%) | 17,3349 | 34,7% | Coxa 4 un + arroz 3,5 + farofa 1 + mandioca 2,5 |
| Combo Coxa Família | 69,90 | 100,85 | 30,95 (30,7%) | 25,7714 | 36,9% | Coxa 6 un + arroz 5 + farofa 1,5 + mandioca 4 |
| Combo Coxa Individual Recheado | 35,90 | 45,06 | 9,16 (20,3%) | 14,1700 | 39,5% | **Recheada Assada 0,44 kg** + arroz 2 + farofa 0,5 + mandioca 1,5 |

Última atualização: Individual 2026-09-05 · Casal 2026-08-08 · Família 2026-09-13 ·
Individual Recheado 2026-09-05. Pedidos históricos: **Família 2 · Individual 1 ·
Casal 0 · Recheado 0**.

**Achado que muda a leitura:** esses combos são compostos dos SKUs **de porção legados**
— `Arroz` R$ 4,90, `Farofa da casa` R$ 5,90, `Mandioca amanteigada com alho` R$ 6,90 —
que existem, estão ativos e **não estão na vitrine**. Isso não é defeito dos combos de
Coxa: **`Combo Frango` e `Combo Costela 1kg`, que estão no ar hoje, usam exatamente os
mesmos SKUs legados.** Convivem dois catálogos de acompanhamento:

```
porção (combos, entidade Combo)   Arroz 4,90 · Farofa da casa 5,90 · Mandioca 6,90
pote   (vitrine e funil MSC)      Arroz Branco 12,00 · Farofa 180g 7,00 / 280g 10,00
                                  Mandioca 500g 15,90 · Maionese 350g 17,90 / 500g 20,00
```

Consequência direta: **"soma de tabela" e "desconto" dos combos de Coxa não são
comparáveis com o desconto do funil**, que usa preços de pote. Comparar os dois sem
dizer isso produziria um número falso.

---

## 9. Tradicional × Recheada — realidade operacional

Reconstruída das fichas técnicas reais (ingrediente, quantidade, custo):

**Tradicional** — `Coxa e sobrecoxa` R$ 6,49/kg + tempero + embalagem (+ rateio de gás
e perdas nos assados).
```
Assada por kg:  1,3333 kg de coxa crua por 1 kg de produto  → rendimento ~75%
2 un (~300 g):  0,4000 kg    4 un (~600 g): 0,8000 kg    6 un (~900 g): 1,2000 kg
```
Os cortes por unidade usam **0,2 kg de coxa crua por unidade** — a porção declarada
(~150 g por unidade pós-assado) é coerente com o mesmo rendimento de 75%.

**Recheada** — desossada na casa, recheada com calabresa e cenoura, enrolada.
```
Recheada Assada (por kg):     1,0714 kg desossada + 214 g calabresa + 143 g cenoura
                              + tempero + embalagem = R$ 22,2241
Recheada congelada (por kg):  0,7500 kg desossada + 150 g calabresa + 100 g cenoura
                              + tempero + embalagem = R$ 15,4175
```
O insumo da recheada é **`Coxa/sobrecoxa desossada` a R$ 11,29/kg** — 74% mais cara que
a coxa com osso. É outro insumo, não a mesma carne.

```
cadastro     = ambas por kg (portionLabel "por kg"); só a tradicional tem SKU por unidade
preparo      = recheada exige desossa + recheio + enrolamento (trabalho manual extra)
disponibilidade = nenhuma restrição de dia cadastrada
capacidade   = NÃO EXISTE DADO no sistema (ver §19)
tempo de preparo = NÃO EXISTE DADO no sistema
variação de peso = NÃO EXISTE DADO — nenhum registro de peso real por peça
```

Onde não há dado, não inventei. Peso típico por peça recheada, tempo de forno e limite
de produção são informação que só existe fora do sistema.

---

## 10. O problema da porção recheada

Hoje a recheada é R$/kg, e um funil precisa de escolha determinística.

| alternativa | clareza p/ cliente | risco de margem | cozinha | checkout / OrderRequest | complexidade |
|---|---|---|---|---|---|
| **A. unidades** ("2 / 4 / 6 peças") | alta — igual à tradicional | **baixo** se o peso por peça for estável | precisa padronizar a peça | **quantidade inteira**, comanda limpa | baixa: 3 SKUs novos |
| **B. peso fixo comercial** ("peça de ~500 g, R$ X") | alta | baixo — preço fechado | precisa pesar para conferir | quantidade inteira se virar SKU | baixa |
| **C. faixa de peso com preço fechado** ("de 450 a 600 g por R$ X") | média — cliente aceita variação | médio — a faixa come margem nas pontas | tolerante | quantidade inteira | média (texto e política) |
| **D. preço variável calculado depois** | **baixa** — o cliente não sabe quanto vai pagar | alto operacionalmente (ajuste manual) | natural | **quebra**: OrderRequest grava `unitPriceSnapshot`; ajuste depois é reabertura de venda | alta |

Fatos que pesam nessa escolha, e não são opinião:

- **A comanda quebra com peso.** Medido no §2: `0,440kg Coxa e Sobrecoxa Re…` ocupa
  **54 colunas num papel de 42** e 44 num de 32. Qualquer alternativa que leve quantidade
  fracionária para a comanda exige corrigir a largura **antes**.
- **O caminho já existe em D... e ninguém usou.** O `Combo Coxa Individual Recheado` já
  resolve isso com **0,44 kg fixo** dentro do combo — que é a alternativa **B** aplicada
  dentro de um combo. Nunca foi vendido, então não há evidência de que funcione ou não.
- **D contradiz o modelo de dados.** `OrderRequestItem.unitPriceSnapshot` é um snapshot
  gravado na criação; não há campo de peso realizado nem fluxo de ajuste pós-pesagem.
  Implementar D é mudança de schema, não de tela.

**Recomendação: A**, com **B** como segunda opção. A alinha a recheada com a tradicional
(mesma gramática de escolha), mantém quantidade inteira na comanda, e evita schema novo.
**A decisão é do Bruno** — ela depende de um fato que só ele tem: se a peça recheada sai
com peso previsível o bastante para virar unidade.

---

## 11. Unit economics — confiança dos dados

| insumo | custo | atualizado | última compra confirmada | confiança |
|---|---|---|---|---|
| Coxa e sobrecoxa | 6,49/kg | 2026-08-06 | 2026-08-06 | **MEDIUM** — 43 dias |
| Coxa/sobrecoxa desossada | 11,29/kg | 2026-08-06 | 2026-08-06 | **MEDIUM** — 43 dias |
| Calabresa | 0,030/g | 2026-08-01 | 2026-08-19 | **MEDIUM** |
| Cenoura | 0,0060/g | 2026-08-01 | 2026-08-19 | **MEDIUM** |
| Embalagem coxa/sobrecoxa | 0,85/un | 2026-08-01 | — nunca comprada pelo sistema | **LOW** |
| Tempero da casa | 2,00/porção | 2026-08-01 | — nunca comprada | **LOW** — é rateio |
| Rateio gás e perdas | 2,50/porção | 2026-08-01 | — nunca comprada | **LOW** — é rateio |

```
custo da proteína          = HIGH na estrutura / MEDIUM no valor (6 semanas sem recompra)
custo do recheio           = MEDIUM
embalagem                  = LOW (valor arbitrado, sem nota)
acompanhamentos incluídos  = HIGH para os SKUs de porção (têm ficha e custo)
                             EXCETO "Arroz Branco", cujo totalCost = 0,0000 (sem ficha)
taxa de pagamento          = NÃO MODELADA por produto (fee/net do provedor é NULL por
                             política — ver auditoria R1); não entra no cálculo
waste / yield              = implícito no rateio (1,3333 kg cru por kg assado) —
                             MEDIUM, nunca medido diretamente
```

Fichas com `reviewed = false` (custo nunca re-aprovado após mudança): **Assada por kg,
2 un, 4 un, 6 un, Temperada Crua**. As duas recheadas estão `reviewed = true`.

**Veredito: `ECONOMICS_PARTIAL`.** A estrutura de custo existe e é boa — melhor que o
normal neste catálogo. O que impede chamar margem de confiável é: 6 semanas sem recompra
da proteína, três insumos com valor arbitrado (embalagem e dois rateios) e um
acompanhamento do funil (`Arroz Branco`) com custo zero. Os CMVs abaixo são **defensáveis
como ordem de grandeza, não como número contábil**.

---

## 12. Cenários de preço — sem escolher vencedor

Base: preço e custo reais do banco; alvo de CMV configurado = **frango 50% · combos 45%**.

### 12.1 Produto avulso (tradicional, por unidade)

| cenário | 2 un | 4 un | 6 un | CMV resultante | leitura |
|---|---|---|---|---|---|
| **preço oculto atual** | 13,90 | 26,90 | 39,90 | 37,7 / 35,8 / 35,2% | já **muito** abaixo do alvo de 50% — sobra margem |
| preço no alvo de 50% | 10,49 | 19,28 | 28,08 | 50% | baixaria o preço em ~25–30% |
| ancorado no Frango (53,4% CMV) | 9,82 | 18,06 | 26,29 | 53,4% | posicionaria a Coxa como entrada barata |
| +10% sobre o atual | 15,29 | 29,59 | 43,89 | 34,3 / 32,6 / 32,0% | testa elasticidade com margem ainda melhor |

### 12.2 Recheada

| cenário | preço | CMV | observação |
|---|---|---|---|
| preço oculto atual (assada) | 49,90/kg | 44,5% | já abaixo do alvo de 50% |
| peça de ~500 g a preço fechado (alternativa B) | 24,95 | 44,5% | metade proporcional — **não validado com peso real** |
| unidade recheada (alternativa A) | `ECONOMICS_INCOMPLETE` | — | **não dá para calcular**: não existe custo por unidade recheada, só por kg |

### 12.3 Combo de Coxa (se reativado como está)

| combo | preço | CMV | vs. alvo de combos (45%) |
|---|---|---|---|
| Individual | 29,90 | 32,2% | 12,8 pp de folga |
| Casal | 49,90 | 34,7% | 10,3 pp |
| Família | 69,90 | 36,9% | 8,1 pp |
| Individual Recheado | 35,90 | 39,5% | 5,5 pp |

**Ressalva obrigatória:** esses CMVs usam os custos de §11, com três insumos de confiança
LOW. E o "desconto" dos combos está calculado sobre os **SKUs de porção legados** (§8) —
comparar com o desconto do funil (que usa preços de pote) é comparar coisas diferentes.

---

## 13. Arquitetura comercial da Coxa

| | descrição | a favor | contra |
|---|---|---|---|
| **A** | Combo Coxa → Tradicional/Recheada → tamanho → acompanhamentos | uma porta só na Home; espelha o funil que já existe | passo a mais (variante) que nem Costela nem Frango têm; **a recheada não tem foto** |
| **B** | Tradicional e Recheada como duas portas independentes | cada uma com preço, foto e promessa próprias; permite lançar só a tradicional | 4 portas na Home enfraquecem o par Costela+Frango que o RC2 acabou de montar |
| **C** | **Coxa entra como terceira carne do funil de combo já existente** | zero porta nova na Home; reaproveita 100% da máquina; recheada vira um "tamanho" a mais na tela de carne | a tela de carne passa a ter 3 famílias — precisa caber sem virar lista |

**Recomendação: C**, e não por elegância técnica. O funil `/encomenda/combos` já pergunta
"qual carne?" e já lista tamanhos dentro da família (Costela 500 g / 1 kg / 1,5 kg). Coxa
2/4/6 unidades é **exatamente a mesma gramática**. A Home não ganha porta nova, o par
Costela + Frango que o RC2 validou continua intacto, e a Coxa aparece onde o cliente já
está decidindo. A recheada entra como opção dentro de Coxa — se e quando tiver foto.

Contra-indicação honesta a C: se o Bruno quiser a Coxa como **destaque comercial** (e não
como opção), C a esconde dentro de um funil. Aí B é o caminho, ao custo de reabrir a
decisão de hierarquia da Home.

---

## 14. Encaixe no builder (verificado contra o código de produção)

| necessidade | classificação | evidência |
|---|---|---|
| terceira família | **frontend change** | `MonteSeuComboClient.tsx:72` — `type Tipo = "costela" \| "frango"` e `data.carnes.{costela,frango}` são fechados. Widening + terceira porta + `PRODUTO_FOTO_PORTA` + `SERVE` |
| variante (tradicional/recheada) | **frontend change** | cabe como itens de `MSC_CARNES` do mesmo `tipo`, como já são os tamanhos de costela |
| quantidade / tamanho | **config only** | `MSC_CARNES` é um `Record<string, MscCarne>` em `src/domain/monte-seu-combo.ts` — 3 entradas novas |
| acompanhamentos | **config only** | `MSC_LADOS` e `padrao` já cobrem; a Coxa usaria os mesmos 4 |
| extras / upsell | **config only** | `ADDONS` na página do funil |
| data | **nenhuma mudança** | passo `agenda` do `COMBO_BUILDER` |
| dados do cliente | **nenhuma mudança** | passo `dados` |
| envio | **nenhuma mudança** | `buildBuilderOrderRequestPayload` é agnóstico de família |
| deep link `?combo=coxa` | **frontend change** | `MonteSeuComboClient.tsx:192` valida contra a lista literal `"costela" \| "frango"` |
| carregamento do servidor | **frontend/server change** | `page.tsx` monta `carnes: { costela, frango }` a partir de `MSC_CARNES` |
| analytics | **config only** | `CommerceEntryCard` já emite `familia` livre |

```
schema change = NENHUMA          (confirmado: nenhum campo novo é necessário)
migration     = NENHUMA
domain change = apenas dados em src/domain/monte-seu-combo.ts (MSC_CARNES)
```

A previsão do RC1 ("uma terceira família é uma config nova, não um terceiro componente")
**se confirma para o motor** — `BuilderShell`, `BuilderConfig` e o payload não mudam. Mas
o `MonteSeuComboClient` tem tipagem fechada por família, então há trabalho de frontend
real. Uma alternativa é um `/encomenda/coxa` com `COXA_BUILDER` próprio — isola o risco,
ao custo de uma segunda tela de carne para manter.

---

## 15. Representação no pedido e na cozinha

| superfície | como aparece |
|---|---|
| `OrderRequest` | uma linha `OrderRequestItem` por componente (carne + 4 acompanhamentos), `unitPriceSnapshot` com o desconto distribuído e `listPriceSnapshot` com a tabela — igual ao combo de hoje |
| `Sale` (aprovação) | um `SaleItem` por componente |
| admin `/encomendas/[id]` | uma linha por item |
| comanda 80 mm (`w=42`) | `2x Coxa e Sobrecoxa —` + continuação `   6 un.` — **estoura 2 colunas** |
| comanda cozinha 58 mm (`w=32`) | `2x Coxa e Sobreco` + `   xa Recheada Assada` — **estoura 2 colunas** |
| se vendida por peso | `0,440kg Coxa e Sobrecoxa Re` = **54 colunas no papel de 42** |

**A distinção TRADICIONAL × RECHEADA precisa estar no início do nome.** Em 32 colunas a
cozinha lê só os 14 primeiros caracteres em letra grande: `Coxa e Sobreco` — que é
idêntico para as duas. Hoje a diferença aparece só na continuação, em letra normal.

Duas saídas, ambas para o GO de implementação:
1. **Nome curto de comanda** por produto (campo de exibição, não o nome comercial) —
   ex.: `COXA RECHEADA 6un` / `COXA 6un`.
2. Ampliar `NOME_MAX` corrigindo o orçamento do espaço e da quantidade (§2, teste 6) —
   resolve o estouro, mas não resolve a ambiguidade dos 14 primeiros caracteres.

As duas juntas é o certo. Nada implementado.

---

## 16. Prontidão de fotos

| item | imagem | classificação |
|---|---|---|
| Coxa e Sobrecoxa — 2 un. | `/menu/uploads/408ce25c5eacb7ce.webp` | **READY** |
| Coxa e Sobrecoxa — 4 un. | `/menu/uploads/da596f51493877bf.webp` | **READY** (compartilhada com "Assada por kg") |
| Coxa e Sobrecoxa — 6 un. | `/menu/uploads/da5dd8485b22b398.webp` | **READY** |
| Coxa e Sobrecoxa Assada por kg | `/menu/uploads/da596f51493877bf.webp` | READY (duplicada) |
| **Coxa e Sobrecoxa Recheada Assada** | — | **MISSING** |
| Coxa e Sobrecoxa Recheada (congelada) | — | **MISSING** |
| Coxa e Sobrecoxa Temperada Crua (congelada) | — | **MISSING** |
| Coxa e Sobrecoxa Desossada Temperada (congelada) | — | **MISSING** |
| Combo Coxa Individual / Casal / Família | 3 imagens distintas | **READY** |
| **Combo Coxa Individual Recheado** | mesma imagem do Individual | **NEEDS_PHOTO** — anuncia recheada mostrando tradicional |

```
tradicional = READY
recheada    = MISSING (nenhuma das 4 variantes recheadas tem foto própria)
combos      = READY, exceto o Recheado que reusa a foto errada
```

**Consequência dura:** o design do RC2 é baseado em card com foto. A recheada **não pode
ser publicada** com card visual antes da foto. A tradicional pode.

---

## 17. Demanda histórica

Vendas não canceladas, desde sempre:

| item | vendas | quantidade | receita | primeira | última |
|---|---|---|---|---|---|
| **Coxa e Sobrecoxa Recheada Assada** | 8 | 7,2259 kg | **R$ 360,43** | 02/08 | 13/09 |
| Combo Coxa Família | 2 | 2 | R$ 129,80 | 02/08 | 23/08 |
| Coxa e Sobrecoxa Assada por kg | 3 | 1,4840 kg | R$ 66,63 | 08/08 | 05/09 |
| Combo Coxa Individual | 1 | 1 | R$ 29,90 | 08/08 | 08/08 |
| Coxa e Sobrecoxa Temperada Crua (congelada) | 1 | 1 | R$ 27,90 | 11/08 | 11/08 |

Canal: **LOJA 11 · WHATSAPP 2 · SITE 1 · OUTRO 1**.

Contexto (top do catálogo): Frango Assado Inteiro R$ 2.469 · Combo Frango R$ 1.738 ·
Costela 1kg R$ 902 · Combo Costela 1kg R$ 580 · Combo Costela Família R$ 480 ·
Torta de Frango R$ 475 · Costela Assada por kg R$ 436 · **Coxa Recheada Assada R$ 360
(8º lugar)**.

```
observed demand is exposure-biased
```

E o viés é **total**, não parcial: os 8 produtos estiveram com `showInMenu = false` o
tempo inteiro. A Coxa nunca teve vitrine — nem no site, nem no cardápio, nem na Home.
Mesmo assim a **recheada** chegou ao 8º lugar de receita vendendo só no balcão e no
WhatsApp, com **1 venda pelo site** (alguém a encontrou por URL direta).

**Não concluo falta de demanda.** O sinal disponível aponta no contrário: a variante sem
foto e sem vitrine é justamente a que mais vendeu da família.

---

## 18. Canibalização e posicionamento

| | Frango Assado Inteiro | Coxa tradicional 6 un. | Coxa Recheada Assada | Costela 1kg |
|---|---|---|---|---|
| preço | 54,90 | 39,90 | 49,90/kg | 79,90 |
| porção declarada | 1 un (~2,2 kg) | 6 un (~900 g) | por kg | 1 kg pós-assado |
| CMV | 53,4% | 35,2% | 44,5% | 55,4% |
| ocasião provável | almoço de família | refeição de 2–3 | prato de destaque | almoço de família |
| receita histórica | R$ 2.469 (44 vendas) | R$ 0 | R$ 360 (8 vendas) | R$ 902 (10 vendas) |

Leitura com base em evidência, sem ranquear:

- **A Coxa tradicional é entrada de preço.** R$ 39,90 por 6 unidades contra R$ 54,90 do
  frango inteiro, com CMV 18 pontos melhor. Ela ocupa a faixa "quero assado, mas não
  preciso de um frango inteiro" — hoje vazia.
- **A recheada é premium, não alternativa.** Insumo 74% mais caro (desossada R$ 11,29/kg
  contra R$ 6,49/kg), trabalho manual extra, preço acima do frango inteiro por kg. É
  o item de destaque da família, não o de volume.
- **Canibalização do frango é plausível mas não demonstrável.** Frango inteiro e Coxa
  atendem tamanhos de mesa diferentes (2,2 kg contra 900 g). Sem exposição simultânea
  nunca houve oportunidade de medir substituição. Qualquer número aqui seria inventado.
- **Costela não é concorrente.** Faixa de preço dobrada e ocasião diferente.

---

## 19. Capacidade

```
cozinha           = SAB 07:00–14:00 · DOM 07:00–13:00 (Settings.kitchenHours)
                    dois dias por semana, ~13 h de janela total
volume por dia    Dom 113 vendas / R$ 11.209 / ticket 99,20
da semana         Sáb  44 vendas / R$  2.674 / ticket 60,76
                  Ter–Sex 8/7/8/13 vendas, ticket R$ 34–42
picos recentes    06/09: 24 vendas · 13/09: 23 · 16/08: 16 · 23/08: 13 · 30/08: 12
encomendas        31 para domingo · 3 para sábado · 2 para segunda
                  1,9 item por encomenda (máximo 7)
```

**Restrições que o sistema NÃO modela — e isso é o achado:**

```
capacidade de forno        = não existe no sistema
tempo/mão de obra de desossa e recheio = não existe no sistema
limite de produção por dia = não existe no sistema
mecanismo de "esgotado"    = NÃO EXISTE por produto. StockMovement é de INGREDIENTE.
                             O único limite quantitativo do sistema é SalesEvent.quantityLimit
cutoff                     = só o horário da cozinha e o lead time (hoje = 0 h)
```

`orderLeadTimeHours = 0` — não há antecedência mínima aplicada.

**Regra `NEVER CREATE DEMAND BLINDLY` aplicada:** lançar a **recheada** com destaque
público é justamente o item de maior trabalho manual, no dia de maior volume (domingo,
113 vendas históricas), **sem nenhum freio no sistema** para dizer "acabou". A tradicional
é diferente: é o mesmo processo de assado que já roda. Esta é uma restrição real, não uma
formalidade — e é o principal argumento para lançar a tradicional primeiro.

---

## 20. SEO / URL (proposta, não publicada)

```
deep link do builder    /encomenda/combos?combo=coxa          (mesma gramática de costela|frango)
                        ?combo=coxa&variante=recheada         se a recheada for variante
detalhe de produto      /cardapio/produto/{slug}              — já é a canônica do RC2
slug sugerido           coxa-e-sobrecoxa-6-un · coxa-e-sobrecoxa-recheada-assada
canônica futura         inalterada: publicItemPath() já resolve slug ?? id
sitemap                 entra sozinho ao virar showInMenu=true (87 → ~95 URLs)
```

Nada a criar em termos de rota: as URLs de produto **já existem e já respondem**, porque
o RC2 mantém a URL viva mesmo fora da vitrine. Publicar é trocar `showInMenu`.

---

## 21. Analytics (taxonomia futura, sem implementar)

O que já existe e aceita a Coxa sem mudança de código:

```
data-umami-event="montador_click"
data-umami-event-familia="coxa"
data-umami-event-origem="home" | "cardapio"
```

O que **não existe** e seria novo (Slice G, fora deste GO):

```
builder_step        etapa=carne|arroz|…   familia=coxa
                    variante=tradicional|recheada
builder_abandono    etapa em que o rascunho morreu
```

`CommerceEntryCard` já trata `familia` como string livre — a Coxa não exige alteração.

---

## 22. Plano de implementação do RC3

A divisão do GO está certa, com um ajuste: a dívida de impressão pertence ao **RC3-A**,
porque é pré-requisito da Coxa vendida por peso e porque corrige algo que já está no ar.

### RC3-A — Hub `/encomenda` + fluxo de assados + testes da comanda

```
arquivos   src/app/(site)/encomenda/page.tsx            (vira Hub)
           src/app/(site)/encomenda/assados/page.tsx    (novo; reusa EncomendaClient)
           src/components/public/encomenda/EncomendaClient.tsx  (sem mudança de capacidade)
           src/app/api/pdv/comanda-encomenda/[id]/route.ts      (orçamento de largura)
           src/app/api/pdv/comanda-texto/[id]/route.ts          (idem)
           tests/integration/print-01-comanda.test.ts   (novo, 10 casos — §2)
           tests/components/encomenda-hub.test.tsx      (novo)
escopo     4 portas; congelados redirecionam pro Empório; ?ponto= preservado
dependências  nenhuma
testes     as 10 do §2 + hub renderiza 4 portas + ?ponto= chega no fluxo de assados
           + CEP/antecedência/idempotência intactos (regressão do RC1)
risco      MÉDIO — /encomenda é rota viva e divulgada (?ponto=lencois)
rollback   swap de runtime para 5db1fea; sem migration
```

### RC3-B — Coxa/Sobrecoxa

```
arquivos   src/domain/monte-seu-combo.ts                (MSC_CARNES: entradas de coxa)
           src/components/public/encomenda/MonteSeuComboClient.tsx  (terceira família)
           src/app/(site)/encomenda/combos/page.tsx     (carregar coxa)
           + catálogo: showInMenu dos SKUs escolhidos (operação, não código)
escopo     conforme decisões D1–D4 abaixo
dependências  **RC3-A** (largura da comanda) · **foto da recheada** (§16) ·
              decisão de porção (§10) · fichas reviewed (§11)
testes     preço fechado e desconto por família · deep link ?combo=coxa ·
           comanda com nome de coxa em 42 e 32 colunas · merchandising não muda
           a semântica operacional (mesmo teste do RC2)
risco      MÉDIO-ALTO — mexe em preço e em capacidade de cozinha
rollback   runtime + showInMenu de volta a false (reversível sem deploy)
schema     NENHUMA migration
```

**Sequência recomendada:** RC3-A → foto da recheada → RC3-B só com a **tradicional** →
recheada num RC3-C, depois de medir a tradicional. O motivo é o §19: a recheada é o item
que mais estressa a cozinha, num sistema sem mecanismo de "esgotado".

---

## 23. Decisões que dependem do Bruno

Só entram aqui as que **não são descobríveis** no código nem no banco.

```
D1. Quais SKUs de Coxa entram no primeiro lançamento?
    O banco tem 3 por unidade (2/4/6) + 2 assados por kg + 3 congelados.
    Recomendação: os 3 por unidade. Os congelados são assunto do Empório;
    "Desossada Temperada" está sem ficha e com custo 0 — não publicar.

D2. Mantém os preços ocultos atuais (13,90 / 26,90 / 39,90)?
    Eles dão CMV 35–38% contra um alvo de 50% — ou seja, há folga de margem
    que você pode escolher manter (preço agressivo de entrada) ou capturar.
    Não decido preço.

D3. A peça recheada sai com peso previsível o bastante para virar unidade?
    Esse é o fato que não existe no sistema (§9) e que destrava o §10.
    Se sim → alternativa A. Se não → B (peça de ~500 g a preço fechado).

D4. A recheada entra no primeiro release?
    Contra: sem foto (§16), maior trabalho manual e sem freio de esgotado (§19).
    A favor: é a que mais vendeu da família mesmo sem vitrine (§17).
    Recomendação: não no primeiro release; RC3-C depois de medir a tradicional.

D5. Coxa como terceira carne dentro do funil (C) ou como porta própria na Home (B)?
    Recomendação C — mas se a intenção for destacar comercialmente a Coxa,
    isso reabre a hierarquia da Home que o RC2 acabou de validar.

D6. Pedido maior / evento: formulário curto → WhatsApp (B)?
    Recomendação B. Não há dado histórico de evento para decidir por medição.
```

Não pergunto tamanho de porção, custo, composição de combo nem URL — tudo isso está
no banco e está acima.

---

## DELIVERY

```
current runtime          = 5db1fea · running · restarts 0 · health 200/307 · 0 erro real
RC1 canaries             = builder PENDING · scheduled coupon PENDING (0 encomendas, 0 cupons)
RC2 canaries             = PENDING (0 encomendas e 0 vendas desde o deploy)

/encomenda current       = catálogo geral: 21 produtos (12 CONGELADOS · 4 ACOMPANHAMENTOS ·
                           3 COSTELA · 2 FRANGO) + 2 combos; seleção por quantidade, data,
                           PICKUP/DELIVERY/PONTO, CEP, endereço, nome/telefone, observações,
                           submissionId. CORREÇÃO AO GO: não há cupom nesta página —
                           o cupom do RC1 vive em /checkout, não em /encomenda
/encomenda target        = Hub de 4 portas (Combo · Marmita · Carnes e Assados · Pedido
                           maior) + congelados redirecionados pro Empório (hoje o /encomenda
                           contradiz a IA do RC2 mostrando 12 congelados)
assados preserved flow   = /encomenda/assados reusando EncomendaClient — menor risco, zero
                           duplicação; ?ponto=lencois (link vivo) precisa ser preservado
pedido maior recommendation = B (formulário curto: nome, telefone, data, nº pessoas,
                           descrição → WhatsApp). Sem histórico de evento no sistema

Coxa products            = 8, todos active, todos showInMenu=false:
                           3 por unidade (13,90 / 26,90 / 39,90 · CMV 37,7 / 35,8 / 35,2%)
                           2 assados por kg (44,90 CMV 34,5% · recheada 49,90 CMV 44,5%)
                           3 congelados (22,90 · 39,90 · 39,90 — este último SEM ficha, custo 0)
hidden combos            = 4, todos com foto: Individual 29,90 (CMV 32,2%) ·
                           Casal 49,90 (34,7%) · Família 69,90 (36,9%) ·
                           Individual Recheado 35,90 (39,5%, 0,44 kg de recheada)
                           ACHADO: compostos de SKUs de PORÇÃO legados (Arroz 4,90,
                           Farofa 5,90, Mandioca 6,90) — exatamente como o Combo Frango
                           e o Combo Costela 1kg que estão NO AR. Dois catálogos de
                           acompanhamento convivem; o "desconto" não é comparável ao do funil

traditional current model = por kg e por unidade; 0,2 kg de coxa crua por unidade;
                           rendimento ~75% (1,3333 kg cru por kg assado); insumo R$ 6,49/kg
stuffed current model    = só por kg; insumo "desossada" R$ 11,29/kg (74% mais caro);
                           recheio calabresa + cenoura; trabalho manual de desossa e enrolamento;
                           peso típico por peça e tempo de preparo NÃO EXISTEM no sistema

cost confidence          = proteína MEDIUM (43 dias sem recompra) · recheio MEDIUM ·
                           embalagem e rateios LOW (valor arbitrado, nunca comprados) ·
                           "Arroz Branco" do funil com totalCost = 0
                           5 das 7 fichas com reviewed = false
unit economics           = ECONOMICS_PARTIAL — estrutura boa, valores parcialmente frios;
                           CMV defensável como ordem de grandeza, não como número contábil

price scenarios          = §12. Atual (35–38% CMV, muita folga) · no alvo de 50%
                           (−25 a −30% de preço) · ancorado no Frango (53,4%) · +10%.
                           Recheada por unidade = ECONOMICS_INCOMPLETE (não há custo por unidade)

portion alternatives     = A unidades (recomendada) · B peso fixo (2ª) · C faixa · D variável
                           D contradiz o modelo: unitPriceSnapshot é snapshot, não há peso
                           realizado nem fluxo de ajuste → seria mudança de schema
recommended commercial architecture = C — Coxa como terceira carne do funil existente,
                           preservando o par Costela+Frango da Home. B se a Coxa tiver
                           de ser destaque comercial

builder fit              = motor (BuilderShell/BuilderConfig/payload/agenda/dados) = SEM MUDANÇA
                           MSC_CARNES, acompanhamentos, extras, analytics = CONFIG ONLY
                           terceira família, deep link ?combo=coxa, loader = FRONTEND CHANGE
                           (MonteSeuComboClient tem Tipo fechado em "costela" | "frango")
schema change            = NENHUMA · migration NENHUMA

kitchen/comanda representation = 1 linha por componente (igual ao combo de hoje).
                           ACHADO MEDIDO: a linha do item ESTOURA o papel — o espaço entre
                           quantidade e nome não entra no orçamento (2 colunas a mais, JÁ HOJE)
                           e quantidade por peso vai a 54 colunas num papel de 42.
                           Em 32 colunas, "Coxa e Sobreco" é IDÊNTICO para tradicional e
                           recheada → precisa de nome curto de comanda

photo readiness          = tradicional READY (3 SKUs, uma foto duplicada com "Assada por kg")
                           recheada MISSING (nenhuma das 4 variantes tem foto)
                           combos READY, exceto "Individual Recheado" que reusa a foto do
                           tradicional = NEEDS_PHOTO (anuncia recheada mostrando tradicional)
historical demand        = Recheada Assada R$ 360,43 em 8 vendas = 8º item do catálogo,
                           com ZERO exposição pública · Combo Família R$ 129,80 (2) ·
                           Assada por kg R$ 66,63 (3) · Individual R$ 29,90 (1)
                           canal: LOJA 11 · WHATSAPP 2 · SITE 1 · OUTRO 1
                           observed demand is exposure-biased (viés TOTAL: showInMenu=false sempre)
capacity                 = cozinha só SAB 07–14 e DOM 07–13 · domingo 113 vendas / R$ 11.209
                           pico recente 24 vendas/dia · lead time = 0 h
                           NÃO EXISTE estoque de produto acabado nem mecanismo de esgotado
                           NÃO EXISTE dado de forno, mão de obra ou limite de produção
                           → NEVER CREATE DEMAND BLINDLY aplica-se à RECHEADA

RC3-A                    = Hub /encomenda + /encomenda/assados + correção de largura da
                           comanda + 10 testes permanentes de impressão · risco MÉDIO
RC3-B                    = Coxa no funil · depende de RC3-A, da foto da recheada, de D1–D4
                           e das fichas revisadas · risco MÉDIO-ALTO · sem migration

permanent print tests    = §2 — 10 casos em tests/integration/print-01-comanda.test.ts;
                           o caso 6 (nenhuma linha excede W colunas) NASCE VERMELHO

business decisions required = D1 quais SKUs · D2 preço (há folga de 12–15 pp de CMV) ·
                           D3 peso previsível da peça recheada · D4 recheada no 1º release ·
                           D5 funil (C) ou porta própria (B) · D6 evento = formulário curto

final verdict            = DISCOVERY COMPLETE
                           Hub: pronto para desenho de implementação
                           Coxa tradicional: pronta para lançamento assim que D1–D3 forem
                           decididas e a comanda for corrigida
                           Coxa recheada: BLOQUEADA por foto (§16) e por ausência de
                           freio de capacidade (§19) — não por falta de demanda
recommended next GO      = "COMMERCE UX RC3-A — ENCOMENDA HUB + PRINT REGRESSION DEBT"
                           (não depende de nenhuma decisão de negócio; destrava o RC3-B)
```

**PARADO.** Nada implementado. Coxa não publicada. `/encomenda` não transformado.
Produção permaneceu **READ ONLY**: zero UPDATE, INSERT, DELETE, migration, deploy ou
edição de catálogo.
