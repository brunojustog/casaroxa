import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";

// Prisma REAL (staging). Mockamos só o que sai da máquina.
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn().mockResolvedValue({ ok: true }),
}));
// `normalizePhone` é REAL de propósito: é ele que forma o `phone` gravado no evento, e o
// teste do §7 verifica exatamente esse campo. Mockar só o que chama a OpenAI.
vi.mock("@/server/ai/attendant.service", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  handleIncomingWaMessage: vi.fn().mockResolvedValue({ replied: false, reason: "teste" }),
}));

import { prisma } from "@/lib/prisma";
import { processWaWebhook } from "@/server/ai/wa-webhook.service";
import { DISPOSICAO_DE_INGESTAO } from "@/server/ai/wa-ingest";

/**
 * F1.1 — observabilidade de mídia.
 *
 * O que estes testes protegem: mensagem sem texto passou a deixar UMA LINHA DE
 * OBSERVAÇÃO, e o caminho feliz do texto **não mudou**. A linha existe porque antes disso
 * foto e áudio eram descartados antes de gravar `WaMessage` e antes de gravar
 * `WaWebhookEvent` — não davam rastro nenhum, e "quantos clientes dependem de mídia" não
 * tinha resposta possível.
 *
 * O teste mais importante é o último: reenvio de mídia ignorada **não pode** engolir uma
 * mensagem de texto legítima com o mesmo id. É por isso que a observação grava
 * `providerMessageId: null`.
 */

const TOKEN = "token-de-teste-media-observability";
const TEL = "5514999000111";

function envelope(message: Record<string, unknown>, id = `MEDIA-${Math.random().toString(36).slice(2, 11)}`) {
  return JSON.stringify({
    event: {
      Info: { ID: id, Sender: `${TEL}@s.whatsapp.net`, Chat: `${TEL}@s.whatsapp.net`, PushName: "Cliente" },
      Message: message,
    },
    type: "Message",
  });
}

const entregar = (rawBody: string) =>
  processWaWebhook({ rawBody, headerToken: TOKEN, hmacSignature: null, queryToken: null });

async function eventosDe(phone: string) {
  return prisma.waWebhookEvent.findMany({
    where: { phone: { contains: phone.slice(-8) } },
    orderBy: { receivedAt: "asc" },
    select: {
      providerMessageId: true, status: true, messageType: true,
      hasCaption: true, ingestDisposition: true, phone: true,
    },
  });
}

let tokenOriginal: string | undefined;
let hmacOriginal: string | undefined;

beforeAll(() => {
  tokenOriginal = process.env.WA_WEBHOOK_TOKEN;
  hmacOriginal = process.env.WA_WEBHOOK_HMAC_SECRET;
  process.env.WA_WEBHOOK_TOKEN = TOKEN;
  delete process.env.WA_WEBHOOK_HMAC_SECRET;
});

afterAll(async () => {
  if (tokenOriginal === undefined) delete process.env.WA_WEBHOOK_TOKEN;
  else process.env.WA_WEBHOOK_TOKEN = tokenOriginal;
  if (hmacOriginal !== undefined) process.env.WA_WEBHOOK_HMAC_SECRET = hmacOriginal;
  await prisma.waWebhookEvent.deleteMany({ where: { phone: { contains: TEL.slice(-8) } } });
});

beforeEach(async () => {
  await prisma.waWebhookEvent.deleteMany({ where: { phone: { contains: TEL.slice(-8) } } });
});

describe("mensagem sem texto vira observação, e só isso", () => {
  it.each([
    ["imagem sem legenda", { imageMessage: { mimetype: "image/jpeg", url: "https://mmg.whatsapp.net/x", mediaKey: "SEGREDO" } }, "IMAGE"],
    ["áudio", { audioMessage: { seconds: 9, mediaKey: "SEGREDO" } }, "AUDIO"],
    ["documento", { documentMessage: { fileName: "lista.pdf" } }, "DOCUMENT"],
    ["figurinha", { stickerMessage: {} }, "STICKER"],
    ["vídeo", { videoMessage: {} }, "VIDEO"],
  ])("%s → observação, sem WaMessage", async (_nome, message, tipoEsperado) => {
    const antes = await prisma.waMessage.count();
    const r = await entregar(envelope(message));

    expect(r.httpStatus).toBe(200);
    expect(r.body.action).toBe("ignored_unparsed");
    expect(await prisma.waMessage.count()).toBe(antes);

    const eventos = await eventosDe(TEL);
    expect(eventos).toHaveLength(1);
    expect(eventos[0].messageType).toBe(tipoEsperado);
    expect(eventos[0].hasCaption).toBe(false);
    expect(eventos[0].ingestDisposition).toBe(DISPOSICAO_DE_INGESTAO.IGNORED_NO_TEXT);
    // §6 — a observação NUNCA reivindica a chave de idempotência.
    expect(eventos[0].providerMessageId).toBeNull();
  });

  it("nenhum dado de mídia é persistido — só tipo e booleano", async () => {
    await entregar(envelope({
      imageMessage: {
        mimetype: "image/jpeg",
        url: "https://mmg.whatsapp.net/segredo.enc",
        mediaKey: "CHAVE-SECRETA",
        jpegThumbnail: "MINIATURA-BASE64",
        caption: "conteudo-da-legenda-que-nao-pode-vazar",
      },
    }));
    const eventos = await eventosDe(TEL);
    const serializado = JSON.stringify(eventos);
    expect(serializado).not.toContain("CHAVE-SECRETA");
    expect(serializado).not.toContain("MINIATURA-BASE64");
    expect(serializado).not.toContain("whatsapp.net");
    expect(serializado).not.toContain("conteudo-da-legenda");
  });
});

describe("o caminho do texto não mudou", () => {
  it("texto normal segue reivindicando a chave e é marcado PROCESSED", async () => {
    const r = await entregar(envelope({ conversation: "bom dia, tem frango hoje?" }, "TXT-NORMAL-1"));

    expect(r.httpStatus).toBe(200);
    expect(r.body.action).not.toBe("ignored_unparsed");

    const eventos = await eventosDe(TEL);
    expect(eventos).toHaveLength(1);
    expect(eventos[0].providerMessageId).toBe("TXT-NORMAL-1");
    expect(eventos[0].messageType).toBe("TEXT");
    expect(eventos[0].ingestDisposition).toBe(DISPOSICAO_DE_INGESTAO.PROCESSED);
  });

  /**
   * CORREÇÃO DE UMA AFIRMAÇÃO MINHA.
   *
   * O plano de observabilidade dizia que "mídia com legenda já vira `WaMessage` hoje".
   * É FALSO, e foi este teste que mostrou. `parseWuzapiPayload` extrai texto de
   * `conversation`, `extendedTextMessage.text` e dos envelopes efêmeros — nunca de
   * `imageMessage.caption`. Foto com pergunta escrita junto é descartada igual a foto muda.
   *
   * Isso AUMENTA a lacuna: não é só mídia sem texto que some, é também o cliente que
   * mandou foto perguntando "quanto custa esse?".
   *
   * Fazer a legenda virar texto é MUDANÇA DE COMPORTAMENTO, não observabilidade: passaria
   * a alimentar `handleIncomingWaMessage` com mensagens que hoje não chegam lá. Fica como
   * decisão do Bruno; aqui só se registra o fato.
   *
   * O que a instrumentação garante enquanto isso: a linha de observação carrega
   * `hasCaption = true`, então dá para medir exatamente quantos são esses casos — que são
   * os mais valiosos, porque o cliente já escreveu a pergunta.
   */
  it("mídia COM legenda NÃO segue o caminho do texto hoje — e fica registrada", async () => {
    const r = await entregar(envelope(
      { imageMessage: { caption: "quanto custa esse?" } },
      "IMG-COM-LEGENDA-1",
    ));

    expect(r.body.action).toBe("ignored_unparsed");

    const eventos = await eventosDe(TEL);
    expect(eventos).toHaveLength(1);
    expect(eventos[0].messageType).toBe("IMAGE");
    expect(eventos[0].hasCaption).toBe(true);
    expect(eventos[0].ingestDisposition).toBe(DISPOSICAO_DE_INGESTAO.IGNORED_NO_TEXT);
    expect(eventos[0].providerMessageId).toBeNull();
  });

  it("texto duplicado continua idempotente", async () => {
    await entregar(envelope({ conversation: "oi" }, "TXT-DUP-1"));
    const r2 = await entregar(envelope({ conversation: "oi" }, "TXT-DUP-1"));
    expect(r2.body.action).toBe("duplicate_ignored");
    expect(await eventosDe(TEL)).toHaveLength(1);
  });
});

describe("§6 — observação não pode engolir mensagem legítima", () => {
  it("mídia ignorada e DEPOIS texto com o MESMO id: o texto passa", async () => {
    const MESMO = "ID-REUSADO-1";

    await entregar(envelope({ audioMessage: { seconds: 4 } }, MESMO));
    const r = await entregar(envelope({ conversation: "desculpa, vai por escrito" }, MESMO));

    // Se a observação tivesse gravado o providerMessageId, isto viraria
    // `duplicate_ignored` e o cliente ficaria sem resposta.
    expect(r.body.action).not.toBe("duplicate_ignored");

    const eventos = await eventosDe(TEL);
    expect(eventos).toHaveLength(2);
    expect(eventos[0].ingestDisposition).toBe(DISPOSICAO_DE_INGESTAO.IGNORED_NO_TEXT);
    expect(eventos[0].providerMessageId).toBeNull();
    expect(eventos[1].ingestDisposition).toBe(DISPOSICAO_DE_INGESTAO.PROCESSED);
    expect(eventos[1].providerMessageId).toBe(MESMO);
  });

  it("trade-off assumido: reenvio de mídia ignorada gera observação duplicada", async () => {
    const MESMO = "ID-MIDIA-REENVIADA";
    await entregar(envelope({ stickerMessage: {} }, MESMO));
    await entregar(envelope({ stickerMessage: {} }, MESMO));

    const eventos = await eventosDe(TEL);
    // Duas linhas, de propósito. Linha repetida é ruído; mensagem engolida é falha.
    expect(eventos).toHaveLength(2);
    expect(eventos.every((e) => e.providerMessageId === null)).toBe(true);
  });
});

describe("§7 — telefone: mesma categoria de dado, cobertura maior", () => {
  it("a observação grava phone, como o evento processado sempre gravou", async () => {
    await entregar(envelope({ audioMessage: {} }));
    const eventos = await eventosDe(TEL);
    expect(eventos[0].phone).toBeTruthy();
    // O que mudou não é a categoria do dado — é QUAIS eventos passam a ser persistidos.
    // Antes, mensagem descartada não gerava linha nenhuma.
  });
});
