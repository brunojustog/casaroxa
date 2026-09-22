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

Achado colateral: **mídia com legenda tem texto**, então hoje ela passa pelo `if` e vira
`WaMessage` — mas entra no dataset como se fosse mensagem de texto comum, sem marca de que
veio de uma foto. Isso também é perda de informação, e é gratuita de corrigir.

---

## O que falta — e por que precisa de decisão

Registrar o evento descartado exige **uma migration aditiva**. Avaliação do schema atual:

| Campo | Serve? |
|---|---|
| `WaWebhookEvent.eventType String?` | serviria como remendo (`"Message/IMAGE"`), mas mistura tipo de evento com tipo de mensagem |
| `WaWebhookEvent.status WaEventStatus` | enum — o valor novo exige migration |
| `WaWebhookEvent.failureMessage String?` | texto livre; usar isso como campo de dado seria transformar mensagem de erro em métrica |

Nenhum campo existente comporta o dado sem distorcer o significado de outro. Remendar em
`eventType` funcionaria hoje e mentiria amanhã.

### Migration proposta (aditiva, sem rewrite)

```sql
ALTER TYPE "WaEventStatus" ADD VALUE IF NOT EXISTS 'IGNORED_NO_TEXT';
ALTER TABLE "WaWebhookEvent" ADD COLUMN "messageType" TEXT;
ALTER TABLE "WaWebhookEvent" ADD COLUMN "hasCaption"  BOOLEAN;
```

Colunas nulas, sem default, sem FK, sem índice → sem rewrite de tabela.

### Mudança no serviço

Mover a criação do `WaWebhookEvent` para **antes** do descarte:

```ts
const parsed = parseWuzapiPayload(body);
if (parsed.fromMe) return ok({ action: "ignored_from_me" });
if (parsed.isGroup) return ok({ action: "ignored_group" });

const text = (parsed.text ?? "").trim();
if (!parsed.phone || !text) {
  await prisma.waWebhookEvent.create({
    data: {
      instance, providerMessageId: messageId, eventType, phone: parsed.phone,
      status: "IGNORED_NO_TEXT",
      messageType: parsed.tipoDeMensagem,
      hasCaption: parsed.temLegenda,
    },
  });
  return ok({ action: "ignored_unparsed" });
}
```

### O que fica registrado, e o que NÃO fica

```
REGISTRA    providerMessageId · timestamp · instance · phone (mesmo contrato de hoje)
            messageType · hasCaption

NÃO REGISTRA   conteúdo da mídia · url · mediaKey · miniatura · legenda
               nada baixado · nada transcrito · nada visto · nenhuma chamada à OpenAI
```

O `phone` já é gravado hoje nos eventos processados — o contrato de dado pessoal não muda,
só passa a cobrir também os descartados.

### Ordem de idempotência — cuidado real

`@@unique([instance, providerMessageId])` é a chave de dedup. Gravar o descarte com o
mesmo `providerMessageId` **reivindica** a chave. Se o mesmo id chegasse depois como
mensagem legítima (reenvio), o `create` daria `P2002` e cairia em `duplicate_ignored`,
descartando uma mensagem boa.

Na prática o mesmo id não muda de tipo, mas isso é suposição sobre o provedor, não
garantia. A implementação precisa decidir explicitamente entre:

- **(a)** gravar o descarte com `providerMessageId: null` (quarentena não deduplica) —
  perde o dedup do descarte, preserva o caminho feliz; ou
- **(b)** tratar `P2002` no caminho de texto como "já existe evento, seguir para
  `WaMessage`" em vez de `duplicate_ignored`.

Recomendo **(a)**: é a opção que não altera o comportamento de nenhuma mensagem real.

---

## Depois de rodar

Uma semana de coleta responde, com dado e não com estimativa:

```
quantas mensagens só-de-mídia chegam
quais tipos
quantas têm legenda (essas já são atendíveis hoje)
quantas conversas dependem de mídia para avançar
```

**Só então** faz sentido discutir transcrição ou visão. Priorizar o que não se consegue
medir é escolher pelo palpite.

---

## Decisão necessária do Bruno

1. Autorizar a migration aditiva (3 statements, sem rewrite, reversível por não-uso).
2. Confirmar a opção **(a)** para a chave de idempotência.
3. Confirmar que registrar `phone` de mensagem descartada está dentro do contrato atual —
   é o mesmo campo já gravado para mensagem processada.
