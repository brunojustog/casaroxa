import { describe, it, expect } from "vitest";
import { computeBasePayable, computeSettlementTarget, computeRemaining, computeChange, PayableError } from "./payable";

// DATA-034 (doc 145) — helpers puros do valor devido. Decimal exato; cupom contado exatamente uma vez.
describe("computeBasePayable", () => {
  it("revenue 50, coupon 10 → 40; coupon 0 → 50; strings/Decimal aceitos", () => {
    expect(computeBasePayable({ totalRevenue: "50.00", couponDiscount: "10.00" }).toFixed(2)).toBe("40.00");
    expect(computeBasePayable({ totalRevenue: 50, couponDiscount: 0 }).toFixed(2)).toBe("50.00");
    expect(computeBasePayable({ totalRevenue: "47.95", couponDiscount: null }).toFixed(2)).toBe("47.95");
  });
  it("fail-closed: revenue < 0, coupon < 0, coupon > revenue", () => {
    expect(() => computeBasePayable({ totalRevenue: -1, couponDiscount: 0 })).toThrow(PayableError);
    expect(() => computeBasePayable({ totalRevenue: 50, couponDiscount: -1 })).toThrow(PayableError);
    expect(() => computeBasePayable({ totalRevenue: 50, couponDiscount: 60 })).toThrow(/cupom .* maior/);
  });
});

describe("computeSettlementTarget", () => {
  it("HARD: revenue 50, coupon 10, explicit 0 → base 40, target 40 (cupom uma vez); explicit 10 → 30", () => {
    const base = computeBasePayable({ totalRevenue: 50, couponDiscount: 10 });
    expect(base.toFixed(2)).toBe("40.00");
    expect(computeSettlementTarget({ basePayable: base, explicitDiscount: 0 }).toFixed(2)).toBe("40.00");
    expect(computeSettlementTarget({ basePayable: base }).toFixed(2)).toBe("40.00");
    expect(computeSettlementTarget({ basePayable: base, explicitDiscount: 10 }).toFixed(2)).toBe("30.00");
  });
  it("fail-closed: explicit < 0; explicit > base (target nunca negativo)", () => {
    expect(() => computeSettlementTarget({ basePayable: 40, explicitDiscount: -1 })).toThrow(PayableError);
    expect(() => computeSettlementTarget({ basePayable: 40, explicitDiscount: 40.01 })).toThrow(/desconto .* maior/);
    expect(computeSettlementTarget({ basePayable: 40, explicitDiscount: 40 }).toFixed(2)).toBe("0.00");
  });
});

describe("computeRemaining / computeChange", () => {
  it("remaining Decimal exato (50 − 49.99 = 0.01); histórico sobrepagado dá negativo (leitura)", () => {
    expect(computeRemaining({ basePayable: "50.00", currentPaid: "49.99" }).toFixed(2)).toBe("0.01");
    expect(computeRemaining({ basePayable: "47.95", currentPaid: "48.00" }).toFixed(2)).toBe("-0.05");
  });
  it("troco: 50 entregue sobre 33 aplicado → 17; recebido < aplicado falha fechado", () => {
    expect(computeChange({ amount: 33, receivedAmount: 50 }).toFixed(2)).toBe("17.00");
    expect(computeChange({ amount: 33, receivedAmount: 33 }).toFixed(2)).toBe("0.00");
    expect(() => computeChange({ amount: 33, receivedAmount: 20 })).toThrow(/menor que o valor do pagamento/);
  });
});
