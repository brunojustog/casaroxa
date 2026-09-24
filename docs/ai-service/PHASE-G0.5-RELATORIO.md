# Phase G0.5 — roteamento determinístico + prova do kill switch

**Data:** 2026-09-24 · **Commit:** `542616b` · **Produção: 0 mutações, nenhum deploy, nenhum segredo provisionado.**

---

## Veredito

> ### **ROUTER READY · DEPLOY BLOCKED BY §22**
>
> Tudo o que o GO pediu para ser construído está construído e provado. O gate do §22 —
> flake de segurança sem causa identificada — **não fechou**, e ele manda mais que todas
> as outras métricas. Portanto: **NO-GO** para deploy.

---

## 1. O que existia antes, e por que isso era um problema adiado

Três entidades podiam falar com o cliente no WhatsApp:

```
humano (conversa assumida)  ·  atendente legado  ·  agente novo (inerte)
```

E não havia lugar nenhum onde se decidisse entre elas. O atendente tinha **três `if`
independentes** no meio de um serviço de 400 linhas; o agente novo teria os dele, em outro
arquivo. Enquanto o agente novo não tem caminho de import, isso não machuca — no dia do
wiring, vira **duas respostas para a mesma mensagem**, e nenhum teste pegaria.

O GO chamou isso de "a peça que falta para que um deploy inerte tenha significado". É
exatamente isso: sem roteador, deployar o agente desligado não prova nada sobre o dia em
que ele for ligado.

---

## 2. Entrega §24

```
PHASE G0.5 COMMIT            = 542616b

security flake root cause    = NÃO IDENTIFICADA
security flake closed?       = NÃO

router entrypoint            = attendant.service.handleIncomingWaMessage,
                               imediatamente após a gravação da mensagem
routing owners               = HUMAN | NEW_AGENT | LEGACY | NONE
precedence                   = HUMAN > NEW_AGENT > LEGACY > NONE

prod-equivalent behavior     = NEW_AGENT owner count = 0
legacy behavioral diff       = 0 em resposta · 1 divergência de RÓTULO (§4)

double-response test         = sim — 864 estados + fim-a-fim adversarial
adversarial both-eligible    = NEW_AGENT vence · geração do legado = 0

human takeover test          = sim (3 casos + janela medida)
activation watermark test    = sim (antes / exatamente na marca / depois)

settings read strategy       = leitura direta por decisão de posse, sem memo
cache present?               = NÃO (prova dinâmica + estática)
kill switch immediate?       = SIM — vale na mensagem seguinte
provider calls after OFF     = 0

OpenAI calls in phase        = 0
Anthropic calls in phase     = 0

F2 regressions               = verdes, intocadas (nem detector, nem prompt, nem tool)

global gates                 = tsc 0 · lint 0 · audit 0
                               unit 660/46 · components 195/20
                               security 384/36 · integration 676/75

production mutations         = 0

REAL INERT DEPLOY READY?     = tecnicamente sim, formalmente NÃO (§22)
recommendation               = NO-GO
```

---

## 3. Precedência — validada, não copiada do GO

O GO pediu explicitamente para **não** codificar a ordem só porque estava escrita lá. A
ordem foi conferida contra cada contrato existente:

| contrato | o que ele já determina | efeito na ordem |
|---|---|---|
| `WaConversation.handedOff` | atendente silencia quando true | HUMAN antes de tudo |
| `decidir` (`ai-rollout`) | fail-closed, OFF na dúvida | NEW_AGENT só com autorização dupla |
| marca de ativação (AI-SAFE-003) | avaliada antes de qualquer permissão | vale mesmo no modo mais aberto |
| allowlist nova | vazia = zero destinatários | não reintroduz o fail-open |
| `aiAttendantTestPhones` | vazia = **todos** (AI-SAFE-001) | preservado ao pé da letra |

Resultado: a ordem esperada pelo GO se confirmou. Uma coisa **não** se confirmou, e mudou o
desenho.

### SHADOW não toma posse — decisão fora do GO

`decidir` devolve, em SHADOW, `gerar: true, entregar: false`. Se SHADOW tomasse a posse da
conversa, **ligar o modo sombra calaria o atendente legado**: o modo feito para observar
sem risco viraria, sozinho, uma queda silenciosa do atendimento — e provavelmente só se
descobriria pelos clientes reclamando que ninguém responde.

Então `sombra` é ortogonal a `dono`: em SHADOW o agente novo gera para avaliação e a posse
da **entrega** continua com quem já entregava. O invariante "exatamente um entregador" fica
intacto e ligar SHADOW não muda uma linha do que o cliente recebe.

---

## 4. A única divergência do §8, declarada

```
antes:  handedOff=true + atendente desligado  →  action "stored_disabled"
agora:  handedOff=true + atendente desligado  →  action "handed_off_silent"
```

Causa: o atendente avaliava `handedOff` **depois** de `aiAttendantEnabled`; o roteador
avalia antes, porque o humano vence sempre. **A resposta é a mesma nos dois casos —
nenhuma.** A divergência é de rótulo de observação, e o rótulo novo descreve melhor o que
houve.

Fora isso, a equivalência é provada por varredura exaustiva: para os 864 estados com
rollout OFF, `dono === "LEGACY"` **se e somente se** o atendente responderia hoje —
incluindo o fail-open do AI-SAFE-001, que foi transcrito ao pé da letra.

### Sobre preservar um defeito de propósito

O gate legado tem duas falhas conhecidas: lista de teste vazia libera todo mundo, e a
comparação de telefone usa `endsWith` solto. **Nenhuma das duas foi corrigida aqui.**
Corrigir mudança de alcance de carona num roteador que deveria ser neutro é como um GO de
refatoração virar mudança de comportamento em produção sem ninguém decidir. O agente
**novo** não herda nada disso — ele passa por `decidir`, fail-closed por construção.

O ganho é que o defeito agora está **visível e testável num lugar só**, com um teste que
o afirma explicitamente, em vez de escondido no meio de um serviço.

---

## 5. Kill switch (§10/§11) — três provas, não uma

```
1. DINÂMICO   liga/desliga 5 vezes seguidas no MESMO processo
              → NEW_AGENT, NONE, NEW_AGENT, NONE, … sem nada grudar
              sem restart · sem redeploy · sem invalidação manual

2. CONTAGEM   20 mensagens com OFF          → 0 chamadas
              20 mensagens com ON           → 20 chamadas (não é vacuidade)
              desligar no MEIO do fluxo     → corta na hora, 10 e para

3. ESTÁTICO   nenhuma primitiva de cache no caminho de leitura
              nenhuma variável mutável de módulo
              Settings lido DENTRO da função
              rota do webhook = force-dynamic
```

A terceira prova existe porque as duas primeiras não pegariam um cache com TTL maior que a
duração do teste. Um teste dinâmico que roda em 300 ms não sabe a diferença entre "sem
cache" e "cache de 30 segundos".

**Estratégia de leitura:** `prisma.settings.findUnique` a cada decisão de posse. Sem
`unstable_cache`, sem `revalidate`, sem `$extends`, sem middleware, sem memo. Se um dia
alguém precisar cachear isso por carga, o kill switch passa a exigir um caminho próprio de
invalidação — e uma prova nova.

---

## 6. Resposta dupla é impossível (§15)

O teste adversarial é o que importa: rollout **e** legado elegíveis para o mesmo telefone,
ao mesmo tempo.

```
rollout:  TEST_ALLOWLIST + marca no passado + telefone na allowlist
legado:   habilitado + o MESMO telefone na lista de teste

resultado:  action = "new_agent_owner"
            geração do legado = 0   (medida em AiUsageLog + mensagens ASSISTANT)
```

Posse do agente novo significa **silêncio nomeado** enquanto ele não tiver caminho de
import — nunca cair no legado por omissão, que é precisamente como nasceria a resposta
dupla.

E a prova estrutural que sustenta isso: os três `if` antigos **saíram** do atendente, existe
**exatamente uma** chamada de decisão, ela acontece **antes** de qualquer geração, e a
**gravação da mensagem continua antes dela** — histórico e origem de anúncio não dependem
de haver dono.

---

## 7. Takeover humano (§16) — e a janela que não vou fingir que não existe

Três casos verdes: conversa normal → humano assume → próxima mensagem é HUMAN, com zero
geração; e nem `FOLLOWUP_AUTONOMY` reabre.

**A janela real:** `handedOff` é lido no instante da decisão. Se o humano assumir **depois**
da decisão e **antes** do envio, a resposta já autorizada sai mesmo assim. O roteador não
desfaz geração em curso.

Hoje isso não é risco exercido — o agente novo não envia nada. Quando enviar, a mitigação
honesta é reconferir `handedOff` imediatamente antes do envio. Não é atomicidade, e o
documento não vai chamar de atomicidade.

---

## 8. O flake (§1/§22) — o que foi feito e o que não foi

**Não fechou.** Contagem exata:

```
campanha anterior                  22 execuções   0 reproduções
esta fase (suíte completa)         10 execuções   1 falha — explicada (§abaixo)
                                   ──────────────
total                              32 execuções   0 reproduções do flake original
```

Condições variadas: catálogo cheio, catálogo vazio, Postgres recém-iniciado, estresse dos
testes de concorrência. Estabelecido: a suíte roda com `fileParallelism: false`, o que descarta
concorrência entre arquivos; 13 arquivos escrevem em `Product`, o que mantém contaminação
de fixture como hipótese viva mas não demonstrada.

O que mudou é que a próxima ocorrência **não escapa**: o relatório JSON é escrito no disco
a cada execução, com teste, asserção, arquivo e ordem. Flake que não se captura não se
investiga.

A mecânica foi validada por acidente, e de um jeito útil: durante esta fase a suíte ficou
vermelha uma vez de verdade — o teste que fixa o texto-fonte do gate legado, porque eu
tinha acabado de mover o gate para o roteador. O relatório apontou arquivo, suíte, teste e
asserção em segundos. Era exatamente o comportamento desejado do teste, e exatamente o
comportamento desejado da captura.

Mas capturar não é explicar. O §22 é categórico, e eu concordo com ele:

> `unexplained security failure = BLOCK DEPLOY`

---

## 9. Um achado lateral que vale registrar

`src/server/auth-helpers.ts` — e portanto **tudo** que o importa, incluindo o atendente
inteiro — era **impossível de importar em qualquer suíte de teste**. `next-auth` importa
`next/server` sem extensão; o bundler do Next resolve, o Node puro do vitest não.

Consequência: `handleIncomingWaMessage`, que é o ponto de entrada de toda mensagem de
cliente no WhatsApp, nunca tinha tido um único teste. Não por decisão — por impedimento
silencioso.

Resolvido com `server.deps.inline` para `next-auth` na configuração de segurança, apontando
para o mesmo arquivo que produção carrega. Nenhum teste foi enfraquecido e nenhum módulo
foi mockado: a alternativa seria mockar `auth-helpers`, e aí o teste deixaria de exercitar
o código real.

---

## 10. O que NÃO foi tocado

Conforme §17, §18, §19, §20 e §25:

```
mídia            classificação inalterada · sem transcrição, visão ou caption routing
catálogo         nada publicado, nada despublicado · Coxa segue como estava
F2               detector, prompt, tools e política de preço intocados
produção         imagem, Settings, segredo e rollout inalterados
F3               não iniciada
```

---

## 11. Recomendação

**NO-GO**, por um motivo só e declarado: o §22.

O release está tecnicamente pronto para ser o primeiro **deploy inerte com significado** —
roteador ligado, rollout OFF, agente novo inalcançável, legado idêntico, takeover
respeitado, kill switch medido, nenhum segredo OpenAI exigido. Se o flake fechar, o
candidato é este commit, sem mais nada a construir.

O que **não** dá para fazer é chamar de fechado um gate que continua aberto porque eu não
consegui reproduzir a falha. "Não reproduziu em 32 tentativas" é uma observação sobre as
minhas 32 tentativas, não sobre o sistema.
