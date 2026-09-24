# Phase G0.7 — deploy inerte do roteador de posse em produção

**Data:** 2026-09-24 · **Swap:** 16:41:16Z · **Release:** `09b2d2e` sobre o baseline `2550f27`

---

## Veredito

> ### **INERT DEPLOY VALIDATED**
>
> O ponto de roteamento existe em produção e **não mudou uma linha do atendimento**.
> Nenhum segredo provisionado, nenhum rollout ativado, nenhuma migration, nenhum cliente
> respondido por IA nova.

---

## 1. Entrega §27

```
G0.7 RELEASE COMMIT            = 09b2d2e
source production baseline     = 2550f27

included changes               = ai-rollout · legacy-eligibility · inbound-owner
                                 rollout.service · inbound-router.service
                                 attendant.service (SÓ o wiring) · AttendantClient
excluded changes               = src/ai/customer/** · AI-SAFE-002 · app/assistente
                                 cozinha/ReceitaDaCozinhaForm · quantidade-cozinha
                                 actions/chat · canonical-url · public-merchandise
                                 package.json + package-lock.json

migrations before/after        = 70 / 70          pendentes: 0 / 0
schema drift                   = 0 (nenhuma migration nova; migration 69 já estava aplicada)

Settings before/after          = IDÊNTICOS
  aiAttendantEnabled           = true / true
  aiAttendantTestPhones        = 5514996632710 / 5514996632710
  aiRolloutMode                = NULL / NULL
  aiRolloutAllowlist           = NULL / NULL
  aiActivationAt               = NULL / NULL
legacy parsed allowlist        = ["5514996632710"] antes e depois (parser canônico)
OpenAI secret                  = AUSENTE / AUSENTE

image provenance               = commit=09b2d2e
                                 lock_sha256=38d121c79f5b… (IDÊNTICO ao de produção)
                                 build_date=2026-09-24T16:22:19Z
                                 ImageID sha256:6abf9391328b…
                                 tar sha256:7d939ebff189… verificado no destino

staging rehearsal              = VERDE (3 fixtures, 0 falhas)

health before                  = 200 / 200 / 308 · restarts 0 · Up 20h
health after                   = 200 / 200 / 308 · restarts 0 · /atendente 307
catalog fingerprint before/after = c93889b3b06c731e6c3ac7875e881067 / IDÊNTICO (85 visíveis)

natural inbound canary         = 13 eventos pós-swap, tráfego real
ownership observed             = NONE em 13/13 (telefone fora da lista do legado)
legacy responses               = 0
new-agent provider calls       = 0 (estrutural: o módulo não existe no runtime)
new-agent delivered responses  = 0
double replies                 = 0

stale-client errors            = 0   (eram 6 antes do swap)
webhook/AI runtime errors      = 0

security historical flake      = UNREPRODUCED / ROOT CAUSE UNKNOWN
phone-matching residual risk   = PHONE-ELIGIBILITY-HARDENING (dívida bloqueante p/ G1)

rollback ready                 = SIM — imagem 2550f27 carregada + compose
                                 docker-compose.yml.bak-2550f27-20260924-164115Z

production mutations           = 0 (Settings, segredos, catálogo e rollout intocados)

INERT DEPLOY VERDICT           = VALIDATED
```

---

## 2. A release deliberada (§2) — e as duas exclusões que importam

O diff entre a branch de trabalho e produção tinha 36 arquivos. Subir a branch inteira
teria arrastado coisas que **ninguém autorizou nesta fase**. Duas merecem nome:

### `src/ai/customer/**` — fora

Incluir o agente novo exigiria a dependência `openai` e um `package-lock.json` com **~9.889
linhas diferentes**. Num deploy cuja premissa é ser inerte, trocar a árvore de dependências
inteira é o oposto do que se está tentando provar.

Fora dele, `new-agent provider calls = 0` deixa de ser configuração e vira **estrutura**: o
módulo não existe neste runtime. O lock ficou **byte a byte igual** ao de produção
(`38d121c79f5b…`), que é a forma mais curta de dizer "zero mudança de dependência".

### AI-SAFE-002 — fora

`attendant.service.ts` diferia de produção por **duas** coisas, não uma: o wiring do
roteador e a correção AI-SAFE-002 (`where: PUBLICAMENTE_A_VENDA`, que tira 148 produtos
ocultos do prompt do atendente). A segunda é mudança de comportamento da F1, com GO
próprio, e **não está na lista do §1**.

O arquivo foi montado cirurgicamente: versão de produção + wiring, nada mais. Conferido
depois de montar — `PUBLICAMENTE_A_VENDA: 0 ocorrências`, `testPhones: 0`,
`decidirDonoDaResposta: presente`, filtro do prompt intacto.

É o tipo de coisa que passa despercebida quando se faz `git checkout branch -- arquivo`.

---

## 3. F2 (§3)

```
diff src/ai/customer/ entre b50cb24 e a branch de trabalho = 0
F2 na release = ausente
```

Byte-stable no sentido mais forte disponível: não foi alterada, e não está no runtime.

---

## 4. Ensaio (§12) — e a armadilha que ele pegou em si mesmo

Três fixtures pelo caminho real de entrada, com o estado exato da produção:

```
cliente comum (fora da lista)  → NONE   · action stored_not_in_test · 0 respostas
telefone de teste do Bruno     → LEGACY · action no_api_key         · 0 respostas
conversa assumida por humano   → HUMAN  · action handed_off_silent  · 0 respostas

NEW_AGENT owner count = 0 · sombra = false · respostas entregues = 0
nenhuma mensagem com dois caminhos de entrega
```

**A primeira execução do ensaio falhou, e por um motivo que vale registrar.** Eu removia
`OPENAI_API_KEY` e `ANTHROPIC_API_KEY` do ambiente *antes* dos imports. Só que
`@prisma/client`, ao ser importado, **carrega o `.env` do projeto e repovoa
`process.env`** — devolvendo a chave real da Anthropic. O atendente chegou a **abrir uma
chamada de verdade**, recusada por saldo insuficiente (sem custo, sem tokens, sem mensagem
enviada), mas aberta.

Rede de segurança que roda antes de quem a desfaz não é rede de segurança. Corrigido: a
remoção vem depois dos imports, e o ensaio compara apenas **presença** do segredo.

**Consequência a tratar fora deste GO:** nessa primeira execução o valor da chave foi
impresso na saída. Recomendo **rotacionar `ANTHROPIC_API_KEY`**. Não rotacionei — mudar
credencial de produção não é minha decisão.

---

## 5. Canário natural (§19/§20)

Tráfego real chegou **24 segundos depois** do container subir. Nenhum cliente foi provocado.

```
16:41:16Z   container sobe (release 09b2d2e)
16:41:40Z   TEXT      PROCESSED        ...5453   fora da lista → NONE
16:41:50Z   REACTION  IGNORED_NO_TEXT  ...5453   fora da lista → NONE
16:42:11Z   TEXT      PROCESSED        ...5453   fora da lista → NONE
…
16:51:43Z   REACTION  IGNORED_NO_TEXT  ...5453   fora da lista → NONE

13 eventos · 9 mensagens gravadas · 0 respostas de IA · 0 uso de modelo
```

**O que este canário prova e o que não prova.** Ele prova que o runtime novo processa
entrada real sem erro, sem reiniciar, gravando histórico e **sem entregar resposta de IA
nenhuma**. Ele **não** distingue, pelo comportamento observável, o runtime novo do antigo —
para um telefone fora da lista, os dois ficam calados. E isso é exatamente o que "inerte"
significa: se o cliente percebesse a diferença, o deploy teria falhado no objetivo.

Que o roteador está vivo é provado pela proveniência (`commit=09b2d2e` dentro do container)
e pelo fato de ele ser o único caminho de decisão nessa imagem.

**Ainda não observado:** o caso `telefone de teste do Bruno → LEGACY` não ocorreu
naturalmente. O §19 proíbe provocar, então fica pendente de tráfego.

---

## 6. Dívida criada (§14)

```
PHONE-ELIGIBILITY-HARDENING — BLOQUEANTE PARA G1
```

A elegibilidade do legado ainda compara telefone por `endsWith` nos dois sentidos. Um
número curto na lista casaria com qualquer telefone terminado nele. **Não foi corrigido de
carona** — trocá-lo agora arriscaria o único caso que precisa continuar funcionando. Deve
ser fechado antes de qualquer rollout ativo do agente novo.

---

## 7. Rollback (§23)

```
imagem 2550f27 = carregada no servidor
compose        = docker-compose.yml.bak-2550f27-20260924-164115Z
schema         = sem rollback (nenhuma migration nova)
```

Rollback é só trocar a imagem no compose e `up -d app`. **Não há boundary**: nada foi
escrito que o runtime antigo não entenda.

Gatilhos: degradação de saúde · falha de processamento de entrada · regressão do legado ·
qualquer caminho NEW_AGENT · erro por segredo ausente · resposta dupla · falha inexplicada.

---

## 8. O que NÃO foi feito (§25 / §28)

```
segredo OpenAI provisionado     NÃO
TEST_ALLOWLIST ligada           NÃO
NEW_AGENT ativado               NÃO
kill switch exercitado em prod  NÃO  (pertence à G1 controlada)
F3 / criação de pedido          NÃO
catálogo alterado               NÃO
IA de mídia                     NÃO
G1 iniciada                     NÃO
```
