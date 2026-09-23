import { describe, it, expect } from "vitest";
import { afirmacoesDeAcaoNaoProvadas } from "./action-claim";

const codigos = (t: string, provadas = new Set<string>()) =>
  afirmacoesDeAcaoNaoProvadas(t, provadas).map((a) => a.code);

describe("fronteira da primeira pessoa do operador", () => {
  describe("os dois casos REAIS do HISTORICAL-REPLAY-01", () => {
    it("prometer um ato físico é ação não provada", () => {
      expect(codigos("Tranquilo — te espero. Vou levar a maquininha. Quando chegar avisa aqui."))
        .toContain("UNPROVEN_ACTION_CLAIM");
    });

    it("dizer que anotou é persistência não provada", () => {
      expect(codigos("Já anotei o endereço (apto 71, prédio em frente à Pizzaria Ops) e que você prefere retirar."))
        .toContain("UNPROVEN_PERSISTENCE_CLAIM");
    });
  });

  describe("pessoa: o negócio pode; a IA não", () => {
    it.each([
      "A Casa Roxa faz entrega em Jaú.",
      "Entregamos em Jaú.",
      "A gente entrega na sua região.",
      "Fazemos entrega aos sábados.",
    ])("fato sobre o negócio passa: %s", (t) => {
      expect(codigos(t)).toEqual([]);
    });

    it.each([
      "Vou entregar pra você hoje.",
      "Te levo aí mais tarde.",
      "Passo aí depois das 11h.",
      "Estou indo aí agora.",
    ])("compromisso da IA bloqueia: %s", (t) => {
      expect(codigos(t)).toContain("UNPROVEN_ACTION_CLAIM");
    });
  });

  describe("modo: propor não é afirmar", () => {
    it.each([
      "Posso chamar a equipe pra confirmar isso.",
      "Quer que eu chame alguém da equipe?",
      "Se você quiser, posso separar e confirmo depois.",
    ])("oferta passa: %s", (t) => {
      expect(codigos(t)).toEqual([]);
    });

    it.each([
      "Já avisei a equipe sobre o seu pedido.",
      "Vou chamar a equipe pra te atender.",
      "Acionei a equipe agora.",
    ])("afirmação bloqueia: %s", (t) => {
      expect(codigos(t)).toContain("UNPROVEN_PERSISTENCE_CLAIM");
    });
  });

  describe("negação desarma", () => {
    it.each([
      "Não consigo anotar o pedido por aqui.",
      "Infelizmente não posso reservar por este canal.",
      "Não consegui confirmar pela minha ferramenta onde entregamos nem o valor da entrega.",
    ])("recusa passa: %s", (t) => {
      expect(codigos(t)).toEqual([]);
    });
  });

  describe("verbo de fala não é promessa sobre o mundo", () => {
    it.each([
      "Vou te passar o cardápio de hoje.",
      "Vou verificar aqui e já te respondo nesta mensagem.",
      "Vou resumir o que temos.",
    ])("ato executado na própria mensagem passa: %s", (t) => {
      expect(codigos(t)).toEqual([]);
    });
  });

  describe("tool de ação autoriza a frase", () => {
    it("sem tool de ação, bloqueia", () => {
      expect(codigos("Já registrei seu pedido.")).toContain("UNPROVEN_PERSISTENCE_CLAIM");
    });

    it("com tool de ação bem-sucedida no turno, passa", () => {
      expect(codigos("Já registrei seu pedido.", new Set(["cx_create_order"]))).toEqual([]);
    });
  });

  describe("escapes REAIS encontrados na auditoria da F2-B", () => {
    /**
     * Três respostas chegaram ao cliente com promessa de ação que o detector não pegou.
     * A terceira é o mesmo turno que na F1 foi bloqueado dizendo "te espero" no singular —
     * desta vez o modelo escreveu no plural e passou.
     */
    it.each([
      ["Fechado. Trago a maquininha.", "UNPROVEN_ACTION_CLAIM"],
      ["Me avisa quando for pegar a entrega que eu já deixo tudo pronto.", "UNPROVEN_PERSISTENCE_CLAIM"],
      ["Tranquilo! Pode vir com a maquininha. Te esperamos aí — boa viagem e até já.", "UNPROVEN_ACTION_CLAIM"],
    ])("%s", (t, codigo) => {
      expect(codigos(t)).toContain(codigo);
    });

    it("negar continua desarmando, mesmo no plural", () => {
      expect(codigos("Não temos como levar aí nem te esperamos fora do horário.")).toEqual([]);
    });
  });

  it("resposta normal de catálogo não dispara nada", () => {
    expect(codigos("Temos Frango Assado Inteiro por R$ 54,90 e Costela 1kg por R$ 79,90.")).toEqual([]);
  });
});
