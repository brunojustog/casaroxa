import { describe, it, expect } from "vitest";
import { avisoDeDias, diaLabel, diasDisponiveis, NOME_DIA, ORDEM_DIAS } from "./kitchen-copy";

describe("kitchen-copy (P9) — nome do dia derivado dos dados", () => {
  it("um único dia de cozinha → nome daquele dia", () => {
    expect(diaLabel(["SAB"])).toBe("sábado");
    expect(diaLabel(["DOM"])).toBe("domingo");
  });

  it("RED do hard-code: liberando domingo, a tela deixa de dizer 'sábado'", () => {
    expect(diaLabel(["SAB", "DOM"])).toBe("dia");
  });

  it("nenhum dia (cozinha sem horário) → genérico, nunca vazio", () => {
    expect(diaLabel([])).toBe("dia");
  });

  it("todo DayKey tem nome em pt-BR e entra na ordem de exibição", () => {
    for (const k of ORDEM_DIAS) expect(NOME_DIA[k]).toBeTruthy();
    expect(ORDEM_DIAS).toHaveLength(7);
    expect(new Set(ORDEM_DIAS).size).toBe(7);
  });

  it("dias disponíveis = availableDays ∩ dias de cozinha", () => {
    const cozinha = { SAB: {}, DOM: {} };
    expect(diasDisponiveis(cozinha, [{ availableDays: "SAB" }])).toEqual(["SAB"]);
    expect(diasDisponiveis(cozinha, [{ availableDays: null }])).toEqual(["SAB", "DOM"]);
    // item que só sai na sexta, mas a cozinha não abre sexta → nenhum dia
    expect(diasDisponiveis(cozinha, [{ availableDays: "SEX" }])).toEqual([]);
    // dois itens: vale a interseção
    expect(diasDisponiveis(cozinha, [{ availableDays: "SAB" }, { availableDays: "SAB,DOM" }])).toEqual(["SAB"]);
  });

  it("aviso de dias é factual e nunca fica vazio", () => {
    expect(avisoDeDias(["SAB"])).toBe("Sai sábado");
    expect(avisoDeDias(["SAB", "DOM"])).toBe("Sai sábado e domingo");
    expect(avisoDeDias([])).toBe("Sem dia de cozinha disponível no momento.");
  });
});
