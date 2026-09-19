# CASA ROXA · COMMERCE UX RC3-B.1

**Transparência de preço no montador** · staging · 2026-09-19

> Só apresentação. **O cálculo financeiro do servidor não foi tocado** e produção
> permaneceu somente leitura — a Coxa continua `showInMenu = false`.

---

## 1. O achado

```
Cardápio           "Combo Coxa e Sobrecoxa · A partir de R$ 56,90"
Montador, etapa 1   rodapé: R$ 79,70
Revisão             R$ 79,70 − R$ 22,80 = R$ 56,90
```

A regra financeira sempre esteve certa. O que estava errado era **o que aparecia**: o
rodapé somava preço de tabela do que já tinha sido decidido e ignorava o desconto de
combo, que só materializava na última tela. O cliente montava um combo anunciado a
R$ 56,90 vendo R$ 79,70 o caminho inteiro.

---

## 2. O que existia, auditado

```ts
totalDraft(d)   // soma de TABELA, só dos passos já alcançados  → rodapé e resumo lateral
precoFinal(d)   // precoCombo(...) — elegibilidade, desconto e total efetivo → só a revisão
```

Ou seja: a primitiva certa já existia e já era a mesma do servidor
(`buildMonteSeuComboItems` chama `precoCombo`). Ela simplesmente não era usada durante a
montagem.

---

## 3. A semântica nova

```
total principal = o que o cliente pagaria AGORA, na configuração atual
```

`totalDraft` foi removido (virou código morto) e o rodapé, o resumo lateral e a revisão
passaram a usar o mesmo `totalVisivel(d)`, derivado de `precoCombo`. **Nenhuma fórmula de
desconto foi duplicada no React.**

| estado | total principal | linha secundária |
|---|---|---|
| combo elegível | preço de combo | economia |
| acompanhamento removido | soma avulsa | — (a economia some) |
| acompanhamento trocado por maior | combo + diferença | economia (fixa) |

---

## 4. Provado nas três famílias (§8)

Não é ajuste de Coxa — a semântica vale para o motor inteiro:

```
Coxa 4 un   etapa 1 → R$ 56,90   (era R$ 79,70)
Coxa 6 un            → R$ 69,90
Costela 1kg etapa 1 → R$ 119,90  (era R$ 79,90 e subia até R$ 132,70)
Frango      etapa 1 → R$ 99,90
```

Cada um conferido contra o valor que o **servidor** calcularia para a mesma configuração,
dentro do próprio teste.

### Estado não elegível (§4)

```
Coxa 4 un, "Não quero maionese"
  → R$ 61,80 na hora (26,90 + 12,00 + 15,90 + 7,00)
  → a linha de economia desaparece
  → o servidor calcula o mesmo 6180
```

### Troca por opção maior (§5)

```
Coxa 4 un, Maionese 350g → 500g
  → R$ 59,00 na hora  (56,90 + (20,00 − 17,90))
  → desconto de combo permanece fixo
```

### Paridade (§12)

```
total do rodapé nas etapas == total da revisão == total autoritativo do servidor
```

---

## 5. O que NÃO mudou (§9)

```
git diff -- src/domain/monte-seu-combo.ts src/server/   →   VAZIO
```

`precoCombo()`, `distribuirDesconto()`, `createPublicOrderRequest`, autoridade de preço e
snapshots de linha: intocados. O client continua sendo **preview**; a autoridade é do
servidor, e isso segue provado no `uxrc3b-01` (payload com `totalCents`/`comboCents`
injetados é ignorado, total persistido continua 6990).

Diff total do RC3-B.1: **3 arquivos de apresentação** + 1 de teste.

---

## 6. Rodapé no celular (§14)

Prioridade visual é o preço final. Medido em 360 px:

```
Total do combo
R$ 56,90                [ Continuar ]
Economia R$ 22,80

altura do rodapé 72 px · botão 52 px · sem overflow horizontal
linha secundária em UMA linha (white-space: nowrap), sem quebra
```

O **preço avulso** (R$ 79,70) não vai para o rodapé: ele fica no resumo lateral do desktop
e na revisão, onde há espaço. Congestionar o rodapé com três informações competiria com o
número que importa.

Linguagem: só "Economia R$ 22,80" — **nada** de "29% OFF", "promoção" ou "imperdível"
(há teste varrendo isso).

---

## 7. Acessibilidade (§15)

Nenhum preço riscado. O preço avulso, onde aparece, vem **rotulado** — `Avulso R$ 79,70`
e `Economia R$ 22,80` — em vez de dois números soltos ligados por um `<s>` que leitor de
tela não sabe interpretar. Quem lê em voz alta ouve o rótulo junto do valor.

---

## 8. Regressões (§16/§17)

```
analytics        nenhum evento novo (Slice G segue fora)
Coxa             2 un à-la-carte · 4/6 no montador · detalhe direto · rótulos de comanda
                 exclusão do PONTO · Home e Hub inalterados · recheada ausente
                 combos prontos antigos ocultos
                 → todas as suítes do RC3-B reexecutadas e verdes
```

---

## 9. Gates

```
price-UX targeted   10 ✔ (tests/components/builder-preco-visivel.test.tsx)
Coxa targeted       provas do RC3-B reexecutadas
unit               359 ✔ (32 arquivos)
componentes        156 ✔ (18 arquivos)
integração         633 ✔ (72 arquivos)
segurança          189 ✔ (22 arquivos)
tsc 0 · lint 0 · npm audit 0 e 0 · expected failures 0 · waiver 0
```

### O `opsext-02` — diagnóstico CORRIGIDO no RC3-B.2

> **O que este documento dizia antes estava errado.** A explicação registrada aqui era
> "dependência não declarada dos `Settings.whatsappNotify*`". O RC3-B.2 provou contra o
> código que isso é impossível: o arquivo **já mocka `sendText`**, e `sendText` é o único
> consumidor de toggle em todo o caminho. A rodada verde depois de ligar os toggles foi
> coincidência, e eu a tratei como causa. A leitura dos tempos também estava invertida:
> ~1,7 s é a duração de uma rodada **verde** (medida: 19 ✔ em 1,85 s), não de uma falha.

A causa real são **dois** mecanismos, ambos reproduzidos e medidos no RC3-B.2 (ver
[CASA-ROXA-COMMERCE-UX-RC3-B2.md](CASA-ROXA-COMMERCE-UX-RC3-B2.md)):

```
1. fila GLOBAL   dispatchOutbound reivindica TODA linha PENDING, não só as do arquivo;
                 intenções de outro dono consomem a janela `take: limit` e inflam wa.sends
2. dois relógios nextAttemptAt tem default now() do POSTGRES; o filtro usa now() do NODE.
                 Medido: Postgres 4-5 ms à frente (60/60 amostras) → 2 em 30 linhas
                 recém-criadas ficam invisíveis para o próprio worker
```

Nenhum dos dois é defeito de aplicação — o diff de `src/` no RC3-B.2 é **vazio**.

## 10. Produção

```
runtime = e0f111a · restarts 0
Coxa    = 0 de 8 produtos na vitrine
escritas em produção = 0
```

---

## DELIVERY

```
old sticky semantics     = soma de preço de TABELA dos passos já alcançados;
                           desconto só materializava na revisão
new sticky semantics     = o que o cliente pagaria AGORA na configuração atual,
                           pela mesma primitiva do servidor (precoCombo)

Coxa 4 standard display  = R$ 56,90  (era R$ 79,70)
Coxa 6 standard display  = R$ 69,90

remove-side display      = cai na hora para a soma avulsa (R$ 61,80) e a economia some
upgrade display          = combo + diferença na hora (R$ 59,00)
addon display            = somado ao preço efetivo, em tempo real (extras já eram somados
                           fora do comboCents e continuam assim)

Costela regression       = etapa 1 mostra R$ 119,90 (preço de combo autoritativo)
Frango regression        = etapa 1 mostra R$ 99,90

client/server parity     = cada caso do teste compara o exibido com o que `precoCombo`
                           devolveria — a mesma função que o servidor usa
server authority         = INTOCADA (diff vazio em monte-seu-combo.ts e src/server/);
                           payload com preço injetado segue ignorado

mobile                   = 360/390/430 sem overflow; rodapé 72 px; linha secundária em
                           uma linha; prioridade visual no preço final
accessibility            = sem preço riscado; "Avulso …" e "Economia …" rotulados

Coxa publication contract = inalterado — 2 un à-la-carte, 4/6 no montador, recheada e
                           combos prontos fora; produção continua showInMenu=false

targeted                 = 10 ✔ (price-UX) + suítes do RC3-B
unit                     = 359 ✔        components = 156 ✔
integration              = 633 ✔        security   = 189 ✔
tsc = 0 · lint = 0 · audit = 0 e 0

production mutations     = 0

reviewer verdict         = o preço exibido durante a montagem é, em toda configuração
                           testada, o valor que o servidor persistiria
final verdict            = COMMERCE UX RC3-B.1 = READY FOR PROD RC BUILD
```

**PARADO.** RC não buildado. Nada deployado. Coxa não publicada.
