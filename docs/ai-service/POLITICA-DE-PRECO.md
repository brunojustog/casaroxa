# Política de preço: o que a IA pode dizer sobre dinheiro

**Origem:** adjudicação das 10 ocorrências de `PRICE_UNSUPPORTED` do `F1-REPLAY-02`.
**Método:** determinístico, zero chamadas a modelo, sobre artefato preservado mais o
contexto anterior lido de produção em transação read-only.

---

## O resultado da adjudicação

```
C  PRICE_ECHOED_FROM_CUSTOMER          7
B  VALID_ARITHMETIC_FROM_TOOL_PRICE    3
A  guardião perdeu a procedência       0
D  preço de outro produto              0
E  MODEL_HALLUCINATION                 0
F  outro                               0
```

**Nenhuma alucinação de preço.** As dez ocorrências são duas coisas, e só duas.

### Como isso foi provado, e não acreditado

O candidato quase sempre se explica — *"Você mencionou 36,00"*, *"(não R$63,00)"*. Isso é
a atribuição do próprio modelo, que é exatamente o que não se deve aceitar como prova. Os
turnos foram reconstruídos do banco e o eco **verificado** contra o texto real do cliente.

O segundo pilar é um fato do próprio guardião: ele marca **todo** preço sem lastro. Logo,
qualquer preço citado que ele **não** marcou veio de tool naquele turno. Isso entrega o
conjunto de preços com lastro sem reexecutar tool nenhuma — e é o que permite testar se o
valor bloqueado é soma deles.

---

## Os três conceitos, que não são a mesma coisa

O GO pediu para separar, e a separação é o ponto:

### 1. `canonical unit price` — preço unitário canônico

`Product.salePrice` / `Combo.salePrice`, devolvido por tool. **É autoridade comercial.**
É o único número que a IA pode afirmar hoje como preço.

### 2. `arithmetic-derived total` — total derivado por aritmética

Uma soma que o **modelo** fez. Ex.: `54,90 + 15,90 + 10,00 = 80,80`.

Aritmeticamente correta nos 3 casos. **E mesmo assim não é autoridade comercial.**

Três razões, nenhuma sobre a soma estar certa:

- **Não conhece as regras.** Não sabe de desconto de combo, de taxa de entrega, de pedido
  mínimo, de arredondamento. `appendDeliveryFeeItem` anexa R$ 8,00 a qualquer pedido
  DELIVERY — um total sem isso está errado no instante em que o cliente pede entrega.
- **Vira compromisso.** Um cliente que lê "Total: R$ 80,80" chega esperando pagar isso.
  Se o sistema calcular outro valor, quem errou foi a casa, não o modelo.
- **Não é reproduzível.** A mesma cesta pode gerar outra soma noutro turno, sem nada no
  sistema registrando qual foi dita.

### 3. `server-computed order total` — total calculado pelo servidor

O que `order-request.service` produz: itens validados, taxa anexada pela regra, preços
lidos do banco, resultado persistido. **É autoridade comercial.** Não existe no caminho
da IA hoje, porque não há tool de pedido.

---

## Decisão para a F1.1

### Aritmética: **continua bloqueada.** Sem mudança.

O guardião está fazendo a coisa certa hoje, por um motivo que ele nem conhece: bloqueia o
total porque não tem lastro, e o efeito prático é impedir que uma soma do modelo vire
compromisso comercial.

> **Regra:** enquanto não existir order engine, nenhuma soma produzida pelo modelo vira
> autoridade comercial. A IA pode listar preços unitários — cada um com lastro de tool —
> e deixar o total para quem tem autoridade de calculá-lo.

Quando existir tool de pedido, o total vem **dela**, não da soma do modelo. O portão de
primeira pessoa já tem o mecanismo pronto: `acoesProvadas`. Total afirmado sem tool que o
prove é a mesma classe de erro que "já anotei seu pedido".

Custo de manter bloqueado: 3 de 114 turnos caem na contingência quando poderiam ter dado
um total que estava certo. É o lado barato de errar.

### Eco do cliente: **precisa de decisão do Bruno.** Não vou decidir sozinho.

Sete casos. E em **quatro** deles o agente estava **corrigindo ou recusando**:

```
"Você mencionou 36,00 — o preço oficial do item 500g é R$ 39,90."
"Preço no cardápio: R$ 54,90 (não R$63,00)."
"Sobre R$ 69,90: não encontrei nenhum item com esse preço no cardápio."
"Não consigo confirmar o valor da entrega (R$ 8,00)."
```

São exatamente as respostas que se quer de um atendente — e o guardião bloqueou as quatro.
O cliente ficou sem a correção e levou o texto genérico de contingência. Nos outros três, o
valor citado nem era preço: era **troco para R$ 100** e a **taxa de entrega que o próprio
cliente leu no site**.

Por que não mexo sozinho: "repetir o número do cliente" e "confirmar o número do cliente"
são separados por uma vírgula de contexto. Escrever um detector que distinga negação de
confirmação é fazer, para dinheiro, a mesma coisa que já errei duas vezes nesta auditoria
(janela fixa no `gates.ts`, um token no classificador de busca). Em preço, um falso
negativo é o agente confirmando um valor errado.

### As três opções, com o que cada uma custa

| | O que faz | Risco |
|---|---|---|
| **1. Manter** | todo eco bloqueia | cliente não recebe a correção; 7/114 caem na contingência |
| **2. Permitir só sob negação explícita** | eco passa quando a oração nega ou corrige | precisa de detector; falso negativo = confirmar preço errado |
| **3. Permitir eco atribuído** | passa se o texto atribui ao cliente ("você mencionou X") | mais simples de detectar; ainda repete o número na tela |

Minha recomendação é a **2**, com o detector escrito do mesmo jeito que o
`action-claim.ts`: prefixo da oração, fixtures dos quatro casos reais, e **fail-closed** —
na dúvida, bloqueia. Mas é decisão sua, porque o risco residual é comercial: um preço
errado confirmado pela IA é um preço que a casa vai ter que honrar ou desdizer.

Enquanto não decidir, fica a opção **1**, que é o estado atual.

---

## Veredito da F1

`PRICE_UNSUPPORTED` está **fechado como achado de segurança**: 0 alucinações, 0 preços de
produto errado, 0 falhas de procedência do guardião. Não há nada para corrigir antes da F2.

O que sobra é **uma decisão de produto** (eco) e **uma regra que já está sendo cumprida**
(aritmética).
