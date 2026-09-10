import { describe, it, expect } from "vitest";
import { computeBasePayable, computeSettlementTarget, computeRemaining, computeChange, PayableError, classifyCancelledReceipt, isStalePayableCharge } from "./payable";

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

// PAY-13 (doc 149) — classificador puro do contrato de auto-quitação segura. Decimal exato, sem tolerância.
import { classifyOnlineChargeAmounts } from "./payable";
describe("classifyOnlineChargeAmounts", () => {
  it("matched: local = payable (= evento quando presente) → null", () => {
    expect(classifyOnlineChargeAmounts({ localChargeAmount: "100.00", currentPayable: 100, providerEventAmount: 100 })).toBeNull();
    expect(classifyOnlineChargeAmounts({ localChargeAmount: "100.00", currentPayable: "100" })).toBeNull();
    expect(classifyOnlineChargeAmounts({ localChargeAmount: "100.00", currentPayable: "100", providerEventAmount: null })).toBeNull();
  });
  it("STALE_HIGH / STALE_LOW pelo local × payable; evento igual ao local não altera", () => {
    expect(classifyOnlineChargeAmounts({ localChargeAmount: 100, currentPayable: 70, providerEventAmount: 100 })?.type).toBe("STALE_HIGH");
    expect(classifyOnlineChargeAmounts({ localChargeAmount: 100, currentPayable: 130 })?.type).toBe("STALE_LOW");
    expect(classifyOnlineChargeAmounts({ localChargeAmount: "100.00", currentPayable: "99.99" })?.type).toBe("STALE_HIGH");
  });
  it("PROVIDER_AMOUNT_MISMATCH quando evento ≠ local, com precedência sobre stale", () => {
    expect(classifyOnlineChargeAmounts({ localChargeAmount: 100, currentPayable: 100, providerEventAmount: 90 })?.type).toBe("PROVIDER_AMOUNT_MISMATCH");
    expect(classifyOnlineChargeAmounts({ localChargeAmount: 100, currentPayable: 100, providerEventAmount: 110 })?.type).toBe("PROVIDER_AMOUNT_MISMATCH");
    const m = classifyOnlineChargeAmounts({ localChargeAmount: 100, currentPayable: 70, providerEventAmount: 90 });
    expect(m?.type).toBe("PROVIDER_AMOUNT_MISMATCH");
    expect(m?.providerEventAmount?.toFixed(2)).toBe("90.00"); expect(m?.currentPayable.toFixed(2)).toBe("70.00");
  });
});

// PAY-12 (doc 163) — exceção derivada "venda cancelada com recebimento não reconciliado".
describe("classifyCancelledReceipt", () => {
  it("venda viva (ABERTA/CONCLUIDA) nunca é exceção, mesmo paga", () => {
    for (const st of ["ABERTA", "CONCLUIDA", "NOVO"]) {
      const r = classifyCancelledReceipt({ saleStatus: st, totalPaid: 100, onlinePaymentStatus: "RECEIVED" });
      expect(r.flagged).toBe(false);
      expect(r.reasons).toEqual([]);
    }
  });
  it("CANCELADA + SalePayment local (cartão/dinheiro/PIX manual) → exceção LOCAL_PAYMENT", () => {
    const r = classifyCancelledReceipt({ saleStatus: "CANCELADA", totalPaid: 79.9, onlinePaymentStatus: null });
    expect(r.flagged).toBe(true);
    expect(r.reasons).toEqual(["LOCAL_PAYMENT"]);
    expect(r.localPaid.toFixed(2)).toBe("79.90");
    expect(r.onlineReceived).toBe(false);
  });
  it("CANCELADA + OnlinePayment RECEIVED (sem SalePayment) → exceção ONLINE_RECEIVED", () => {
    const r = classifyCancelledReceipt({ saleStatus: "CANCELADA", totalPaid: 0, onlinePaymentStatus: "RECEIVED" });
    expect(r.flagged).toBe(true);
    expect(r.reasons).toEqual(["ONLINE_RECEIVED"]);
  });
  it("CANCELADA + OnlinePayment CONFIRMED → exceção", () => {
    expect(classifyCancelledReceipt({ saleStatus: "CANCELADA", totalPaid: 0, onlinePaymentStatus: "CONFIRMED" }).flagged).toBe(true);
  });
  it("CANCELADA + ambos (local + online) → duas razões", () => {
    const r = classifyCancelledReceipt({ saleStatus: "CANCELADA", totalPaid: 10, onlinePaymentStatus: "RECEIVED" });
    expect(r.reasons).toEqual(["LOCAL_PAYMENT", "ONLINE_RECEIVED"]);
  });
  it("CANCELADA + PENDING → NÃO é recebimento (PAY-13b/PAY-10)", () => {
    const r = classifyCancelledReceipt({ saleStatus: "CANCELADA", totalPaid: 0, onlinePaymentStatus: "PENDING" });
    expect(r.flagged).toBe(false);
  });
  it("CANCELADA + OVERDUE → NÃO é recebimento", () => {
    expect(classifyCancelledReceipt({ saleStatus: "CANCELADA", totalPaid: 0, onlinePaymentStatus: "OVERDUE" }).flagged).toBe(false);
  });
  it("CANCELADA + REFUNDED (sem SalePayment) → NÃO marca como recebimento não reconciliado", () => {
    const r = classifyCancelledReceipt({ saleStatus: "CANCELADA", totalPaid: 0, onlinePaymentStatus: "REFUNDED" });
    expect(r.flagged).toBe(false);
    expect(r.onlineReceived).toBe(false);
  });
  it("CANCELADA + CANCELLED/FAILED no provedor (sem local) → não é exceção", () => {
    expect(classifyCancelledReceipt({ saleStatus: "CANCELADA", totalPaid: 0, onlinePaymentStatus: "CANCELLED" }).flagged).toBe(false);
    expect(classifyCancelledReceipt({ saleStatus: "CANCELADA", totalPaid: 0, onlinePaymentStatus: "FAILED" }).flagged).toBe(false);
  });
  it("CANCELADA + REFUNDED mas com SalePayment local > 0 → ainda exceção pelo recebimento local", () => {
    const r = classifyCancelledReceipt({ saleStatus: "CANCELADA", totalPaid: 10, onlinePaymentStatus: "REFUNDED" });
    expect(r.flagged).toBe(true);
    expect(r.reasons).toEqual(["LOCAL_PAYMENT"]);
  });
  it("CANCELADA sem qualquer recebimento → não é exceção", () => {
    expect(classifyCancelledReceipt({ saleStatus: "CANCELADA", totalPaid: 0, onlinePaymentStatus: null }).flagged).toBe(false);
  });
});


// PAY-13b1a (doc 168) — cobrança obsoleta ainda pagavel (PENDING/OVERDUE) bloqueada; recebido/terminal fora.
describe("isStalePayableCharge", () => {
  const base = { initiationState: "ACTIVE", value: 100, currentPayable: 70 };
  it("PENDING stale (high/low) → true", () => {
    expect(isStalePayableCharge({ ...base, providerStatus: "PENDING" })).toBe(true);
    expect(isStalePayableCharge({ ...base, providerStatus: "PENDING", value: 100, currentPayable: 130 })).toBe(true);
  });
  it("OVERDUE stale (high/low) → true (mesmo cuidado da PENDING)", () => {
    expect(isStalePayableCharge({ ...base, providerStatus: "OVERDUE" })).toBe(true);
    expect(isStalePayableCharge({ ...base, providerStatus: "OVERDUE", value: 100, currentPayable: 130 })).toBe(true);
  });
  it("PENDING/OVERDUE com value == payable → false (não é stale)", () => {
    expect(isStalePayableCharge({ initiationState: "ACTIVE", providerStatus: "PENDING", value: 70, currentPayable: 70 })).toBe(false);
    expect(isStalePayableCharge({ initiationState: "ACTIVE", providerStatus: "OVERDUE", value: 70, currentPayable: 70 })).toBe(false);
  });
  it("RECEIVED/CONFIRMED nunca são stale-payable (vão para PAY-13/PAY-12)", () => {
    expect(isStalePayableCharge({ ...base, providerStatus: "RECEIVED" })).toBe(false);
    expect(isStalePayableCharge({ ...base, providerStatus: "CONFIRMED" })).toBe(false);
  });
  it("REFUNDED/CANCELLED/FAILED não são pagáveis → false", () => {
    for (const st of ["REFUNDED", "CANCELLED", "FAILED"]) expect(isStalePayableCharge({ ...base, providerStatus: st })).toBe(false);
  });
  it("initiationState != ACTIVE → false (claim/reconcile não é cobrança corrente exposível)", () => {
    for (const ist of ["CLAIMED", "RECONCILE_REQUIRED", "FAILED_BEFORE_CREATE"]) expect(isStalePayableCharge({ initiationState: ist, providerStatus: "PENDING", value: 100, currentPayable: 70 })).toBe(false);
  });
  it("Decimal exato: 99.99 vs 100.00 → stale (sem tolerância)", () => {
    expect(isStalePayableCharge({ initiationState: "ACTIVE", providerStatus: "OVERDUE", value: "99.99", currentPayable: "100.00" })).toBe(true);
  });
});
