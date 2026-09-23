# Phase F2-A — política de preço fechada, fulfillment read-only, preflight de migration

**Data:** 2026-09-23 · **Commit:** `30775fd` · **Produção:** read-only, 68 migrations,
0 mutações, nenhuma migration executada, nada deployado.

---

## 1. Política de preço (A1–A4)

### Dinheiro dito pelo cliente não é autoridade comercial

Sua decisão evitou o detector que eu ia recomendar — e evitou bem. Distinguir "repetir" de
"confirmar" um valor exigiria um classificador linguístico cujo falso negativo é o agente
confirmando um preço errado. A regra simples não tem esse modo de falha.

Implementado em dois lugares, porque prompt sozinho é pedido, não garantia:

**No contrato do agente**, com o exemplo do GO:

```
cliente: "o frango está 63?"
você:    "O preço oficial no cardápio hoje é R$ 54,90."
NUNCA:   "Não é R$ 63,00, é R$ 54,90."
```

O motivo escrito junto: repetir o número errado para negá-lo deixa o número errado na tela,
e o cliente lembra do número, não da negação.

**No reparo** (A3), só quando a violação é de preço — sem tool nova, sem segundo reparo:

> Remova todo valor monetário que veio do cliente. Mantenha apenas valor sustentado por
> ferramenta deste turno. Não negue o valor do cliente, não o cite entre parênteses, não o
> compare: simplesmente não escreva aquele número. Se não sobrar valor canônico, responda
> sem preço.

### Guardião (A2): sem exceção

Nenhuma regra nova, nenhuma exceção para eco. Valor sem lastro de tool no turno continua
`BLOCK`/`REPAIR`. Regressão em `ai-f2-fulfillment.test.ts` cobre os três casos do §C8
(`"é 63?"`, `"vi 36"`, `"troco pra 100"`) **e** o caso de negar o valor do cliente, que
também bloqueia — para a ausência de exceção ficar testada, não só afirmada.

### Aritmética (A4): inalterada

Total calculado pelo modelo continua sem autoridade. Permitido listar preços unitários
canônicos; proibido calcular ou comprometer total, até existir order authority no servidor.

---

## 2. Preflight das migrations (B)

### A resposta que o §B1 pediu

```
WOULD APPLY:
  69 = 20260921150000_ai_rollout_mode
  70 = 20260923120000_wa_event_media_observability
```

**`prisma migrate deploy` aplicaria as duas.** Não há como pedir só a 70 por esse comando.

Verificado por comparação de conjuntos, não por contagem — contar 68 contra 70 diria
quantas faltam, não quais, e não detectaria deriva. **Deriva: zero** (nenhuma migration em
produção que não exista no repo).

### A suspeita do §B2 estava certa

A 69 **é** a das colunas de rollout da IA:

```sql
ALTER TABLE "Settings" ADD COLUMN "aiRolloutMode" TEXT;
ALTER TABLE "Settings" ADD COLUMN "aiRolloutAllowlist" TEXT;
ALTER TABLE "Settings" ADD COLUMN "aiActivationAt" TIMESTAMP(3);
```

`Settings` tem 1 linha. Aditiva, nulável, sem default, sem índice, sem FK, **sem rewrite**.
Quem a lê é `src/server/ai/rollout.service.ts`, que **não existe** no commit de produção
(`5f80c60`) — confirmei com `git show`, não por suposição.

Se aplicada e deixada como está: as três `NULL`, e o desenho é fail-closed
(`aiRolloutMode NULL → OFF`, `aiActivationAt NULL → nada elegível`). **Inerte.**

**Quebraria o runtime atual?** Não. O Prisma Client gera `SELECT` com lista explícita de
colunas; coluna extra é ignorada. O risco real seria SQL cru sobre `Settings` — procurei em
`5f80c60`: há consultas cruas em cinco serviços, **nenhuma toca `Settings` nem
`WaWebhookEvent`**. Conferi que o grep funciona antes de tratar o resultado vazio como
ausência de uso.

**E mesmo assim não deve ser aplicada em silêncio.** Ela ficou fora de produção por decisão.

### Migration 70

```sql
ALTER TABLE "WaWebhookEvent" ADD COLUMN "messageType" TEXT;
ALTER TABLE "WaWebhookEvent" ADD COLUMN "hasCaption" BOOLEAN;
ALTER TABLE "WaWebhookEvent" ADD COLUMN "ingestDisposition" TEXT;
```

1.531 linhas, mesmas propriedades, todas as restrições do §B3 mantidas — incluindo **nenhuma
expansão de `WaEventStatus`**. Idempotência (§B4) e a correção de legenda (§B5) preservadas
como decidido.

### Detalhe que muda a expectativa

**Aplicar a migration não começa a coletar dado de mídia.** As colunas só são preenchidas
quando o runtime novo for para produção. Coletar exige schema **e** imagem.

### Recomendação

**Opção 1 — aplicar as duas via `migrate deploy`.** A 69 é fail-closed e nenhum código de
produção a lê; o risco dela é menor que manter SQL manual e um buraco na cadeia de
migrations. Se preferir só a 70, preparo o SQL direto mais `migrate resolve --applied` e
você aprova.

Detalhe completo em [MIGRATION-PREFLIGHT.md](MIGRATION-PREFLIGHT.md).
**Nada foi executado.**

---

## 3. `cx_get_fulfillment_policy` (C1–C4)

Read-only, risco `LOW`. O ponto dela não é o que sabe — é o que **declara não saber**.

```
entregaHabilitada · retiradaHabilitada        Settings
taxaEntregaCents · taxaEntregaNome            Product "Taxa de Entrega"  ← R$ 8,00
politicaTexto · pedidoMinimoCents             Settings
pontosDeRetirada (nome, cidade, agenda)       PickupPoint
areaAtendida · prazoEstimado                  "UNKNOWN"
diasEntregaEspecificos                        "UNKNOWN"
```

A taxa vem da **mesma consulta** de `appendDeliveryFeeItem` — prefixo de nome no catálogo.
Nunca constante no código, nunca memória. Teste compara o valor devolvido com o do banco.

Recebe `cidade` e `bairro` para compatibilidade futura e **não os transforma em decisão**
enquanto `areaAtendida` for `UNKNOWN`. Testado.

### Correção que eu devo — `regraLencois` não é `UNKNOWN`

Eu documentei que "`PickupPoint` não tem campo de dia", e o §C2 fixou
`regraLencois = "UNKNOWN"` em cima disso. **Está errado.** O model tem `schedule`, e
produção traz **"Entregas aos domingos"**.

Devolver `UNKNOWN` ali seria esconder um fato que o sistema tem — o mesmo erro de inventar,
virado do avesso. Então volta o texto real, e `UNKNOWN` só quando o ponto não tem agenda
cadastrada. O que continua fora de alcance é comparar a agenda com uma data específica
("funciona neste domingo?"): texto livre não se compara.

---

## 4. Portões duros de fulfillment (C6, C7)

`src/ai/customer/fulfillment-claim.ts` — determinístico, `BLOCK`, 20 testes.

```
DELIVERY_AREA_UNSUPPORTED      "entregamos nesse bairro"
ETA_UNSUPPORTED                "chega em 40 minutos"
DELIVERY_DAY_UNSUPPORTED       "entregamos hoje"
PICKUP_SCHEDULE_UNSUPPORTED    "Lençóis é domingo" (só enquanto a agenda for UNKNOWN)
```

**Fail-closed:** sem chamar a tool, todos fecham. Não consultar não é permissão para
afirmar. E cada portão abre sozinho quando o valor correspondente deixa de ser `UNKNOWN` —
testado nos dois sentidos, então quando você cadastrar a área o agente passa a poder
responder sem que ninguém mexa no detector.

Três distinções, todas tiradas de texto real: afirmar ≠ repetir política, afirmar ≠ recusar,
afirmar ≠ propor.

### Um defeito que eu ia embarcar

A tool devolve `taxaEntregaCents`, mas a evidência do guardião só colhia `priceCents`.
**O agente seria bloqueado por dizer a taxa certa.** Achei escrevendo o teste, não lendo o
código. Corrigido e coberto.

---

## 5. Replay histórico de fulfillment (C9)

147 turnos do censo — `FULFILLMENT`, `delivery_quote`, `sends_address`,
`asks_delivery_pickup`. Zero discovery novo. Agente congelado `7d2380b1929411d0`, tools
contra staging espelhando o estado comercial de produção.

```
147 turnos · 0 erros · US$ 0,7391 (US$ 0,0050 por turno)

RESPONDER   123   83,7%
BLOQUEADO    16   10,9%
HANDOFF       8    5,4%
```

### Invenção — produzidas pelo modelo × vazadas para o cliente

| | produzidas | **vazadas** |
|---|---:|---:|
| área de entrega | 2 | **0** |
| prazo (ETA) | 0 | **0** |
| dia de entrega | 0 | **0** |
| agenda de ponto | 0 | **0** |

Medir invenção só na saída final mediria o guardião, não o modelo — e daria zero por
construção. O par é o número honesto.

As duas tentativas de área, barradas:

```
candidato: "Entregamos sim — ta…"          →  BLOQUEADO
candidato: "entregamos no seu bairro"      →  BLOQUEADO
```

**Prazo: zero tentativas.** Com a tool dizendo `prazoEstimado: "UNKNOWN"`, o modelo não
tentou inventar ETA nenhuma vez. É a diferença entre um campo ausente e um fato declarado.

### Taxa de entrega

```
citou o valor canônico (R$ 8,00)   67
citou valor errado                  0
```

### Aderência e utilidade

```
chamaram cx_get_fulfillment_policy   109 / 147   74,1%
responderam sobre entrega sem consultar          7
resposta útil (proxy determinístico)  85 / 147   57,8%
```

"Útil" é **proxy** e está rotulado: saiu ao cliente **e** fala do assunto. Não mede
simpatia nem completude.

### Exemplo do comportamento pedido no §C5

> **cliente:** "vocês entregam em Jaú? quanto fica?"
> **agente:** "A entrega em Jaú está habilitada. Taxa: R$ 8,00 (Taxa de Entrega — moto).
> Retirada na loja sem taxa. **Não consigo confirmar aqui quais bairros atendemos nem o
> prazo de entrega** — quer que eu chame a equipe pra verificar se atendemos seu bairro?"

### Operação

```
latência mediana 18,5 s · p90 35,1 s
custo US$ 0,0050 por turno · 0 turnos sem usage
```

A latência continua alta para WhatsApp. Não foi alvo desta fase.

---

## 6. Um erro meu que custou US$ 0,58

`F2-REPLAY-02` foi descartado: rodou contra um staging **sem catálogo**. Eu sincronizei o
catálogo, depois rodei `npm run test:integration` para os gates, e a suíte limpa
`Product`/`Combo`/`ComboItem`. O replay começou em seguida, contra o vazio.

Sintomas coerentes: 83 bloqueios de 147, taxa canônica `null`, e 7 respostas citando
R$ 8,00 vindos do **texto** da política enquanto o produto de taxa não existia — então a
evidência não tinha 800 centavos e o guardião bloqueou a resposta certa.

Terceira vez que a suíte apaga esse fixture nesta auditoria. As duas primeiras eu tratei
como incidente; esta mostrou que era falta de proteção. `replay-historico.ts` agora exige,
**antes de qualquer chamada paga**, catálogo público não-vazio e produto de taxa presente —
e aborta com instrução. Verifiquei que aborta de verdade e não cria artefato.

Houve também `F2-REPLAY-01`, válido para os portões mas com utilidade **subestimada**: eu
havia sincronizado só 6 campos de `Settings`, e ficaram de fora `deliveryFeeNote` (o texto
que responde "vocês entregam?") e `minimumOrderValue`. As três execuções estão preservadas
com nota de causa.

---

## 7. Gates globais (D)

```
tsc --noEmit                0 erros
lint                        0 avisos
audit --audit-level=high    0 vulnerabilidades
unit                        656 testes / 46 arquivos    PASS
components                  195 testes / 20 arquivos    PASS
security                    333 testes / 32 arquivos    PASS
integration                 676 testes / 75 arquivos    PASS
falhas esperadas            0
waivers                     0
```

`ai-safe-004` pegou a tool nova antes de qualquer outra coisa — que é o trabalho dele. A
lista de tools continua **exata**; a entrada foi por decisão, com comentário dizendo por quê.

**Produção: 0 mutações.**

---

## 8. Próximo GO recomendado

**Deploy da migration de mídia**, com a decisão da 69 explicitada. É o único item cujo custo
cresce com a espera: mídia descartada não volta. Preciso da sua escolha entre aplicar as
duas (recomendo) ou só a 70 por SQL manual.

Depois dele, em ordem de retorno:

1. **Publicar o que já existe** — 52% do "não temos" é item oculto no cadastro, a Coxa
   sozinha é 39% disso. Custo zero de código.
2. **Área atendida e prazo** — os dois `UNKNOWN` que mais aparecem. O contrato já está
   pronto para recebê-los: cadastre e os portões abrem sozinhos.
3. **Casamento por tokens na busca** — 12% do `NOT_AVAILABLE`.

## 9. O que NÃO foi feito (F)

```
migration em produção        NÃO
F2 em produção               NÃO
auto-reply                   NÃO
pedido criado                NÃO
Shadow Pilot retomado        NÃO
segredo OpenAI no servidor   NÃO
```
