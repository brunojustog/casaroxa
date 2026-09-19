# CASA ROXA · COMMERCE UX RC3-B · PROD RC BUILD

**Coxa tradicional + preço de entrada honesto · 2026-09-19**

> Produção **somente leitura** durante todo o RC. Coxa continua `showInMenu=false` em
> produção. Nada deployado, nada publicado.

---

## 1. Preço de entrada: a decisão e o que mudou (§1/§2/§3)

O pedido original era mostrar "a partir de R$ 54,90" no Combo Frango — o preço da carne
sozinha. A decisão foi a oposta, e é a certa: **o card nunca ancora no preço da proteína**.

```
Costela 500g sozinha   R$  39,90
Coxa 2 un sozinha      R$  13,90     ← conferido no catálogo de produção em 19/09
Coxa 4 un sozinha      R$  26,90
Frango inteiro sozinho R$  54,90
```

Nenhum desses é o preço do combo anunciado. Usar um deles seria prometer na vitrine um
número que não existe na porta de entrada do funil.

O que passou a valer:

```
preço de entrada = SEMPRE comboCents, nunca o SKU de proteína
rótulo           = preço exato quando só há um comprável (ou todos ao mesmo preço)
                   "A partir de" quando há preços diferentes
```

O rótulo deixou de ser escrito à mão por família. O Frango saía exato só porque alguém
digitou assim; a Costela e a Coxa saíam "A partir de" pelo mesmo motivo. Agora sai do
catálogo: se amanhã a Coxa ficar só com 4 un na vitrine, o card vira exato sozinho — e há
teste fixando isso.

A função também virou **uma só**, no domínio, no lugar de duas cópias (Home e Cardápio).

### Continuidade provada, com preço real

```
Card Costela  A partir de R$  84,90  →  Costela 500g padrão no montador  R$  84,90
Card Coxa     A partir de R$  56,90  →  Coxa 4 un padrão                 R$  56,90
Card Frango             R$  99,90    →  Frango padrão                    R$  99,90
```

Cada par é calculado no teste pela **mesma primitiva do servidor** (`precoCombo`), com os
preços de tabela reais. Nenhuma entrada promete menos que o primeiro estado comprável.

---

## 2. Quando o cliente tira um item (§4)

O combo padrão deixa de valer e o total passa a ser item a item. Até aqui a linha da
economia simplesmente sumia e o número mudava sem explicação.

```
rodapé (apertado, mobile)   "Combo alterado — preços individuais"
resumo e revisão            "Ao alterar os itens do combo padrão, cada produto passa a
                             ser calculado pelo preço individual."
```

A explicação ocupa **o mesmo espaço** que a economia ocupava — em vez de o espaço ficar
mudo. Requisitos respeitados: sem modal, sem alarme, sem "você perdeu o desconto", sem
penalidade. E só aparece quando a elegibilidade foi de fato perdida: **trocar** um
acompanhamento por um maior continua sendo combo e não dispara nada.

---

## 3. Diff exato contra produção (§8)

```
e0f111a..3add1d7      34 arquivos
```

Classificação:

```
Coxa builder        montadores.ts · monte-seu-combo.ts · MonteSeuComboClient · CSS
merchandising       cardapio/page.tsx · page.tsx (Home) · encomenda/page.tsx
detail routing      MenuItemCard · MenuItemDetail · public-order-destination.ts
print labels        print-label.ts · comanda-encomenda · comanda-texto
price presentation  BuilderShell · monte-seu-combo.ts (preço de entrada)
tests               12 arquivos
```

Ausências provadas por diff vazio:

```
prisma/ (schema + migrations)          0 arquivos
prisma/seed.ts                          0
src/server/ (QUALQUER arquivo)          0   ← nenhuma mudança de runtime de servidor
outbound-notification / whatsapp        0   ← comportamento de notificação intocado
```

E, por conteúdo:

```
recheada           só aparece em teste de AUSÊNCIA
combo Coxa pronto  não publicado
card de Coxa na Home  não existe
mutação de preço em banco  nenhuma
```

---

## 4. O `opsext-02`: cronologia corrigida (§9)

```
diagnóstico inicial (toggles)   = FALSO
```

Ele não podia estar certo: o arquivo **já mocka `sendText`**, único consumidor de toggle do
caminho. A rodada verde depois de ligar os toggles foi coincidência. A leitura do tempo
também estava invertida — ~1,7 s é a rodada **verde**.

Causas reais, ambas medidas:

```
A  fila GLOBAL + janela `take: limit`
   dispatchOutbound reivindica toda linha PENDING elegível (é o que o cron faz).
   Intenções de outro dono ocupam a janela e a linha do caso fica PENDING.
   Reproduzido: 150 PENDING plantadas → as MESMAS 7 falhas.

B  fronteira de agendamento Node × PostgreSQL
   nextAttemptAt tem default now() do POSTGRES; o filtro usa now() do NODE.
   Medido: Postgres 4-5 ms à frente (60/60 amostras) — e o skew VARIA
   (noutra medição, máx. 1 ms). Daí a intermitência.
   Medido: 2 em 30 linhas recém-criadas invisíveis ao próprio worker.
```

**Comportamento de produção: válido.** `nextAttemptAt` significa "não antes deste instante"
e é respeitado; o cron roda de novo; atraso de milissegundos, nunca perda. A fila global e a
janela são intencionais.

**Problema de teste:** posse de fila não declarada + intenção recém-criada sem garantia de
estar vencida.

**Precondições agora permanentes:**

```
o bloco que despacha é DONO da fila
a intenção nasce inequivocamente VENCIDA
```

```
runtime diff = NENHUM
```

---

## 5. A dívida dos irmãos virou bloqueador — e foi fechada (§10/§11)

Honestidade sobre a sequência:

```
1. RC3-B.2   padrão identificado nos irmãos, NÃO reproduzido → dívida não bloqueante
2. §11       regressão na árvore congelada → data-019-cancel-loyalty caso 16
             falhou em 2 de 4 rodadas completas
             "expected [ 'SENT', 'SKIPPED' ] to include 'PENDING'"
3.           dívida promovida a BLOQUEADOR de RC → corrigida antes do artefato
```

Não é flake, não é ruído de timing, não é CI aleatório.

Antes de editar, a causa foi confirmada **em cada arquivo** — nada foi aplicado por
semelhança de nome:

```
data-019-cancel-loyalty      fronteira de agendamento + janela de fila
data-019-invariants          fronteira de agendamento + janela de fila
opsext-02-sending-before-io  fronteira de agendamento + posse de fila
                             (o mock do provider dispara para CADA linha e sempre lê a
                              linha da sonda — uma linha alheia mediria o instante errado)
```

**Correção de rumo minha, no meio do caminho:** eu tinha concluído que os dois `data-019`
não dependiam da fila, porque não afirmam contagem de envios. A matriz contaminada me
desmentiu: eles afirmam desfecho **terminal depois de UM ciclo**, e o ciclo vai das mais
antigas até `take: limit` — com backlog na frente, a intenção deles não é alcançada.
Filtrar por prefixo não resolve; o que precisa estar vazio é a **fila**.

A precondição de agendamento ficou num helper único (`tests/helpers/outbound.ts`), com o
porquê escrito e deslocamento **menor que o limite de stale** (2 min), para o recovery de
CLAIMED/SENDING continuar se comportando como em produção.

```
semântica do runtime = INTOCADA
fila global · take: limit · nextAttemptAt = contratos preservados
```

### Matriz pós-fix

```
isolados                         5 ✔ · 11 ✔ · 1 ✔
A → B → C                        17 ✔
C → B → A                        17 ✔
contaminado (150 PENDING alheias, acima do limit)   3 × 17 ✔
```

---

## 6. Gates na árvore congelada (§11/§13/§14)

```
functional SHA = 3add1d7        worktree = limpo

integração completa   5 rodadas consecutivas · 636 ✔ cada
unit                  376 ✔ (33 arquivos)
componentes           161 ✔ (18 arquivos)
segurança             189 ✔ (22 arquivos)

tsc = 0 · lint = 0
npm audit = 0 · npm audit --omit=dev = 0
expected failures = 0 · waiver = 0

migrations novas = 0 · prisma/ diff = VAZIO · migrations na árvore = 67
```

Sem toggle manual, sem limpeza privilegiada, sem ordem privilegiada, sem retry seletivo.

---

## 7. Produção no momento do RC (§6/§7/§21)

Drift gate, read-only, imediatamente antes do build:

```
imagem      casa-roxa-gestao:release-20260918-commerce-ux-rc3a-e0f111a
revision    e0f111a                      ✔ esperado
/app/COMMIT e0f111a
lock        38d121c79f5b…
ImageID     sha256:e41abdbea611…
migrations  67                           ✔ esperado
restarts    0
health      site 200 · cardapio 200 · encomenda/combos 200
```

**Sem drift.**

### Baseline da Coxa (§7)

```
produtos com "Coxa"          8
públicos (showInMenu+active) 0
Combos de Coxa públicos      0   (4 combos existem, todos showInMenu=false)
```

| id | produto | preço | active | showInMenu | categoria | cozinha |
|---|---|---|---|---|---|---|
| cmoxicr7g001wltur1b7lgw5t | Coxa e Sobrecoxa — 2 un. | 13,90 | t | **f** | FRANGO | t |
| cmoxicr7i001xltur9yiaaa9h | Coxa e Sobrecoxa — 4 un. | 26,90 | t | **f** | FRANGO | t |
| cmoxicr7k001ylturtdjexyxy | Coxa e Sobrecoxa — 6 un. | 39,90 | t | **f** | FRANGO | t |
| cmskiul660001b4rtlgz1mmiw | Coxa e Sobrecoxa Assada por kg | 44,90 | t | f | FRANGO | t |
| cmsbs24iw000e13w8xqcf7ibr | Coxa e Sobrecoxa Recheada Assada | 49,90 | t | f | FRANGO | t |
| cmsvqm6tk0000iseu734oti94 | Coxa e Sobrecoxa Desossada Temperada (congelada) | 39,90 | t | f | CONGELADOS | f |
| cmsbs24ik000613w886tpr906 | Coxa e Sobrecoxa Recheada (congelada) | 39,90 | t | f | CONGELADOS | f |
| cmsomw25k0001y56splugs55q | Coxa e Sobrecoxa Temperada Crua (congelada) | 22,90 | t | f | CONGELADOS | f |

`availableDays` vazio nos oito.

### Fingerprint (§21)

```
Product (239 linhas)   md5 = ab817bc6c06da77fddd524b0f28c4a02
mutação de catálogo em produção neste RC = NENHUMA
```

A futura mudança de `showInMenu` dos três SKUs é do Boundary 2 do deploy e será contabilizada
à parte.

---

## 8. Cadeia de suprimento (§22)

```
worktree                    limpo
segredos/env rastreados     nenhum (só .example)
dumps                       nenhum
prototipos/                 retirado do contexto de build (era não rastreado)
lock SHA                    38d121c79f5b…  IDÊNTICO ao de produção
                            → zero mudança de dependência
npm audit                   0 e 0
FAXINEIRO/RASTREADOR        ativo em produção, 0 findings
EtherHiding                 0
restarts                    0
```

Nota honesta sobre o §15: o `npm ci` **local** não rodou — o servidor de staging
(`dev-staging.mjs` → `next dev -p 3100`) segura o engine do Prisma e o npm falha com EPERM.
Não derrubei o processo do Bruno por isso. O `npm ci` que define o artefato roda **dentro da
imagem**, na stage `deps`, com `--no-cache` e com o lock verificado idêntico ao de produção.

---

## 9. Artefato (§16)

```
tag         casa-roxa-gestao:release-20260919-commerce-ux-rc3b-3add1d7
ImageID     sha256:91bf4d19991aaa6298aa221c764788cf30d5aaadca2b37498650d55489867812
revision    3add1d7
/app/COMMIT commit=3add1d7
            lock_sha256=38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa
            build_date=2026-09-19T12:32:18Z
size        426.309.561 bytes

node 20.20.2 · next 15.5.24 · react 19.0.0 · prisma ^5.22.0

tar    F:/tmp/casaroxa-rc3b-3add1d7.tar
sha256 55a13c95886c08a28c3eea864601f6ae3c59e5d8e25e7733f55976fa071c9f84
bytes  426.336.256
```

Um build só, `--no-cache`, sem rebuild depois da captura de identidade.

---

## 9b. Fixture de smoke: staging precisou ser alinhado (§ addendum)

O staging **divergia** de produção: catálogo antigo, 33 produtos contra 239, carnes do
montador todas ocultas e com preços diferentes. Testar assim daria falso-negativo.

Fonte de verdade = **leitura de produção** (SELECT apenas).

```
universo pedido      12 produtos (3 Costela + 1 Frango + 3 Coxa + 5 acompanhamentos)
                     — o GO previa 11: os 4 SLOTS de acompanhamento do montador
                       mapeiam 5 PRODUTOS, porque a Farofa tem 180 g e 280 g e cada
                       combo padrão usa uma delas
casaram no staging    7
não existem           5  →  Arroz Branco · Mandioca Cozida com Bacon e Alho 500g
                            Farofa da Casa 180g · Farofa da Casa 280g · Maionese 350g
```

Os cinco existem no staging com **outros nomes e outra semântica** (`Arroz`,
`Farofa da casa`, `Maionese 250g`, `Mandioca amanteigada com alho`). Isso é *semantic
mismatch*, e a regra era **parar e reportar, não adivinhar** — então não foram criados nem
renomeados.

```
linhas alteradas no staging   7
campos alterados              showInMenu + salePrice (apenas)
NÃO alterados                 id · name · slug · active · category · requiresKitchen
                              availableDays · custo · ficha · estoque · imagens · combos
                              Settings · SupplyTrip · PickupPoint
classificação                 FIXTURE TEMPORÁRIA DE SMOKE — não é migração de dado,
                              não é rollout de catálogo, não é preparação de produção
snapshot antes                docs/ux/evidencias/rc3b-staging-snapshot-antes.txt
restore                       exato · diff campo a campo = 0 (exceto updatedAt, que não
                              é restaurável)
```

**Consequência honesta:** a continuidade *entrada → total pagável dentro do montador* não
pôde ser provada de ponta a ponta contra o artefato, porque sem os 5 acompanhamentos o
combo padrão não se forma. Ela **está** provada em dois níveis abaixo, com os preços reais
de produção:

```
domínio      preco-de-entrada.test.ts   17 ✔   (84,90 · 56,90 · 99,90 == precoCombo)
componente   builder-preco-visivel.test.tsx 15 ✔ (inclui tirar acompanhamento →
                                                  total avulso → economia some)
```

O que o artefato provou sozinho: os `comboCents` autoritativos estão no payload
(5690 · 6990 · 8490 · 11990 · 15990 · 9990) e o SKU de 2 un **não** está no montador.

---

## 10. Rollback (§23)

```
Boundary 1 (runtime)        RC3-B  →  e0f111a
Boundary 2 (comercial)      primeiro: showInMenu=false nos 3 SKUs
                            depois, se necessário: runtime → e0f111a
```

Sem migration: o rollback de runtime é swap puro de imagem.

---

---

## 11. Smokes do artefato (§17/§18/§19/§20)

### Boundary 1 — Coxa oculta

```
app Ready                    ✔  (504 ms)   restarts 0
migrations pendentes         0   (67 encontradas, nenhuma a aplicar)
FAXINEIRO                    ativo no artefato
rotas                        / · /cardapio · /encomenda · /encomenda/combos
                             /encomenda/assados  →  todas 200

Cardápio   Combo Costela     "A partir de R$ 84,90"
           Combo Frango      "R$ 99,90"        ← exato, SEM "A partir de" (§1 novo)
           Coxa              ausente · 0 ocorrências de "coxa" no HTML
card vazio de Coxa           nenhum
```

### Boundary 2 — os 3 SKUs de Coxa publicados **só no staging**

```
Cardápio   3 famílias de montador
           Costela  "A partir de R$ 84,90"
           Frango   "R$ 99,90"
           Coxa     "A partir de R$ 56,90"

Coxa 2 un   na vitrine (3 ocorrências)   → casa dos assados, R$ 13,90
Coxa 4 un   0 ocorrências à-la-carte
Coxa 6 un   0 ocorrências à-la-carte     ← publicar os SKUs NÃO os transformou em
                                            cards de assado: a prova central do §18

/encomenda/assados     2 un presente · 4 e 6 ausentes
/encomenda/combos      4 un e 6 un presentes · 2 un ausente
Home                   nenhuma Coxa
Hub                    4 portas (/emporio · /encomenda/assados · /encomenda/combos
                       · /encomenda/marmitas) — sem quinta porta
recheada               0
combos prontos de Coxa 0

payload do montador    comboCents 5690 · 6990 · 8490 · 11990 · 15990 · 9990
```

### §19 — o que ficou sem prova no artefato

A continuidade *entrada → total pagável* dentro do montador não pôde ser exercida contra o
artefato: sem os 5 acompanhamentos padrão, o combo não se forma no staging. Está provada no
domínio e no componente, com preços reais (ver §9b).

### §20 — impressão

```
print-01-comanda.test.ts   rota REAL comanda-encomenda, w=42 e w=32, banco de verdade
   COXA TRAD 2UN · COXA TRAD 4UN · COXA TRAD 6UN     presentes
   "Coxa e Sobrecoxa —"                               NUNCA vai ao papel
   quantidades 1x · 2x · 3x                           preservadas
   linhas que estouram a largura                      0
   letra dobrada em 32 colunas                        cada rótulo ≤ 16 caracteres
```

Gap honesto: os casos de Coxa rodam contra `comanda-encomenda`. A rota `comanda-texto`
aplica **a mesma** `rotuloDeComanda`, na mesma linha, e é coberta genericamente — mas não
tem caso de Coxa próprio. Não acrescentei um agora porque isso mudaria o SHA e exigiria
rebuild, e o GO autoriza **um** build.

---

## DELIVERY

```
prod baseline            = e0f111a · 67 migrations · restarts 0 · sem drift

functional SHA           = 3add1d7
diff                     = 34 arquivos · src/server 0 · prisma 0 · seed 0

entry price contract     = preço de entrada SEMPRE de comboCents, nunca do SKU de proteína
                           rótulo exato quando há um só comprável; "A partir de" quando há vários
Costela entry            = A partir de R$ 84,90
Frango entry             = R$ 99,90   (exato — mudou de comportamento neste RC)
Coxa entry               = A partir de R$ 56,90

opsext prior diagnosis   = FALSO (toggles; o arquivo já mocka sendText)
opsext actual root cause = fila global + janela take:limit  ·  fronteira de relógio Node × Postgres
opsext runtime diff      = NENHUM
sibling test debt        = inicialmente não bloqueante → REPRODUZIDA no §11 (2 de 4)
                           → promovida a bloqueador de RC → corrigida antes do artefato

frozen full suite        = 5 rodadas consecutivas · 636 ✔ cada

Coxa targeted            = ✔ (2 un à-la-carte · 4/6 só no montador · sem duplicata ·
                           sem recheada · sem combos prontos · PONTO/Home/Hub limpos)
unit                     = 376 ✔      components = 161 ✔
integration              = 636 ✔      security   = 189 ✔
tsc = 0 · lint = 0 · audit = 0 e 0 · expected failures = 0 · waiver = 0

migrations               = 67 · novas 0 · prisma/ diff VAZIO

Image ID                 = sha256:91bf4d19991aaa6298aa221c764788cf30d5aaadca2b37498650d55489867812
revision                 = 3add1d7
lock SHA                 = 38d121c79f5b…  IDÊNTICO ao de produção
tar SHA                  = 55a13c95886c08a28c3eea864601f6ae3c59e5d8e25e7733f55976fa071c9f84
tar bytes                = 426.336.256

artifact Boundary 1      = ✔
artifact Boundary 2      = ✔
artifact price UX        = ✔ nos cards · continuidade do pagável provada um nível abaixo
artifact print           = ✔ (comanda-encomenda, w42 e w32)

staging mismatch antes   = catálogo antigo, 33 produtos vs 239
production source        = leitura somente (SELECT), 12 linhas
staging rows aligned     = 7  (5 não existem lá sob os nomes de produção → STOP, não criei)
fields changed           = showInMenu + salePrice
staging restore          = exato · post-restore diff = 0

production Coxa after    = 2/4/6 showInMenu=false · 0 públicos
production mutations     = 0  (fingerprint ab817bc6c06da77fddd524b0f28c4a02 inalterado)

contamination            = limpo
EtherHiding              = 0 · FAXINEIRO ativo

rollback target          = e0f111a

RC verdict               = COMMERCE UX RC3-B = READY FOR PROD DEPLOY REVIEW
recommended next GO      = COMMERCE UX RC3-B · PROD DEPLOY (two-boundary:
                           Boundary 1 runtime com Coxa oculta; Boundary 2 publicação
                           explícita e auditável dos 3 SKUs)
```

---

## 12. Plano do deploy futuro (§24 — preparado, NÃO executado)

```
1  transferir o tar · sha256sum -c · docker load
2  gate de identidade (Image ID + revision + lock)
3  backup do docker-compose.yml
4  swap e0f111a → 3add1d7
5  Boundary 1 smoke: app Ready · migrations 0 pendentes · Costela/Frango normais ·
   Coxa 0 públicos · sem card vazio
6  Boundary 2: publicação EXPLÍCITA de Coxa 2/4/6 (showInMenu=true), etapa separada
   e auditável, com fingerprint antes/depois
7  Boundary 2 smoke: 3 famílias · 2 un à-la-carte · 4/6 só no montador
8  observação · canários naturais
```

**PARADO no ponto do GO.** Nada deployado. Coxa não publicada em produção.
