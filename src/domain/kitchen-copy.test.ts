import { describe, it, expect } from "vitest";
import { diaLabel, NOME_DIA, ORDEM_DIAS } from "./kitchen-copy";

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
});
