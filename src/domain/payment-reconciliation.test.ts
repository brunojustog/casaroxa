import { describe, it, expect } from "vitest";
import { isOverpayment, isValidTypeAnchor, defaultRequiredAction, isManualUnverifiableMethod } from "./payment-reconciliation";

describe("payment-reconciliation — overpayment (doc 182 §13)", () => {
  it("diferença ≥ R$0,01 é overpayment (100.00 vs 100.01)", () => {
    expect(isOverpayment("100.01", "100.00")).toBe(true);
    expect(isOverpayment(100.01, 100)).toBe(true);
  });
  it("igual ou abaixo NÃO é overpayment", () => {
    expect(isOverpayment("100.00", "100.00")).toBe(false);
    expect(isOverpayment("99.99", "100.00")).toBe(false);
    expect(isOverpayment("100.009", "100.00")).toBe(false); // < 0.01
  });
});

describe("payment-reconciliation — contrato type↔anchor (doc 182 §7)", () => {
  it("pares válidos", () => {
    expect(isValidTypeAnchor("CANCELLED_SALE_WITH_RECEIPT", "CANCELLATION_SNAPSHOT")).toBe(true);
    expect(isValidTypeAnchor("CANCELLED_SALE_WITH_RECEIPT", "ONLINE_PAYMENT")).toBe(true);
    expect(isValidTypeAnchor("PROVIDER_AMOUNT_MISMATCH", "ONLINE_PAYMENT")).toBe(true);
    expect(isValidTypeAnchor("MANUAL_RECEIPT_UNVERIFIED", "SALE_PAYMENT")).toBe(true);
    expect(isValidTypeAnchor("OVERPAYMENT", "SALE_PAYMENT")).toBe(true);
  });
  it("pares inválidos", () => {
    expect(isValidTypeAnchor("MANUAL_RECEIPT_UNVERIFIED", "ONLINE_PAYMENT")).toBe(false);
    expect(isValidTypeAnchor("PROVIDER_AMOUNT_MISMATCH", "SALE_PAYMENT")).toBe(false);
    expect(isValidTypeAnchor("CANCELLED_SALE_WITH_RECEIPT", "SALE_PAYMENT")).toBe(false);
  });
});

describe("payment-reconciliation — requiredAction e método manual", () => {
  it("defaultRequiredAction nunca é REFUND (v1)", () => {
    expect(defaultRequiredAction("MANUAL_RECEIPT_UNVERIFIED")).toBe("VERIFY_EVIDENCE");
    expect(defaultRequiredAction("CANCELLED_SALE_WITH_RECEIPT")).toBe("DECIDE_DISPOSITION");
    expect(defaultRequiredAction("OVERPAYMENT")).toBe("DECIDE_DISPOSITION");
    expect(defaultRequiredAction("PROVIDER_AMOUNT_MISMATCH")).toBe("REVIEW");
  });
  it("só PIX é manual não-verificável", () => {
    expect(isManualUnverifiableMethod("PIX")).toBe(true);
    expect(isManualUnverifiableMethod("CARTAO_CREDITO")).toBe(false);
    expect(isManualUnverifiableMethod("DINHEIRO")).toBe(false);
  });
});
