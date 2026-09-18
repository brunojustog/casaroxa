import { describe, it, expect } from "vitest";
import {
  leadTimeDisplayHours,
  leadTimeMinimumText,
  leadTimeNotice,
} from "./lead-time";

describe("lead-time (P2) — copy da antecedência", () => {
  it("RED do bug: 0h (valor real de produção) nunca vira '0h' na tela", () => {
    expect(leadTimeNotice(0)).toBe("Pedido com pelo menos 1 hora de antecedência.");
    expect(leadTimeNotice(0)).not.toMatch(/0\s*h/);
  });

  it("null/undefined/NaN caem no piso de exibição (1 hora)", () => {
    expect(leadTimeDisplayHours(null)).toBe(1);
    expect(leadTimeDisplayHours(undefined)).toBe(1);
    expect(leadTimeDisplayHours(Number.NaN)).toBe(1);
    expect(leadTimeDisplayHours(-5)).toBe(1);
  });

  it("singular/plural corretos", () => {
    expect(leadTimeMinimumText(1)).toBe("pelo menos 1 hora");
    expect(leadTimeMinimumText(2)).toBe("pelo menos 2 horas");
    expect(leadTimeMinimumText(48)).toBe("pelo menos 48 horas");
  });

  it("preserva o valor de negócio quando ele existe (não arredonda pra cima nem pra baixo)", () => {
    expect(leadTimeDisplayHours(48)).toBe(48);
    expect(leadTimeNotice(48)).toBe("Pedido com pelo menos 48 horas de antecedência.");
  });
});
