# Phase G0.6 — fechamento do AI-SAFE-001 + encerramento probatório do flake

**Data:** 2026-09-24 · **Commits:** `af33bf4` · `6a40640` · `49d7f26` · `5a9c81b` (+ este doc)
**Produção: 0 mutações, nenhum deploy, nenhum segredo provisionado, 0 chamadas pagas.**

---

## Veredito

> ### **GO — DEPLOY INERTE**
>
> Não porque a causa do flake foi encontrada. Ela **não** foi. É o §10 sendo aplicado:
> uma decisão explícita de risco residual, com a campanha limpa, a captura ativa, os
> portões verdes e o AI-SAFE-001 fechado.

---

## 1. Entrega §16

```
G0.6 COMMIT                    = 5a9c81b (cadeia: af33bf4 → 6a40640 → 49d7f26 → 5a9c81b)

AI-SAFE-001 before             = habilitado + lista vazia → TODOS os clientes
AI-SAFE-001 after              = habilitado + lista vazia → NINGUÉM (fail-closed)
prod-equivalent behavioral diff= 0   (verificado por leitura read-only da produção)

security campaign matrix       = A serial · B paralelo (diagnóstico) · C embaralhado · D isolado
executions                     = 48 execuções capturadas (5 + 3 + 3 + 37)
failures                       = 0 em A, C e D · 8–9 por execução em B (explicadas, §5)
historical flake reproduced?   = NÃO
historical flake root cause    = DESCONHECIDA
capture instrumentation        = ATIVA (relatório JSON por execução, provado em 3 falhas reais)

routing regressions            = 864 estados · adversarial · takeover · watermark · kill switch
kill switch                    = imediato, sem cache (revalidado)
watermark                      = verde, agora sem depender de ordem
double reply                   = impossível (legado + novo ≤ 1)

global gates                   = tsc 0 · lint 0 · audit 0
                                 unit 660/46 · components 201/21
                                 security 409/37 · integration 676/75

production mutations           = 0   (imagem 2550f27, Up 20h, Settings idênticos)

REAL INERT DEPLOY READY?       = SIM
residual risks                 = §8 abaixo
recommendation                 = GO (deploy inerte apenas)
```

---

## 2. AI-SAFE-001 — o que era, e onde foi fechado

```
if (testPhones.length > 0 && !testPhones.some(...)) return;
```

Lista vazia fazia a condição inteira virar falsa: não havia `return`, e a IA respondia
**todo mundo**. O sinal estava invertido — o gesto natural de "desligar o modo teste"
(apagar os números) era exatamente o gesto que liberava a base inteira.

Fechado em **`src/domain/legacy-eligibility.ts`**, a autoridade canônica, e **não** dentro
do roteador. A diferença não é estética: fechar no roteador funcionaria hoje, porque hoje
ele é o único caller — mas "é o único caller" é um fato sobre o presente. O §3 pede
exatamente isso, e está certo em pedir.

### O que NÃO mudou, de propósito

O casamento de telefone continua por `endsWith` nos dois sentidos. É frouxo: um número
curto na lista casaria com qualquer telefone terminado nele. Trocá-lo de carona nesta
correção arriscaria o único caso que precisa continuar funcionando — o telefone do Bruno,
em produção, agora. O teste **afirma a fraqueza** em vez de escondê-la; endurecer é outro GO.

### Diff 0 contra produção, verificado antes de afirmar

```
enabled = true
testPhones = 5514996632710     (13 chars, dígitos puros → 1 número válido)
rolloutMode / allowlist / activationAt = NULL
```

Com essa configuração, a regra nova e a antiga dão o mesmo resultado. Em 864 estados
varridos, a **única** divergência é a lista vazia — que é a correção.

---

## 3. A armadilha que apareceu escrevendo o teste

O parser quebra o campo em `[,;\s]+`. Um telefone digitado **com espaço** —
`(14) 99663-2710` — vira dois pedaços curtos, os dois são descartados, e a lista efetiva
fica vazia. O campo parece preenchido.

```
antes da G0.6:  lista vazia → responde a TODOS      (catástrofe silenciosa)
depois:         lista vazia → responde a NINGUÉM    (atendente mudo, silencioso igual)
```

Os dois são ruins, e nos dois casos **o painel não avisava**. Por isso a correção veio
acompanhada da tela: `/atendente` agora deriva o estado do **mesmo parser** que decide de
verdade, mostra os números válidos, avisa em vermelho quando o campo tem texto que não
vira telefone, e perdeu a instrução "deixe vazio pra responder a todos" — agora falsa e
perigosa.

Seis testes de componente fixam as três leituras. Foi a verificação escolhida em vez de
uma captura de tela: permanente, e sem precisar autenticar.

---

## 4. A campanha (§7) — e as três paradas do §8

A regra "pare na primeira falha" funcionou, e o que ela encontrou vale mais que o
resultado limpo do fim.

### Parada 1 — `ai-03-webhook-replay`, 4 falhas

A fixture usava `aiAttendantTestPhones: ""` e **dependia do fail-open** para chegar na
Anthropic. Fechada a falha, o caminho feliz do teste deixou de existir.

> Uma suíte de **segurança** tinha, numa fixture, dependência da própria vulnerabilidade
> para exercitar o caminho feliz.

Corrigido autorizando explicitamente os telefones que o teste usa — o que o fortalece.

### Parada 2 — `ai-safe-003`, 1 falha

O caso chamado *"o mesmo estado no campo LEGADO liberaria todos — é o defeito que ficou
para trás"* afirmava a **existência** da vulnerabilidade. Duas coisas erradas: o defeito
não ficou para trás (foi fechado), e — mais grave — ele **lia o Settings ambiente** e
tratava isso como fixture. Passava porque outro arquivo por acaso deixava a lista vazia.

### Parada 3 — `ai-safe-003`, 5 falhas na célula embaralhada

O arquivo era uma **narrativa**: o teste 2 ativava o modo e os testes 3, 4 e 5 contavam com
isso. Funciona porque o vitest roda em ordem de declaração — até alguém embaralhar.

> Teste que depende do teste anterior não está medindo o sistema. Está medindo a ordem.

Agora cada caso monta o próprio estado. Verde em série e nas sementes 11, 22 e 33.

**Nenhuma das três era o flake histórico.** Duas nasceram da minha mudança de hoje; a
terceira só aparece sob embaralhamento, que o projeto não usa. Mas as três eram estado
compartilhado — que é a hipótese que eu vinha carregando sem evidência. A superfície onde o
flake poderia morar ficou menor, e isso é um ganho real mesmo sem causa identificada.

---

## 5. Célula B (paralelo) — diagnóstico, não reprodução

```
B-paralelo-1   8 falhas   150 pares de arquivos sobrepostos
B-paralelo-2   9 falhas   150
B-paralelo-3   8 falhas   139
```

Seis arquivos distintos falham, sempre por contagem ou estado global. A suíte inteira
compartilha **um** banco e a linha `Settings id=1`; em paralelo, um arquivo mede o trabalho
do outro.

Isto não é tentativa de reprodução — é a medição de **por que `fileParallelism: false`
existe**. Ele está no projeto desde `ce896f6`, muito antes do flake, então "era
paralelismo" nunca foi hipótese viável. A célula fica registrada com nome e asserção, e
**não** foi removida para a campanha ficar bonita.

Uma das falhas de B era minha: `ai-g05-webhook-routing` contava linhas globais. Passava em
série e media ruído em paralelo. Agora conta por conversa — que é o que a asserção sempre
quis dizer.

---

## 6. Encerramento probatório (§9)

```
HISTORICAL SECURITY FLAKE
status                  = UNREPRODUCED
root cause              = UNKNOWN
capture instrumentation = ACTIVE
```

Sem "causa encontrada". Foram **48 execuções capturadas** nesta campanha, somadas às 32 da
G0.5 — e nenhuma reproduziu a falha histórica.

A instrumentação, essa sim, está provada: as três paradas foram capturadas com arquivo,
suíte, teste e asserção, em segundos. Não é hipótese sobre o futuro — é o que aconteceu
hoje, três vezes.

---

## 7. O padrão de deploy (§10) aplicado

| exigência | estado |
|---|---|
| campaign = clean | sim (A, C, D) |
| permanent failure capture = working | sim, provado em 3 falhas reais |
| all deterministic security gates = green | sim, 409/37 |
| AI-SAFE-001 = CLOSED | sim |
| new rollout = OFF | sim (`NULL/NULL/NULL` em produção) |
| OpenAI secret = ABSENT | sim |

Por isso **GO** — e o §10 é explícito sobre o que esse GO é: *"uma decisão explícita de
risco residual, não uma alegação de que a causa foi encontrada."* Repito aqui para que
ninguém leia este documento daqui a três meses e conclua que o flake foi resolvido.

---

## 8. Riscos residuais

1. **Flake histórico sem causa.** Pode voltar. Se voltar, o relatório JSON diz qual teste
   foi. Enquanto não voltar, não há o que investigar.
2. **A suíte não sobrevive a `fileParallelism: true`.** Não é regressão nova, é a
   arquitetura: um banco compartilhado. Ninguém deve ligar isso sem isolar o banco por
   arquivo.
3. **Casamento de telefone frouxo** no gate legado, preservado de propósito. Um número
   curto na lista casaria demais.
4. **A janela entre decisão e envio** continua existindo no takeover humano (G0.5 §7).
   Ainda não é risco exercido — o agente novo não envia nada.
5. **`aiAttendantTestPhones` é agora um gatilho de silêncio.** Apagar o campo cala a IA.
   O painel avisa, mas é comportamento novo e vale o Bruno saber antes de mexer.

O §11 continua valendo: nada disto transfere para o rollout ativo. Antes da G1, reavaliar.

---

## 9. O que NÃO foi tocado

```
F2            congelada — diff ZERO em src/ai/customer/ desde b50cb24
catálogo      nada publicado, nada despublicado
mídia         sem transcrição, visão ou caption routing
produção      imagem 2550f27, Up 20h, Settings idênticos antes e depois
G1            não iniciada
```
