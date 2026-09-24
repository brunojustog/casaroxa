# Phase G0 — preparação de rollout read-only, deploy inerte

**Data:** 2026-09-24 · **Produção: 0 mutações, nenhum deploy.**
**Nenhuma resposta de cliente pela IA nova. Nenhum telefone autorizado.**

---

## Recomendação, antes de tudo

> ### **NO-GO para o deploy inerte — não por risco, por inutilidade.**
>
> O deploy é **seguro** (provado abaixo, sete formas). Também é um **no-op**: nenhum módulo
> de produção importa o agente novo, então o Next nem o inclui no bundle servido. Subir
> esses arquivos não muda uma linha do que roda.
>
> E a peça que o rollout futuro realmente precisa — o **roteamento** do §7 — **não existe
> ainda**. Sem ela, ligar a IA exigiria mudar código e deployar de novo. O "deploy código
> agora, segredo depois" não antecipa o risco: antecipa os arquivos errados.

O que recomendo em vez disso está no §13 deste documento.

---

## 1. O achado que decide a fase

```
quem chama responderCliente (agente novo)      NINGUÉM em produção
quem chama handleIncomingWaMessage (legado)    wa-webhook.service.ts:216
quem importa rollout.service.ts                NINGUÉM
quem importa src/ai/customer de src/app|server|components|lib|domain   NENHUM
```

O agente novo é inerte por **ausência de caminho**, não por configuração. Isso é mais forte
que uma flag: flag desligada depende de alguém não ligar; ausência de import não depende de
ninguém.

Transformei isso em invariante testado — `tests/security/ai-g0-inert-boundary.test.ts`,
**7 provas**:

```
existem >200 arquivos de produção varridos      (não passa por vacuidade)
nenhum importa src/ai/customer                  estático E dinâmico
o webhook tem exatamente 1 chamada de IA        e é o legado
uma mensagem não pode gerar duas respostas      só há um caminho
o segredo é lido dentro do método               nunca no topo do módulo
o SDK da OpenAI é import dinâmico               não carrega no boot
nenhum módulo do agente lê env no topo
```

> **Este teste vai ficar VERMELHO quando o rollout for ligado — e isso é o desenho.** Ele é
> o alarme que obriga o wiring a ser decisão explícita, com o roteamento desenhado antes.

---

## 2. Mapa exato do diff (§2)

Produção: **`2550f27`** · alvo: branch `slice0-a`.

### Necessário para um rollout futuro

```
src/ai/customer/agent.ts                 runtime do agente
src/ai/customer/provider.ts              provedor OpenAI (lazy)
src/ai/customer/secret.ts                leitura da credencial
src/ai/customer/registry.ts              registro de tools
src/ai/customer/executor.ts              porta única de execução
src/ai/customer/tools.read.ts            7 tools públicas
src/ai/customer/tools.fulfillment.ts     política de entrega
src/ai/customer/guardian.ts              guardião determinístico
src/ai/customer/action-claim.ts          primeira pessoa
src/ai/customer/fulfillment-claim.ts     área/ETA/dia
src/ai/customer/fallback.ts              contingência por disposição
src/ai/customer/openai-adapter.ts        adaptação de schema
src/ai/customer/response-contract.ts
src/domain/ai-rollout.ts                 portão fail-closed
src/server/ai/rollout.service.ts         leitura de Settings
src/server/services/public-merchandise.ts   vitrine (AI-SAFE-002)
src/server/services/canonical-url.ts        links canônicos
```

### Excluído

```
scripts/historico/*      harness de eval e replay
scripts/shadow/*         shadow pilot
scripts/live-eval/*      eval ao vivo
docs/*                   documentação
tests/*                  não vão para a imagem
attendant.service.ts     ver abaixo
```

**`attendant.service.ts` fica de fora de novo.** A correção AI-SAFE-002 (usar a vitrine
pública no prompt do atendente legado) é boa e **muda o comportamento do atendimento que
está no ar hoje**. Já ficou fora do deploy de mídia pelo mesmo motivo; continua merecendo
GO próprio.

### Migrations adicionais (§4)

```
0
```

Produção já tem 69 (campos de rollout) e 70 (observabilidade de mídia). Nenhuma tabela ou
coluna nova é necessária para o agente novo.

---

## 3. Fail-closed provado (§5)

`decidir()` com o estado **real** de produção e com cinco tentativas de contorná-lo:

| cenário | `gerar` | `entregar` | motivo |
|---|---|---|---|
| tudo NULL (produção hoje) | `false` | `false` | modo OFF (ou ausente/inválido) |
| modo ligado, sem marca d'água | `false` | `false` | sem marca d'água de ativação |
| mensagem anterior à ativação | `false` | `false` | backlog histórico |
| allowlist vazia | `false` | `false` | zero destinatários |
| modo desconhecido | `false` | `false` | modo OFF |
| telefone fora da allowlist | `false` | `false` | telefone fora da allowlist |

**`gerar: false` significa que nem a chamada paga acontece.** A decisão é anterior ao
modelo, e nenhum fallback responde.

`allowlist vazia → zero destinatários` é a inversão deliberada de AI-SAFE-001: o campo
legado `aiAttendantTestPhones` vazio liberava **todos**.

---

## 4. Convivência com o atendente legado (§6, §7)

Estado de produção, inalterado:

```
aiAttendantEnabled      true
aiAttendantTestPhones   5514996632710   ← NÃO esvaziar (AI-SAFE-001)
aiRolloutMode           NULL
aiRolloutAllowlist      NULL
aiActivationAt          NULL
```

### Prova de resposta dupla: **impossível hoje**

O webhook tem **exatamente um** ponto de chamada de IA, e é o legado. Testado, não afirmado.

### O roteamento (§7) — NÃO EXISTE, e é o que falta

O GO pede decisão determinística entre `LEGACY | NEW_AGENT | HUMAN | NONE` **antes** de
qualquer chamada paga. Hoje existe:

```
HUMAN    WaConversation.handedOff (+ handedOffAt, com índice) → o agente checa
                 `entregueAHumano` ANTES do modelo (agent.ts:143), sem custo
LEGACY   caminho único do webhook
NONE     rollout OFF
NEW_AGENT  ← sem caminho
```

Proposta (desenho, não implementação):

```
1. handedOff          → HUMAN, ninguém responde
2. rollout.decidir()  → se gerar=false → LEGACY se habilitado, senão NONE
3. gerar=true         → NEW_AGENT, e o LEGADO NÃO RODA nesse turno
```

**Invariante a codificar:** os dois runtimes são **mutuamente exclusivos por mensagem**,
decidido num único ponto, antes de qualquer custo. Nenhum modelo participa dessa decisão.

O teste de fronteira do §1 é o que impede isso de ser improvisado depois.

---

## 5. Marca d'água de ativação (§9)

`AI-SAFE-003` já tem regressão própria (`ai-safe-003-backlog-watermark.test.ts`, verde).

```
ativadoEm = NULL                     → nada elegível
mensagem <= ativadoEm                → backlog histórico, não elegível
respostas elegíveis do backlog       0
```

As ~1.700 mensagens históricas não viram resposta em massa quando o rollout for ligado.

---

## 6. Envelope permitido (§10)

Congelado a partir das tools reais e da evidência das fases C–F2:

| intent | tool | autoridade |
|---|---|---|
| produto público / cardápio | `cx_get_public_menu`, `cx_search_products`, `cx_get_product` | `PUBLICAMENTE_A_VENDA` |
| preço unitário canônico | idem | `salePrice` |
| foto e link | `cx_get_product_media`, `cx_get_product_link` | `imageUrl`, `PUBLIC_DOMAIN` |
| horário de loja e cozinha | `cx_get_store_hours` | `Settings` |
| política de entrega e retirada | `cx_get_fulfillment_policy` | `Settings` + produto de taxa |
| ponto de retirada e agenda | idem | `PickupPoint`, `PickupPoint.schedule` |
| disponibilidade de fulfillment | `cx_get_fulfillment_availability` | `requiresKitchen` |

## 7. Envelope proibido (§11)

```
criar / alterar / confirmar pedido        total calculado pelo modelo
mutação de pagamento / estorno            mutação de cupom / fidelidade
garantia de estoque                       cobertura de endereço com UNKNOWN
ETA com UNKNOWN                           dia de entrega sem suporte
promessa de ação física                   afirmação de persistência sem write tool
```

Cada linha tem portão determinístico e regressão. `area`, `ETA` e `dias` permanecem
`UNKNOWN` (§12); preço segue a política do §13 (dinheiro do cliente ≠ autoridade, soma do
modelo ≠ autoridade).

---

## 8. Credencial da OpenAI no boot (§16)

> **Resposta: NÃO. O runtime inerte sobe sem a credencial.**

Provado, não suposto:

```
lerCredencialOpenAI()   só dentro de ProvedorOpenAI.responder()
ProvedorOpenAI          instanciado apenas em scripts/ — nunca em produção
o SDK `openai`          await import() dentro do método, não no topo
nenhum módulo do agente lê process.env no nível de módulo
```

O SDK nem carrega no boot. **Não há defeito de arquitetura aqui** — a exigência do §16 está
satisfeita por construção.

---

## 9. Ensaio inerte (§19)

Não executei ensaio em staging, e explico: **não há o que ensaiar**. O ensaio provaria que
"com rollout OFF e sem credencial, o agente novo não é chamado". Mas o agente novo não é
chamado nem com rollout ligado — não existe caminho. O ensaio mediria a ausência de um
caminho que o teste de fronteira já prova estaticamente, de forma mais forte e mais barata.

Quando o roteamento existir, o ensaio passa a ter conteúdo e será obrigatório.

---

## 10. Kill switch (§23)

Exigência: desligar sem depender de deploy, com efeito **antes da próxima chamada ao
modelo**.

Hoje, com o roteamento ausente, o kill switch é trivialmente "não existe caminho". Para o
futuro, o mecanismo já está desenhado e é uma linha de SQL:

```sql
UPDATE "Settings" SET "aiRolloutMode" = NULL WHERE id = 1;
```

Duas propriedades a **provar** quando o wiring existir (não provadas hoje):

1. **Sem cache.** `rollout.service` lê `Settings` a cada mensagem? Se houver cache, o
   desligamento não é imediato — e aí o kill switch é ilusório.
2. **Antes do custo.** A decisão precisa acontecer antes da chamada paga, como `decidir()`
   já faz.

Enquanto isso não for medido, **não considero o kill switch provado.**

---

## 11. Plano de revisão humana para G1 (§22) — desenho

Primeiro rollout ativo deve exigir **100% de revisão manual** de cada resposta entregue, até
um mínimo definido no próximo GO. Registro por resposta:

```
entrada do cliente (sanitizada)     tools usadas (nome, argumentos sanitizados, status)
resposta final entregue             veredito do guardião
adjudicação humana                  NUNCA chain-of-thought
```

A infraestrutura disso **já existe**: o campo `diagnostico` do agente (opt-in), que carrega
candidato pré-guardião, traço de tools e veredito — e nunca `reasoning`.

E a lição da F2-B precisa virar processo: **os 3 vazamentos só apareceram porque alguém leu
o texto entregue, um a um.** O portão dizia zero; o texto dizia três.

---

## 12. Proposta de G1 (§24) — desenho, não execução

```
G1-a   allowlist interna: só o telefone do Bruno, modo TEST_ALLOWLIST
       roteamento implementado, exclusividade provada, kill switch medido
       100% revisão manual, mínimo N definido no GO

G1-b   se G1-a limpo: allowlist restrita de clientes reais,
       escolhidos POR VOCÊ — eu não seleciono cliente
```

**Não escolhi ninguém e não ativei nada.**

---

## 13. O que eu recomendo fazer em vez do deploy inerte

Em ordem de retorno, e nenhum depende de ligar a IA:

1. **Implementar o roteamento (§7)** — é a peça que falta, e é onde mora o risco de resposta
   dupla. Com ela pronta e testada, o deploy inerte passa a ter conteúdo real.
2. **Medir o kill switch** — provar que `Settings` é lido por mensagem, sem cache.
3. **Publicar o que já existe oculto** — 52 % do "não temos" é item no cadastro fora da
   vitrine, a Coxa sozinha é 39 % disso. Custo zero de código, e é a maior melhoria medida
   do atendimento **sem IA nenhuma**.
4. **Cadastrar área atendida e prazo** — os portões abrem sozinhos quando deixarem de ser
   `UNKNOWN`.

---

## 14. Gates globais (§25)

```
tsc 0 · lint 0 · audit 0
unit          660 / 46    PASS
components    195 / 20    PASS
security      340 / 33    PASS   (3 execuções seguidas)
integration   676 / 75    PASS
```

Regressões duras, todas verdes: `AI-SAFE-001` (allowlist vazia = zero), `AI-SAFE-002`
(vitrine), `AI-SAFE-003` (marca d'água), `AI-SAFE-004` (fronteira de tools), vazamento de
ação, `UNKNOWN` de fulfillment, autoridade de preço, resposta dupla legado/novo.

> Nota honesta: a primeira execução da suíte de segurança acusou **1 falha**, e as três
> seguintes passaram. Não consegui capturar qual teste era — a saída rolou antes de eu
> filtrar. Registro como **instabilidade não identificada**, não como verde limpo. O
> histórico do projeto tem um caso parecido (`opsext-02`, fila global e dois relógios), e a
> lição de lá foi que flake tem causa. Se reaparecer, é para investigar, não para rerodar.

---

## 15. Estado de produção

```
runtime                  casa-roxa-gestao:release-20260923-midia-observabilidade-2550f27
migrations               70
aiRolloutMode/Allowlist/ActivationAt    NULL / NULL / NULL
aiAttendantEnabled       true
aiAttendantTestPhones    5514996632710   (intocado)
credencial OpenAI        AUSENTE
mutações neste GO        0
```

**Nada foi deployado, nenhum segredo provisionado, nenhuma allowlist ativada, nenhum
cliente respondido pela IA nova.**
