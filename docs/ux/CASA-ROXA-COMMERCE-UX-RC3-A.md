# CASA ROXA · COMMERCE UX RC3-A

**Hub `/encomenda` + fluxo de assados + dívida de teste da comanda** · staging · 2026-09-18

> Implementação em STAGING. Nada deployado, nenhuma migration, catálogo de produção
> intocado. Produção foi lida, nunca escrita.

---

## 1. Baseline / drift gate

```
produção   = casa-roxa-gestao:release-20260918-commerce-ux-rc2-cozinha-5db1fea
             running · restarts 0 · /app/COMMIT commit=5db1fea
branch     = slice0-a
HEAD       = f65cb9f (docs do RC3 discovery)
git status = limpo (só `prototipos/` untracked, fora do build)
```

A base contém tudo o que precisa conter:

```
745d68e (RC1) ⊂ HEAD    ac1c419 (impressão) ⊂ HEAD    c1f170e (RC2) ⊂ HEAD    5db1fea ⊂ HEAD
```

Nem produção nem HEAD andaram desde o discovery — nada a caracterizar, nada sobrescrito.

---

## 2. Canários naturais (produção, somente leitura)

```
OrderRequests desde o RC1   = 0
Sales desde o RC1           = 0
requestedCouponCode não-nulo = 0
totais: OrderRequest 36 · Sale 202
Coxa: 0 de 8 produtos e 0 de 4 combos na vitrine
```

```
RC1 builder canary          = PENDING
RC1 scheduled coupon canary = PENDING
RC2 canaries                = PENDING
```

Nenhum canário surgiu; nada foi fabricado; nada bloqueia o RC3-A.

---

## 3. Contrato preservado de `/encomenda`

O componente **não foi copiado**: `EncomendaClient` é literalmente o mesmo, agora montado
por `/encomenda/assados`. Sobreviveram, verificados em staging e por teste:

```
vários itens · quantidade · data/hora · PICKUP · DELIVERY · PONTO · CEP · endereço
nome · telefone · observações · submissionId (idempotência) · leadTimeNotice
```

**Correção ao enunciado do GO, mantida do discovery:** *cupom não pertence a
`EncomendaClient`*. O cupom estrutural do RC1 (P3) vive em `/checkout`
(`CheckoutClient` / `ConfirmOrderDialog`); `grep coupon` em `EncomendaClient.tsx` = 0.
Nada de cupom foi adicionado a `/encomenda/assados` neste GO.

---

## 4–5. `/encomenda` antes e depois

**Antes:** um segundo catálogo geral — 21 produtos (12 CONGELADOS · 4 ACOMPANHAMENTOS ·
3 COSTELA · 2 FRANGO) + 2 combos, com acordeão por categoria.

**Depois:** um Hub que faz uma pergunta e oferece quatro caminhos. Nenhum produto é
renderizado na página.

```
H1: "O que você quer encomendar?"

[ Monte seu combo ]        → /encomenda/combos      destino=combo
[ Monte a sua marmita ]    → /encomenda/marmitas    destino=marmita   (aviso "Sai sábado")
[ Carnes e assados ]       → /encomenda/assados     destino=assados
[ Pedido maior ou evento ] → #evento                destino=evento
```

Cada porta tem ícone próprio e uma frase que a diferencia das outras três — não são
quatro cards iguais. O aviso de dia da marmita vem de `diasDisponiveis(kitchenHours)`,
nunca escrito na mão.

---

## 6. Congelados — uma casa comercial só

`/encomenda/assados` **não recebe** `CONGELADOS`, `EMPORIO` nem `CASA_CHURRASCO`. A
exclusão é estrutural (`requiresKitchen` + categoria do enum), não por nome.

O Hub tem uma ponte factual, secundária, que só aparece quando existe item de prateleira:

```
"Procurando congelados, queijos e doces?  → /emporio#congelados"
```

Ela **não** é uma das quatro portas — é uma linha de texto abaixo delas.

---

## 7–9. `/encomenda/assados` e o resolvedor puro

Rota nova: `src/app/(site)/encomenda/assados/page.tsx`. Reusa `EncomendaClient`.

O catálogo vem de uma função **pura** nova em `src/domain/merchandising.ts`:

```ts
encomendaAssadosCatalog(menu, nomesDeMontador) → { itens, assados, acompanhamentos, foraDoFluxo }
```

```
DB calls = 0 · Prisma = 0 · efeitos colaterais = 0 · determinístico
```

Ela é derivada do **mesmo** `cardapioMerchandising` que o RC2 já usa — a decisão de onde
cada família mora continua num lugar só. Provado por teste: `c.assados` e
`c.acompanhamentos` são idênticos aos do cardápio.

Catálogo resultante em staging (PICKUP): **Frangos 1 · Costela 2 · Acompanhamentos 2**.
Nenhum congelado, nenhuma marmita, nenhum combo pronto.

| fica de fora | por quê |
|---|---|
| CONGELADOS · EMPORIO · CASA_CHURRASCO | RC2 deu a eles uma casa comercial só: o Empório |
| Marmita de Costela G · Marmita de Frango G | `/encomenda/marmitas` resolve melhor — não duplicar descoberta |
| entidades `Combo` | `/encomenda/combos` é a porta delas no Hub |

---

## 10–12. Pedido maior / evento

**Auditoria antes de implementar:** não existe no schema nenhum modelo de `Lead`,
`Contact`, `Opportunity`, `Inquiry` ou equivalente. Criar um exigiria migration — fora
deste GO. Então:

```
lead persistence = NOT IMPLEMENTED
```

O que foi implementado é o que o discovery recomendou (opção B): formulário curto →
WhatsApp com contexto. `src/domain/pedido-evento.ts` (puro) valida e monta a mensagem;
`PedidoEventoForm` só renderiza e abre o link **quando o cliente clica**.

```
Olá! Gostaria de fazer um pedido maior.

Nome: Bruno
Data: 27/09/2026
Pessoas: 30
Pedido/necessidade: Almoço de aniversário com costela e frango
```

Medido em staging, com `window.open` interceptado (nada foi enviado):

```
https://wa.me/5514996632710?text=…
```

```
destino do WhatsApp = Settings.whatsappNumber, via whatsappLink() — NUNCA hardcoded
                      (sem número configurado, o formulário some e explica o porquê)
envio automático    = nenhum; o cliente revisa a mensagem no WhatsApp
dado técnico interno na mensagem = nenhum (sem rota, id, versão, origem — teste cobre)
telefone no corpo   = não (ele é o remetente, não conteúdo)
```

**Privacidade (§12):** o analytics leva só `pedido_evento_whatsapp` + `origem=encomenda`.
Nome, telefone e descrição não vão para lugar nenhum além do WhatsApp do cliente — há
teste que varre os atributos do botão procurando PII.

---

## 13–15. Compatibilidade de links legados

```
/encomenda?ponto=<valor>  → 307 → /encomenda/assados?ponto=<valor>   (redirect server-side)
```

Encoding preservado (`ponto com espaço` → `ponto%20com%20espa%C3%A7o`), sem loop
(o destino não redireciona de volta). Verificado em staging: `/encomenda?ponto=lencois`
abre o fluxo avançado com **Ponto Lençóis já selecionado**.

### Auditoria dos demais parâmetros (§14)

Varredura de todos os links para `/encomenda` no código:

| parâmetro | uso real | decisão |
|---|---|---|
| `?ponto=` | sim — ponto de retirada de Lençóis | **preserve** (redirect acima) |
| qualquer outro | **nenhum**. Todos os links internos para `/encomenda` são sem query | nada a fazer — não inventei compatibilidade hipotética |

Também ajustei dois CTAs que ficariam sem sentido: `MenuItemCard` e `MenuItemDetail`,
no botão "Encomendar" de item **sob encomenda**, passaram a apontar para
`/encomenda/assados` — o cliente clicou num produto específico, mandá-lo ao Hub genérico
seria perder a intenção. `PublicHeader` e o CTA "Quer para outro dia?" da Home continuam
apontando para `/encomenda`, que é o Hub — ali a intenção é genérica mesmo.

### Degradação honesta, consequência direta do §6

O modo PONTO do `EncomendaClient` sempre vendeu **apenas CONGELADOS** — e congelados
saíram deste fluxo por decisão do §6. Então, no modo PONTO, a lista fica vazia.

Antes o cliente adicionava congelados ali mesmo; agora precisa de um clique a mais.
Para não virar beco sem saída, o estado vazio do modo PONTO deixou de mandar "use o link
acima" e virou um link direto, carregando o ponto:

```
"O ponto parceiro entrega congelados e itens do empório.
 Encomendar no Ponto Lençóis → /emporio/encomenda?ponto=lencois"
```

Vale registrar que `/emporio/encomenda?ponto=lencois` **é o link que a Casa Roxa
divulga** para o ponto de Lençóis — ou seja, o caminho canônico continua intacto; o que
mudou foi o atalho secundário.

---

## 16–18. Regressões P1, P2 e idempotência

```
P1 CEP          DELIVERY em /encomenda/assados exibe o campo CEP (verificado em staging)
                regra territorial continua no servidor — o client só exige completude
                tests/components/encomenda-client.test.tsx segue verde (4 casos de CEP)
P2 lead time    orderLeadTimeHours = 0  → NENHUMA copy de antecedência (Hub e assados)
                orderLeadTimeHours > 0  → "pelo menos N horas", valor real
                não há mistura com kitchenCutoffHours
idempotência    submissionId intocado; rc-submission-idempotency.test.ts verde
                as primitivas consolidadas não foram tocadas
```

---

## 19–23. Impressão: a dívida do `ac1c419`

### O bug, medido

A regra antiga reservava `floor(W/2) − 2` para o nome, assumindo um prefixo de 2
caracteres (`2x`); a linha montada era `quantidade + espaço + nome` — 3. Em letra
dobrada cada caractere ocupa 2 colunas, então a conta estourava o papel. E a
continuação era cortada em `NOME_MAX + W − 3`, perdendo caracteres de nomes longos.

### RED — a suíte nova contra o código anterior ao RC3-A

```
FAIL  6. NENHUMA LINHA ESTOURA A LARGURA DO PAPEL > encomenda · w=42
  54 col :: [G]0,440kg print01-Coxa e Sobr[N]
  44 col :: [G]2x print01-Costela 1kg[N]
FAIL  6. … > encomenda · w=32
  36 col :: [G]ENCOMENDA ER-26275[N]
  42 col :: [G]p/ dom., 20/09, 10:00[N]
  44 col :: [G]0,440kg print01-Coxa e[N]
  34 col :: [G]2x print01-Costel[N]
FAIL  6. … > texto · w=42  ·  54 col e 44 col
FAIL  6. … > texto · w=32  ·  44 col e 34 col
FAIL 10. comanda da venda: observação de item truncada (OBS_MAX perdia caracteres)

Tests  6 failed | 17 passed (23)
```

### GREEN — mesma suíte com o RC3-A

```
Tests  23 passed (23)
```

### O algoritmo (§20/§21) — genérico, nunca por produto

`src/domain/thermal-print.ts`, puro:

```ts
formatThermalItem({ largura, quantidade, nome, indent }) → ThermalLine[]
formatThermalDestaque({ largura, texto, prefixo, prefixoContinuacao }) → ThermalLine[]
formatThermalTexto(largura, texto) → ThermalLine[]
colunasDoPapel(?w=) · quantidadeLabel(q) · quebrarTexto(texto, capPrimeira, capResto)
```

O orçamento é calculado da largura real, do **tamanho real da quantidade** e do
separador. Não existe nenhuma regra que olhe para o nome do produto — nada de
`if (nome.includes("Coxa"))`.

Invariantes, provados em 41 casos unitários (4 larguras × 7 nomes + bordas):

```
toda linha visual ≤ W · nenhum caractere perdido · quantidade aparece 1×
continuação identificável pelo recuo · determinístico
```

Detalhe que o próprio teste me obrigou a corrigir: partir uma palavra ao meio só para
ganhar uma linha (`Enroladin` / `ho de Presunto…`) não ajuda ninguém na cozinha. Quando
a primeira palavra não cabe ao lado da quantidade mas caberia na continuação, a
quantidade fica sozinha em destaque e o nome começa na linha seguinte.

### Quantidade fracionária (§22)

Resolvida de verdade, sem esconder nem truncar o `kg`:

```
w=42  "0,440kg Coxa e Sobrecoxa Re" → 42 colunas exatas, continuação recuada
w=32  quantidade em destaque + nome na continuação
w=24  idem — o kg nunca é cortado
```

### 42 mm × 32 mm (§23)

Mesma informação semântica nas duas larguras; o 32 quebra em mais linhas, e isso é
esperado. O cabeçalho `ENCOMENDA ER-26273`, que em 32 colunas não cabe numa linha,
passa a quebrar em duas — a identidade da encomenda continua legível. Quantidade,
identidade do produto, `MONTAGEM:`/`SEM …` e `OBS:` permanecem nas duas.

**Compatibilidade do caixa:** sem `?w=` a saída é **byte a byte** igual a `w=42`, e
`?w=` inválido (`9`, `99`, `abc`, vazio, `32.5`, `-32`) cai em 42 — nas duas rotas.

### §24 — nome curto de comanda: contrato registrado, não implementado

O discovery mostrou que em 32 colunas `Coxa e Sobreco` é idêntico para tradicional e
recheada. Isso **não** foi implementado aqui. Contrato para o RC3-B:

```
future Coxa kitchen label
must distinguish TRADICIONAL vs RECHEADA
within the first visible segment
```

Nenhuma migration foi criada para isso. O RC3-B decide o mecanismo.

### §25/§26 — segurança e ausência de impressão física

`auth()` preservado nas duas rotas; o middleware não foi afrouxado. Teste 9 prova que
sem sessão o retorno é 401 e que nada do conteúdo (COZINHA, nome do produto, MONTAGEM)
aparece. Nenhum teste toca `localhost:9123` ou `localhost:9124` — o que se exercita é a
geração do texto.

---

## 27. Analytics do Hub

```
data-umami-event="encomenda_hub_click"
data-umami-event-destino="combo" | "marmita" | "assados" | "evento"
```

**Decisão documentada:** não reusei `montador_click`. Só duas das quatro portas são
montadores; misturar as outras duas tornaria aquela métrica — e o seu `origem` — ambígua,
e deixaria "assados" e "evento" sem como medir. O evento mora no `<a>`, uma vez por
clique; há teste contando que não existe nenhum `data-umami-event` fora dos 4 links do
Hub e do botão do evento.

---

## 28. SEO / URL

```
/encomenda          continua sendo a URL principal (agora Hub) — title/description novos
/encomenda/assados  rota nova, com metadata própria
sitemap             INALTERADO
```

A política atual do sitemap inclui `/`, `/cardapio`, `/emporio` e as páginas de produto —
**a árvore `/encomenda` nunca esteve lá**, nem o Hub, nem `/encomenda/combos`, nem
`/encomenda/marmitas`. Incluir `/encomenda/assados` seria mudar a política, não
preservá-la; fica fora deste GO. Nenhuma URL de produto foi removida.

---

## 29–30. Acessibilidade e mobile

Medido no viewport de 360 px:

```
H1 por página        = 1
overflow horizontal  = nenhum (scrollWidth 360 = innerWidth 360)
portas (alvo de toque) = 328 × 148–196 px
campos do formulário = 46–48 px de altura (textarea 96)
labels sem `for`     = 0
```

Validação do formulário: cada campo recebe `aria-invalid`, a mensagem de erro é ligada
por `aria-describedby`, e o submit inválido **foca o primeiro campo com erro**
(`evento-nome`) em vez de deixar o cliente caçando o problema.

---

## 31. Fluxos validados em staging

```
/encomenda                          → Hub, 4 portas, nenhum produto renderizado
/encomenda → Combo                  → /encomenda/combos abre normal (Costela e Frango)
/encomenda → Marmita                → /encomenda/marmitas abre na etapa 1 de 6
/encomenda → Carnes e assados       → catálogo Frangos 1 · Costela 2 · Acompanhamentos 2
/encomenda → Pedido maior/evento    → formulário, validação e link de WhatsApp corretos
/encomenda?ponto=lencois            → 307 → /encomenda/assados?ponto=lencois, ponto selecionado
/encomenda/assados PICKUP           → catálogo com quantidade e resumo
/encomenda/assados DELIVERY         → campo CEP presente
/encomenda/assados PONTO            → explica e leva a /emporio/encomenda?ponto=lencois
```

```
erros de console = 0 · erros de servidor no dev log = 0
```

Produção não foi tocada em nenhum momento.

---

## 32. Coxa continua fora

```
menções a "coxa" adicionadas em src/ pelo RC3-A = 0   (só aparecem em fixtures de teste)
deep links de família no código = ?combo=costela · ?combo=frango   (nenhum ?combo=coxa)
showInMenu alterado = nenhum
produção: 0 de 8 produtos e 0 de 4 combos de Coxa na vitrine
```

Há teste de integração que falha se qualquer item de Coxa aparecer no catálogo do fluxo
avançado.

---

## 33/35. Gates

```
alvo do RC3-A
  thermal-print (unit)             41 ✔
  pedido-evento (unit)             10 ✔
  merchandising/assados (unit)      6 ✔  (19 no arquivo)
  print-01-comanda (integração)    23 ✔  (caso 6 nasceu RED)
  uxrc3-01-assados (integração)     6 ✔
  encomenda-hub (componentes)      14 ✔
  encomenda-assados (componentes)   9 ✔

suítes completas
  unit           322 ✔ (30 arquivos)
  componentes    112 ✔ (15 arquivos)
  integração     597 ✔ (69 arquivos)
  segurança      189 ✔ (22 arquivos)
  tsc 0 · lint 0 · npm audit 0 · npm audit --omit=dev 0
  expected failures = 0 · waiver = 0
```

### O flake `opsext-02` — caracterizado, não ignorado

Ele reapareceu numa das rodadas e, em vez de aceitar "é o flake conhecido", fui atrás:

```
rodada 1: 20 ✔   rodada 2: 20 ✔   rodada 3: 6 ✘   (código idêntico)
cada arquivo SOZINHO: opsext-02-outbox 19/19 em ~26 s · sending-before-io 1/1
o PAR junto termina em ~2–4 s em vez de ~26 s → trabalho sendo pulado, não acelerado
falha: `dispatchOutbound({limit:100})` deixa a linha em PENDING (esperado SENT),
       em tests/integration/opsext-02-outbox.test.ts:174 e :183
```

Ou seja: **isolamento entre os dois arquivos `opsext-02`**, não timing. O RC3-A não toca
nenhum arquivo de outbound/outbox/notification/dispatch — a varredura do diff volta
vazia. A rodada completa final fechou **597/597**. Foi aberta uma tarefa separada para
corrigir o isolamento (reproduzir, achar o estado compartilhado, exigir 10 rodadas
verdes seguidas do par, sem retry nem skip).

---

## 34. Revisão adversarial

| tentativa de provar que quebrou | resultado |
|---|---|
| `/encomenda` ainda é um segundo catálogo | **não** — nenhum produto renderizado (teste + staging) |
| congelados continuam duplicados | **não** — fora de `/encomenda/assados` por regra estrutural |
| `?ponto=lencois` quebrou | **não** — redireciona e preseleciona o ponto; degradação documentada acima |
| pedido avançado multi-item sumiu | **não** — mesmo componente, em `/encomenda/assados` |
| CEP se perdeu na mudança de rota | **não** — campo presente no DELIVERY; 4 testes de CEP verdes |
| copy de antecedência regrediu | **não** — 0 → sem copy, >0 → valor real, nas duas páginas |
| dá para duplicar OrderRequest | **não** — `submissionId` intocado, suíte de idempotência verde |
| o formulário de evento vaza PII no analytics | **não** — só `origem`; teste varre os atributos |
| número de WhatsApp hardcoded errado | **não** — vem de `Settings.whatsappNumber`; staging provou |
| linha de impressão ainda estoura W | **não** — caso 6 verde nas 2 rotas × 2 larguras |
| kg fracionário é truncado | **não** — `0,440kg` e `1,250kg` íntegros em 42 e 32 |
| saída de 42 perde informação | **não** — byte a byte igual à de hoje sem `?w=` |
| saída de 32 perde informação | **não** — quebra em mais linhas, conteúdo íntegro |
| auth enfraquecida | **não** — 401 sem sessão, sem vazar conteúdo; middleware intocado |
| Coxa vazou | **não** — 0 menções em `src/`, 0 na vitrine de produção |

Dois achados reais surgiram durante a revisão e **foram corrigidos antes de declarar
pronto**: o modo PONTO ficando sem saída (corrigido com o link direto que carrega o
ponto) e uma segunda consulta redundante a `Settings` no Hub (unificada numa leitura só).

---

## 36. Produção

```
deploy = nenhum · UPDATE/INSERT/DELETE = nenhum · migration = nenhuma
edição de catálogo = nenhuma · leituras = runtime, canários, censo da Coxa
```

---

## DELIVERY

```
baseline                 = prod 5db1fea · branch slice0-a · HEAD f65cb9f · árvore limpa
                           contém RC1 + RC2 REV-B + ac1c419

RC1 canaries             = builder PENDING · scheduled coupon PENDING (0 encomendas, 0 cupons)
RC2 canaries             = PENDING (0 encomendas e 0 vendas desde o deploy)

/encomenda before        = segundo catálogo: 21 produtos (12 CONGELADOS · 4 ACOMPANHAMENTOS ·
                           3 COSTELA · 2 FRANGO) + 2 combos
/encomenda after         = Hub: 1 H1, 4 portas, zero produto renderizado, ponte factual
                           para o Empório quando existe item de prateleira

Hub doors                = combo → /encomenda/combos · marmita → /encomenda/marmitas
                           assados → /encomenda/assados · evento → #evento

/encomenda/assados catalog = encomendaAssadosCatalog(menu, MARMITA_PRODUTOS) — puro,
                           0 consultas, derivado do mesmo merchandising do RC2.
                           Staging: Frangos 1 · Costela 2 · Acompanhamentos 2
frozen in assados        = 0 (CONGELADOS, EMPORIO e CASA_CHURRASCO excluídos estruturalmente)
marmita SKUs in assados  = 0 (têm montador próprio)
combo SKUs in assados    = 0 (têm porta própria no Hub)

legacy ?ponto            = /encomenda?ponto=X → 307 → /encomenda/assados?ponto=X
                           encoding preservado · sem loop · ponto preselecionado
                           demais parâmetros: nenhum em uso real → nada inventado
                           CTAs de item sob encomenda repontados para /encomenda/assados

Event flow               = formulário (nome, telefone, data, pessoas, descrição) →
                           validação → WhatsApp aberto pelo clique do cliente
lead persistence         = NOT IMPLEMENTED (não existe Lead/Contact/Opportunity no schema;
                           criar exigiria migration, fora deste GO)
WhatsApp destination source = Settings.whatsappNumber via whatsappLink() — nunca hardcoded
analytics                = encomenda_hub_click{destino} · pedido_evento_whatsapp{origem}
                           sem PII; 1 clique = 1 evento; decisão de não reusar
                           montador_click documentada (§27)

print bug RED            = 6 falhas contra o código anterior, com as colunas medidas
                           (54 col num papel de 42 com quantidade por peso)
width algorithm          = src/domain/thermal-print.ts, puro e genérico; orçamento
                           derivado de W, do tamanho real da quantidade e do separador;
                           nenhuma regra por produto
fractional quantity      = 0,440kg e 1,250kg íntegros em 24/32/42/48
w42                      = sem ?w= é byte a byte igual ao de hoje
w32                      = mesma informação semântica, mais linhas
auth                     = preservada; 401 sem sessão e sem vazamento de conteúdo
physical print performed = NENHUMA (agentes 9123/9124 não foram tocados)

permanent print tests    = tests/integration/print-01-comanda.test.ts — 23 casos cobrindo
                           os 10 pontos do §19, nas duas rotas
                           + src/domain/thermal-print.test.ts — 41 casos de invariante

P1 regression            = CEP presente e exigido no DELIVERY; regra territorial no servidor
P2 regression            = lead time 0 → sem copy · >0 → valor real (Hub e assados)
submission idempotency   = primitivas intocadas; suíte de idempotência verde

Coxa public              = 0 (0 menções novas em src/, 0 deep link, 0 showInMenu alterado,
                           0 de 8 produtos e 0 de 4 combos na vitrine de produção)

targeted                 = 41 + 10 + 6 + 23 + 6 + 14 + 9 — todos verdes
integration              = 597 ✔ (69 arquivos)
unit                     = 322 ✔ (30 arquivos)
components               = 112 ✔ (15 arquivos)
security                 = 189 ✔ (22 arquivos)
tsc                      = 0
lint                     = 0
audit                    = 0 e 0 (--omit=dev)

production mutations     = 0

reviewer verdict         = 14 tentativas de quebrar, nenhuma procedeu; 2 achados reais
                           corrigidos antes de declarar pronto (modo PONTO sem saída,
                           consulta redundante a Settings)
final verdict            = COMMERCE UX RC3-A = READY FOR PROD RC BUILD
recommended next GO      = "COMMERCE UX RC3-A · PROD RC BUILD"
```

**PARADO.** RC3-B não iniciado. Coxa não publicada. Nada deployado.
