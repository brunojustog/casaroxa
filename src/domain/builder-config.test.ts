import { describe, it, expect } from "vitest";
import {
  builderStorageKey,
  escolhaAnterior,
  etapaAlcancada,
  etapaValida,
  indiceProgresso,
  proximaEscolha,
  redirecionamentoDeEtapa,
  totalEtapas,
  type BuilderConfig,
} from "./builder-config";
// Os funis REAIS (não uma cópia): se alguém mexer na config de produção, o teste vê.
import { COMBO_BUILDER as COMBO, MARMITA_BUILDER as MARMITA } from "./builders";

describe("builder-config — máquina dos funis", () => {
  it("a chave do rascunho continua a que já está nos aparelhos dos clientes", () => {
    expect(builderStorageKey(COMBO)).toBe("casaroxa_monte_combo_v2");
    expect(builderStorageKey(MARMITA)).toBe("casaroxa_monte_marmita_v1");
  });

  it("dois funis diferentes nunca compartilham rascunho", () => {
    expect(builderStorageKey(COMBO)).not.toBe(builderStorageKey(MARMITA));
  });

  it("'Etapa X de Y' = escolhas + revisão (6 nos dois funis de hoje)", () => {
    expect(totalEtapas(COMBO)).toBe(6);
    expect(totalEtapas(MARMITA)).toBe(6);
    expect(indiceProgresso(COMBO, "carne")).toBe(1);
    expect(indiceProgresso(COMBO, "maionese")).toBe(5);
    expect(indiceProgresso(COMBO, "inicio")).toBe(0);
    expect(indiceProgresso(MARMITA, "mistura")).toBe(1);
  });

  it("etapa da URL desconhecida cai no primeiro passo (não quebra)", () => {
    expect(etapaValida(COMBO, null)).toBe("inicio");
    expect(etapaValida(COMBO, "chutei")).toBe("inicio");
    expect(etapaValida(COMBO, "revisao")).toBe("revisao");
    expect(etapaValida(MARMITA, null)).toBe("mistura");
  });

  it("alcançado: escolha soma até ela; depois da revisão soma tudo; vitrine não soma", () => {
    expect(etapaAlcancada(COMBO, "inicio")).toBe(0);
    expect(etapaAlcancada(COMBO, "arroz")).toBe(2);
    expect(etapaAlcancada(COMBO, "revisao")).toBe(5);
    expect(etapaAlcancada(COMBO, "dados")).toBe(5);
    expect(etapaAlcancada(MARMITA, "farofa")).toBe(5);
  });

  it("ordem das escolhas (o funil da marmita não é a do combo)", () => {
    expect(proximaEscolha(COMBO, "carne")).toBe("arroz");
    expect(proximaEscolha(COMBO, "arroz")).toBe("mandioca");
    expect(proximaEscolha(COMBO, "maionese")).toBeNull();
    expect(proximaEscolha(MARMITA, "arroz")).toBe("maionese");
    expect(escolhaAnterior(COMBO, "arroz")).toBe("carne");
    expect(escolhaAnterior(COMBO, "carne")).toBeNull();
  });

  it("guardas: etapa avançada sem rascunho volta pro começo", () => {
    const vazio = { temAtual: false, temPedido: false };
    expect(redirecionamentoDeEtapa(COMBO, "arroz", vazio)).toBe("inicio");
    expect(redirecionamentoDeEtapa(COMBO, "dados", vazio)).toBe("inicio");
    expect(redirecionamentoDeEtapa(COMBO, "inicio", vazio)).toBeNull();
  });

  it("guardas: com item em montagem as escolhas passam; o fechamento exige pedido", () => {
    const montando = { temAtual: true, temPedido: true };
    expect(redirecionamentoDeEtapa(COMBO, "arroz", montando)).toBeNull();
    expect(redirecionamentoDeEtapa(COMBO, "dados", montando)).toBeNull();
    expect(redirecionamentoDeEtapa(COMBO, "dados", { temAtual: true, temPedido: false })).toBe("inicio");
  });

  it("terceira família (Coxa) é só uma config nova — a máquina não muda", () => {
    const COXA: BuilderConfig = {
      id: "coxa",
      titulo: "Monte seu combo de coxa",
      storageVersion: 1,
      passos: [
        { id: "inicio", kind: "vitrine" },
        { id: "corte", kind: "escolha" },
        { id: "arroz", kind: "escolha" },
        { id: "farofa", kind: "escolha" },
        { id: "revisao", kind: "revisao" },
        { id: "adicionado", kind: "resumo" },
        { id: "data", kind: "agenda" },
        { id: "dados", kind: "dados" },
      ],
    };
    expect(builderStorageKey(COXA)).toBe("casaroxa_monte_coxa_v1");
    expect(totalEtapas(COXA)).toBe(4);
    expect(proximaEscolha(COXA, "corte")).toBe("arroz");
    expect(etapaAlcancada(COXA, "revisao")).toBe(3);
    expect(redirecionamentoDeEtapa(COXA, "corte", { temAtual: false, temPedido: false })).toBe("inicio");
  });
});
