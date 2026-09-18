import { describe, it, expect } from "vitest";
import { leadTimeHours, leadTimeMinimumText, leadTimeNotice } from "./lead-time";

describe("lead-time (P2) — copy da antecedência", () => {
  it("0h (valor real de produção) → NÃO exibe copy de antecedência", () => {
    // O servidor não aplica restrição nenhuma com 0; a tela não pode inventar uma.
    expect(leadTimeNotice(0)).toBeNull();
    expect(leadTimeMinimumText(0)).toBeNull();
    expect(leadTimeHours(0)).toBe(0);
  });

  it("1h → 'pelo menos 1 hora'", () => {
    expect(leadTimeMinimumText(1)).toBe("pelo menos 1 hora");
    expect(leadTimeNotice(1)).toBe("Pedido com pelo menos 1 hora de antecedência.");
  });

  it("2h → 'pelo menos 2 horas'", () => {
    expect(leadTimeMinimumText(2)).toBe("pelo menos 2 horas");
    expect(leadTimeNotice(2)).toBe("Pedido com pelo menos 2 horas de antecedência.");
  });

  it("48h → 'pelo menos 48 horas'", () => {
    expect(leadTimeMinimumText(48)).toBe("pelo menos 48 horas");
    expect(leadTimeNotice(48)).toBe("Pedido com pelo menos 48 horas de antecedência.");
  });

  it("null/undefined/NaN/negativo = sem exigência → sem copy", () => {
    for (const v of [null, undefined, Number.NaN, -5]) {
      expect(leadTimeNotice(v as number | null | undefined)).toBeNull();
      expect(leadTimeHours(v as number | null | undefined)).toBe(0);
    }
  });

  it("nunca renderiza '0h' em nenhuma entrada", () => {
    for (const v of [0, null, undefined, -1, 1, 2, 48]) {
      const txt = leadTimeNotice(v as number | null | undefined) ?? "";
      expect(txt).not.toMatch(/\b0\s*h/i);
    }
  });
});
