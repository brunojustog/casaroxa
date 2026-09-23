# Observabilidade de mídia — plano mínimo

**Estado:** desenhado e parcialmente implementado. **Nada deployado.** A parte que exige
migration está especificada e parada aguardando decisão do Bruno.

**Objetivo:** NÃO é guardar mídia. É parar de perder a informação de que ela existiu.

---

## O problema, com a linha exata

`src/server/ai/wa-webhook.service.ts:129`

```ts
const text = (parsed.text ?? "").trim();
if (!parsed.phone || !text) return ok({ action: "ignored_unparsed" });
```

O primeiro `WaWebhookEvent` é criado na linha 138 — **depois** desse `return`. E o
`WaMessage` bem depois disso. Então uma foto sem legenda:

```
chega no webhook  →  é parseada  →  não tem texto  →  return
                                                       ↑
                              nenhuma linha em WaMessage
                              nenhuma linha em WaWebhookEvent
                              nenhuma linha em lugar nenhum
```

**Consequência para o HISTORICAL-DATASET-01:** ele tem 0 turnos só-de-mídia por
construção do sistema, não por comportamento do cliente. Qualquer "0% de mídia" tirado
daquele banco é artefato do descarte. A medida honesta é **DESCONHECIDA**.

O único piso disponível: 7 turnos do replay foram julgados `LACUNA_DE_MIDIA` — clientes
que *falam* de uma foto que mandaram. Piso, não medida.

---

## O que já está feito (sem tocar banco, sem deploy)

`src/server/ai/wa-webhook-parse.ts` ganhou um classificador **puro**:

```ts
export type TipoDeMensagem =
  | "TEXT" | "IMAGE" | "AUDIO" | "VIDEO" | "DOCUMENT" | "STICKER"
  | "LOCATION" | "CONTACT" | "REACTION" | "UNKNOWN";

export function classificarMensagem(message: unknown): { tipo: TipoDeMensagem; temLegenda: boolean }
```

Deriva o tipo da **chave do envelope** do whatsmeow (`imageMessage`, `audioMessage`, …).
Desembrulha `ephemeralMessage` e `viewOnceMessage`. Não baixa nada, não lê `mediaKey`,
não lê `url`, não transcreve, não usa visão, não chama a OpenAI.

23 testes, incluindo um que assere que nenhum campo sensível do envelope sai no resultado.

> **CORREÇÃO — eu tinha escrito o contrário aqui.** A versão anterior deste documento
> dizia que "mídia com legenda tem texto, então hoje ela passa pelo `if` e vira
> `WaMessage`". **É falso.** `parseWuzapiPayload` extrai texto de `conversation`,
> `extendedTextMessage.text` e dos envelopes efêmeros — **nunca de `imageMessage.caption`**.
> Quem mostrou foi um teste de integração, não releitura.
>
> Foto com pergunta escrita junto é descartada igual a foto muda. Isso **aumenta** a
> lacuna: some também o cliente que mandou a foto já perguntando "quanto custa esse?", que
> é o caso mais fácil de atender.
>
> Fazer a legenda virar texto é **mudança de comportamento**, não observabilidade — passaria
> a alimentar `handleIncomingWaMessage` com mensagens que hoje não chegam lá, e num sistema
> com portão de auto-resposta isso é decisão do Bruno, não consequência de um plano de
> instrumentação. Fica registrado e fora do escopo desta fase.
>
> Enquanto isso, a instrumentação mede o caso: a linha de observação carrega
> `hasCaption = true`.

---

## O que foi implementado (F1.1) — em staging, NÃO em produção

Bruno corrigiu duas coisas do desenho original, e as duas melhoraram o resultado.

### Correção 1 — não estender `WaEventStatus`

A proposta anterior era `ALTER TYPE "WaEventStatus" ADD VALUE 'IGNORED_NO_TEXT'`. Recusada,
com razão: aquele enum responde **"como o evento foi processado"**, e a disposição de
ingestão responde **"por que ele entrou no banco"**. Um enum para duas perguntas quebraria
todo consumidor existente de `status` — `sweepStuckWaEvents`, `cleanupWaWebhookEvents` e
o índice `[status, receivedAt]` passariam a ver um valor que não previam.

Migration aplicada, três colunas nuláveis, **sem** tocar em enum:

```sql
-- prisma/migrations/20260923120000_wa_event_media_observability
ALTER TABLE "WaWebhookEvent" ADD COLUMN "messageType" TEXT;
ALTER TABLE "WaWebhookEvent" ADD COLUMN "hasCaption" BOOLEAN;
ALTER TABLE "WaWebhookEvent" ADD COLUMN "ingestDisposition" TEXT;
```

Sem DEFAULT, sem índice, sem FK, sem constraint. Postgres grava só metadado de catálogo:
não há reescrita de tabela e o tempo não depende do número de linhas.

O vocabulário de `ingestDisposition` mora no domínio (`src/server/ai/wa-ingest.ts`),
não em enum de banco: `PROCESSED` | `IGNORED_NO_TEXT`. String enquanto o vocabulário
ainda está se formando; vira enum depois, com uma migration só.

### Correção 2 — `providerMessageId = null` na observação

Confirmada a opção (a). A observação **nunca** reivindica a chave de idempotência
`(instance, providerMessageId)`.

Trade-off assumido e testado: reenvio de mídia ignorada gera **linha de observação
duplicada**. É preferível — linha repetida é ruído, mensagem de cliente engolida é falha.

### O que fica registrado, e o que não fica

```
REGISTRA     instance · timestamp · phone · eventType
             messageType · hasCaption · ingestDisposition

NÃO REGISTRA url · mediaKey · miniatura · binário · conteúdo da legenda
             nada baixado · nada transcrito · nada visto · nenhuma chamada à OpenAI
```

Um teste de integração serializa a linha gravada e assere que `mediaKey`, miniatura, host
do WhatsApp e texto da legenda **não aparecem**.

### Sobre o `phone` — o que muda de verdade

A categoria do dado é a mesma: `WaWebhookEvent.phone` já era gravado para todo evento
processado, com as mesmas proteções, o mesmo acesso e a mesma finalidade operacional.

**O que muda é a cobertura.** Antes, mensagem descartada não gerava linha nenhuma; agora
gera. Então passam a existir registros de telefone de clientes que **só mandaram mídia** e
nunca tiveram uma `WaMessage`. Dizer "nada muda" seria impreciso: o campo é o mesmo, o
conjunto de eventos cobertos é maior.

### Falha da observação não derruba o webhook

O `create` da observação fica em `try/catch`: o pior caso é voltar ao comportamento
anterior (descartar). Mas o `catch` **registra o erro** — a primeira versão engolia calada
e isso escondeu um mock quebrado por vários minutos de teste. Observabilidade que falha em
silêncio é pior que não ter, porque o zero parece resposta.

---

## Provado em staging (§9)

12 testes de integração, todos verdes, contra o banco de staging com a migration aplicada:

```
texto normal                        → PROCESSED, reivindica a chave, comportamento intacto
texto duplicado                     → duplicate_ignored, 1 linha só
imagem sem legenda                  → observação apenas, sem WaMessage
áudio                               → observação apenas
documento                           → observação apenas
figurinha                           → observação apenas
vídeo                               → observação apenas
mídia com legenda                   → observação apenas  ← ver correção acima
nenhum dado de mídia persistido     → mediaKey/miniatura/url/legenda ausentes
mídia ignorada + texto com MESMO id → o texto PASSA (não vira duplicate_ignored)
reenvio de mídia ignorada           → 2 linhas de observação, ambas com id nulo
phone gravado na observação         → presente
```

O décimo é o que mais importa: prova que a observação não engole mensagem legítima.

---

## Produção: NÃO executado

```
staging      migration aplicada · 12 testes verdes
produção     INTOCADA — 68 migrations, nenhuma alteração
```

Aguardando GO explícito de deploy.

---

## Depois de rodar em produção

Uma semana de coleta responde, com dado e não com estimativa:

```
quantas mensagens só-de-mídia chegam
quais tipos
quantas têm legenda   ← as mais valiosas: o cliente já escreveu a pergunta
quantas conversas dependem de mídia para avançar
```

**Só então** faz sentido discutir transcrição ou visão. Priorizar o que não se consegue
medir é escolher pelo palpite.
