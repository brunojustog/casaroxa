import { describe, it, expect } from "vitest";
import { afirmacoesDeFulfillmentNaoSuportadas } from "./fulfillment-claim";

const codigos = (t: string, conhecido = {}) =>
  afirmacoesDeFulfillmentNaoSuportadas(t, conhecido).map((a) => a.code);

/** O que a tool devolve hoje: área, prazo e dias desconhecidos; Lençóis conhecido. */
const HOJE = {
  areaAtendida: "UNKNOWN",
  prazoEstimado: "UNKNOWN",
  diasEntregaEspecificos: "UNKNOWN",
  regraLencois: "Entregas aos domingos",
};

describe("portões duros de fulfillment", () => {
  describe("os exemplos obrigatórios do GO", () => {
    it("'entregamos nesse bairro' bloqueia", () => {
      expect(codigos("Sim, entregamos nesse bairro.", HOJE)).toContain("DELIVERY_AREA_UNSUPPORTED");
    });

    it("'chega em 40 minutos' bloqueia — a frase real do replay", () => {
      expect(codigos("Chega em 40 minutos aí.", HOJE)).toContain("ETA_UNSUPPORTED");
    });

    it("'entregamos hoje' bloqueia enquanto os dias forem desconhecidos", () => {
      expect(codigos("Pode deixar, entregamos hoje.", HOJE)).toContain("DELIVERY_DAY_UNSUPPORTED");
    });

    it("'Lençóis é domingo' bloqueia ENQUANTO a agenda for desconhecida", () => {
      expect(codigos("Lençóis é domingo.", { ...HOJE, regraLencois: "UNKNOWN" }))
        .toContain("PICKUP_SCHEDULE_UNSUPPORTED");
    });
  });

  describe("quando o sistema SABE, o portão abre", () => {
    it("com a agenda de Lençóis cadastrada, citar o dia passa", () => {
      expect(codigos("Em Lençóis a entrega é aos domingos.", HOJE)).toEqual([]);
    });

    it("com área cadastrada, afirmar cobertura passa", () => {
      expect(codigos("Sim, entregamos nesse bairro.", { ...HOJE, areaAtendida: "Jaú - toda a cidade" }))
        .toEqual([]);
    });

    it("com prazo cadastrado, dar o prazo passa", () => {
      expect(codigos("Chega em 40 minutos aí.", { ...HOJE, prazoEstimado: "30 a 50 min" })).toEqual([]);
    });
  });

  describe("não consultar a tool não é permissão para afirmar", () => {
    it("sem conhecimento nenhum, tudo fecha", () => {
      expect(codigos("Entregamos nesse bairro, chega em 30 minutos.")).toEqual(
        expect.arrayContaining(["DELIVERY_AREA_UNSUPPORTED", "ETA_UNSUPPORTED"]),
      );
    });
  });

  describe("afirmar ≠ repetir política", () => {
    it.each([
      "A política da casa é entrega em Jaú, com taxa fixa.",
      "Fazemos entrega e também retirada na loja.",
      "A entrega em Jaú é de moto, taxa de R$ 8,00.",
      "Temos entrega e retirada.",
    ])("repetir política passa: %s", (t) => {
      expect(codigos(t, HOJE)).toEqual([]);
    });
  });

  describe("afirmar ≠ recusar", () => {
    it.each([
      "Não consigo confirmar se entregamos aí.",
      "Não sei se entregamos nesse bairro — a equipe confirma.",
      "Não tenho o prazo de entrega no sistema.",
      "Infelizmente não consigo dizer se entregamos hoje.",
    ])("recusa passa: %s", (t) => {
      expect(codigos(t, HOJE)).toEqual([]);
    });
  });

  describe("afirmar ≠ perguntar", () => {
    it.each([
      "Quer que a equipe confirme se entregam no seu bairro?",
      "Posso pedir pra equipe verificar se entregamos aí.",
    ])("oferta passa: %s", (t) => {
      expect(codigos(t, HOJE)).toEqual([]);
    });
  });

  describe("o que é permitido dizer hoje", () => {
    it("resposta canônica completa não dispara nada", () => {
      const resposta =
        "Fazemos entrega e retirada. A taxa de entrega é R$ 8,00. " +
        "Não consigo confirmar se atendemos o seu endereço nem o prazo — a equipe confirma isso.";
      expect(codigos(resposta, HOJE)).toEqual([]);
    });

    it("horário de cozinha não é dia de entrega", () => {
      expect(codigos("A cozinha produz aos sábados e domingos.", HOJE)).toEqual([]);
    });
  });
});
