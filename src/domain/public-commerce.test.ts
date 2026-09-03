import { describe, it, expect } from "vitest";
import { deriveCommerceContext, FAMILY_OF_CATEGORY, type CommerceSettingsInput } from "./public-commerce";

const allDays = (open: string, close: string) => ({
  DOM: { open, close }, SEG: { open, close }, TER: { open, close }, QUA: { open, close },
  QUI: { open, close }, SEX: { open, close }, SAB: { open, close },
});
const base = (over: Partial<CommerceSettingsInput> = {}): CommerceSettingsInput =>
  ({ cardapioClosed: false, kitchenScheduleEnabled: true, kitchenHours: allDays("00:00", "23:00"), kitchenCutoffHours: 2, ...over });

const now = new Date("2026-09-05T15:00:00Z"); // SP 12:00

describe("deriveCommerceContext — estados (Fase C)", () => {
  it("ABERTA: !cardapioClosed + slot de cozinha hoje → pode pedir hoje, primária ASSADOS", () => {
    const c = deriveCommerceContext(base(), now);
    expect(c.operationalState).toBe("ABERTA");
    expect(c.canOrderToday).toBe(true);
    expect(c.primaryFamily).toBe("ASSADOS");
    expect(c.canScheduleFuture).toBe(true);
  });

  it("FECHADA: sem slot hoje (horário já passou) mas futuro segue → primária CONGELADOS, próximo dia derivado", () => {
    const c = deriveCommerceContext(base({ kitchenHours: allDays("06:00", "07:00") }), now); // 6-7h já passou às 12h
    expect(c.operationalState).toBe("FECHADA");
    expect(c.canOrderToday).toBe(false);
    expect(c.primaryFamily).toBe("CONGELADOS");
    expect(c.canScheduleFuture).toBe(true);
    expect(c.nextKitchenDateLabel).not.toBeNull(); // há dia de cozinha à frente
  });

  it("PAUSADA: cardapioClosed manual → não pede hoje, mas futuro segue; mensagem preservada", () => {
    const c = deriveCommerceContext(base({ cardapioClosed: true, cardapioClosedMessage: "Voltamos já!" }), now);
    expect(c.operationalState).toBe("PAUSADA");
    expect(c.canOrderToday).toBe(false);
    expect(c.primaryFamily).toBe("CONGELADOS");
    expect(c.pausedMessage).toBe("Voltamos já!");
  });

  it("schedule desligado (comportamento antigo): pode pedir hoje, ABERTA", () => {
    const c = deriveCommerceContext(base({ kitchenScheduleEnabled: false }), now);
    expect(c.operationalState).toBe("ABERTA");
    expect(c.canOrderToday).toBe(true);
  });

  it("timezone SP: usa o dia SP, não o UTC (now = SP 22:00 do dia anterior ao UTC)", () => {
    // 2026-09-05T01:00Z = SP 2026-09-04 22:00. Slots de hoje (SP 04/09) já passaram após cutoff → FECHADA,
    // mas há dia de cozinha à frente (05/09).
    const spLate = new Date("2026-09-05T01:00:00Z");
    const c = deriveCommerceContext(base({ kitchenHours: allDays("07:00", "20:00") }), spLate);
    expect(c.operationalState).toBe("FECHADA"); // classificado pelo dia SP, não UTC
    expect(c.nextKitchenDateLabel).not.toBeNull();
  });
});

describe("famílias — mapeamento ESTRUTURAL (ponto 3 / Fase E: 4 famílias, ponto 34)", () => {
  it("toda ProductCategory (+ COMBOS) mapeia para uma das 4 famílias — zero string matching", () => {
    expect(FAMILY_OF_CATEGORY.COMBOS).toBe("ASSADOS"); // Combo model → Assados & Combos
    expect(FAMILY_OF_CATEGORY.FRANGO).toBe("ASSADOS");
    expect(FAMILY_OF_CATEGORY.COSTELA).toBe("ASSADOS");
    expect(FAMILY_OF_CATEGORY.SUINOS).toBe("ASSADOS");
    expect(FAMILY_OF_CATEGORY.ACOMPANHAMENTOS).toBe("ASSADOS");
    expect(FAMILY_OF_CATEGORY.EXTRAS).toBe("ASSADOS");
    expect(FAMILY_OF_CATEGORY.BEBIDAS).toBe("ASSADOS");
    expect(FAMILY_OF_CATEGORY.CONGELADOS).toBe("CONGELADOS");
    expect(FAMILY_OF_CATEGORY.EMPORIO).toBe("EMPORIO");
    expect(FAMILY_OF_CATEGORY.CASA_CHURRASCO).toBe("CASA_CHURRASCO"); // gap da Fase C FECHADO (estrutural)
  });
  it("as 4 famílias comerciais existem e nada mais", () => {
    expect(new Set(Object.values(FAMILY_OF_CATEGORY))).toEqual(new Set(["ASSADOS", "CONGELADOS", "EMPORIO", "CASA_CHURRASCO"]));
  });
  it("nenhum valor do enum fica sem família (queries não assumem enum fechado antigo)", () => {
    const enumValues = ["FRANGO","COSTELA","SUINOS","ACOMPANHAMENTOS","EXTRAS","BEBIDAS","EMPORIO","CONGELADOS","CASA_CHURRASCO"];
    for (const v of enumValues) expect(FAMILY_OF_CATEGORY[v], v).toBeDefined();
  });
});
