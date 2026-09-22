import { describe, it, expect } from "vitest";
import { classificarMensagem, parseWuzapiPayload } from "./wa-webhook-parse";

/**
 * Estes testes existem por causa de uma lacuna de medição, não de um requisito.
 *
 * Hoje `wa-webhook.service.ts:129` descarta mensagem sem texto antes de gravar qualquer
 * coisa. O classificador é o primeiro passo para que "quantos clientes dependem de mídia"
 * deixe de ser INAUDITÁVEL — sem baixar mídia, sem transcrição, sem visão.
 */
describe("classificação de tipo de mensagem", () => {
  it.each([
    [{ conversation: "bom dia" }, "TEXT"],
    [{ extendedTextMessage: { text: "e aí" } }, "TEXT"],
    [{ imageMessage: { mimetype: "image/jpeg" } }, "IMAGE"],
    [{ audioMessage: { seconds: 7 } }, "AUDIO"],
    [{ pttMessage: { seconds: 3 } }, "AUDIO"],
    [{ videoMessage: {} }, "VIDEO"],
    [{ documentMessage: { fileName: "lista.pdf" } }, "DOCUMENT"],
    [{ stickerMessage: {} }, "STICKER"],
    [{ locationMessage: {} }, "LOCATION"],
    [{ contactMessage: {} }, "CONTACT"],
    [{ reactionMessage: {} }, "REACTION"],
  ])("%o → %s", (msg, esperado) => {
    expect(classificarMensagem(msg).tipo).toBe(esperado);
  });

  it("envelope desconhecido não vira TEXT por acidente", () => {
    expect(classificarMensagem({ algoNovoDoWhatsApp: {} }).tipo).toBe("UNKNOWN");
  });

  it("nada vira UNKNOWN", () => {
    expect(classificarMensagem(null).tipo).toBe("UNKNOWN");
    expect(classificarMensagem(undefined).tipo).toBe("UNKNOWN");
  });

  it("desembrulha ephemeralMessage", () => {
    expect(classificarMensagem({ ephemeralMessage: { message: { imageMessage: {} } } }).tipo).toBe("IMAGE");
  });

  it("desembrulha viewOnceMessage", () => {
    expect(classificarMensagem({ viewOnceMessage: { message: { audioMessage: {} } } }).tipo).toBe("AUDIO");
  });

  describe("legenda", () => {
    it("imagem com legenda", () => {
      expect(classificarMensagem({ imageMessage: { caption: "é esse aqui?" } }))
        .toEqual({ tipo: "IMAGE", temLegenda: true });
    });

    it("imagem sem legenda — o caso que hoje some sem rastro", () => {
      expect(classificarMensagem({ imageMessage: {} }))
        .toEqual({ tipo: "IMAGE", temLegenda: false });
    });

    it("áudio não tem legenda", () => {
      expect(classificarMensagem({ audioMessage: { caption: "ignorado" } }).temLegenda).toBe(false);
    });

    it("legenda vazia não conta", () => {
      expect(classificarMensagem({ imageMessage: { caption: "" } }).temLegenda).toBe(false);
    });
  });

  it("nenhum conteúdo de mídia é lido — só a chave do envelope", () => {
    const r = classificarMensagem({
      imageMessage: { mimetype: "image/jpeg", url: "https://mmg.whatsapp.net/x", mediaKey: "SEGREDO" },
    });
    expect(JSON.stringify(r)).not.toContain("SEGREDO");
    expect(JSON.stringify(r)).not.toContain("whatsapp.net");
  });
});

describe("parseWuzapiPayload devolve o tipo junto", () => {
  it("texto normal", () => {
    const p = parseWuzapiPayload({
      event: { Info: { Sender: "5514999999999@s.whatsapp.net" }, Message: { conversation: "oi" } },
    });
    expect(p.tipoDeMensagem).toBe("TEXT");
    expect(p.text).toBe("oi");
  });

  it("áudio: hoje o serviço descarta isto e não sobra nada — agora ao menos é classificável", () => {
    const p = parseWuzapiPayload({
      event: { Info: { Sender: "5514999999999@s.whatsapp.net" }, Message: { audioMessage: { seconds: 9 } } },
    });
    expect(p.tipoDeMensagem).toBe("AUDIO");
    expect(p.text).toBeFalsy();
    expect(p.phone).toBe("5514999999999");
  });

  it("imagem com legenda tem texto e tipo IMAGE — não é só TEXT", () => {
    const p = parseWuzapiPayload({
      event: {
        Info: { Sender: "5514999999999@s.whatsapp.net" },
        Message: { imageMessage: { caption: "quanto é esse?" } },
      },
    });
    expect(p.tipoDeMensagem).toBe("IMAGE");
    expect(p.temLegenda).toBe(true);
  });
});
