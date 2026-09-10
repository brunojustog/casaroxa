import { describe, it, expect, afterEach } from "vitest";
import {
  isNonTerminalOperationState,
  isTerminalOperationState,
  isUpdateValueFeatureEnabled,
  isUpdateValueMutationAllowed,
  isProviderValueUpdatable,
  resolveMonotonicStatus,
  normalizeProviderFact,
  classifyUpdatePutFailure,
  NON_TERMINAL_OPERATION_STATES,
} from "./payment-operation";

const mapStatus = (s: string) => s.toUpperCase() as never;

describe("payment-operation — classificação de estados (doc 172 §6)", () => {
  it("não-terminais: CLAIMED, PROVIDER_CALL_AUTHORIZED, FINALIZATION_PENDING, RECONCILE_REQUIRED", () => {
    for (const s of NON_TERMINAL_OPERATION_STATES) {
      expect(isNonTerminalOperationState(s)).toBe(true);
      expect(isTerminalOperationState(s)).toBe(false);
    }
    expect(NON_TERMINAL_OPERATION_STATES).toHaveLength(4);
  });
  it("terminais: COMPLETED, FAILED_DEFINITE", () => {
    expect(isTerminalOperationState("COMPLETED")).toBe(true);
    expect(isTerminalOperationState("FAILED_DEFINITE")).toBe(true);
    expect(isNonTerminalOperationState("COMPLETED")).toBe(false);
  });
});

describe("payment-operation — feature flag dedicado (doc 172 §1, GO §10)", () => {
  const orig = process.env.PAYMENT_UPDATE_VALUE_ENABLED;
  afterEach(() => {
    if (orig === undefined) delete process.env.PAYMENT_UPDATE_VALUE_ENABLED;
    else process.env.PAYMENT_UPDATE_VALUE_ENABLED = orig;
  });
  it("só o literal 'true' habilita", () => {
    process.env.PAYMENT_UPDATE_VALUE_ENABLED = "true";
    expect(isUpdateValueFeatureEnabled()).toBe(true);
  });
  it("ausente → desabilitado", () => {
    delete process.env.PAYMENT_UPDATE_VALUE_ENABLED;
    expect(isUpdateValueFeatureEnabled()).toBe(false);
  });
  it("qualquer outro valor → desabilitado", () => {
    for (const v of ["TRUE", "1", "yes", "", "false", " true "]) {
      process.env.PAYMENT_UPDATE_VALUE_ENABLED = v;
      expect(isUpdateValueFeatureEnabled()).toBe(false);
    }
  });
});

describe("payment-operation — gate composto (doc 172 §2, GO §11)", () => {
  const orig = process.env.PAYMENT_UPDATE_VALUE_ENABLED;
  afterEach(() => {
    if (orig === undefined) delete process.env.PAYMENT_UPDATE_VALUE_ENABLED;
    else process.env.PAYMENT_UPDATE_VALUE_ENABLED = orig;
  });
  it("exige global E feature", () => {
    process.env.PAYMENT_UPDATE_VALUE_ENABLED = "true";
    expect(isUpdateValueMutationAllowed({ asaasEnabled: true })).toBe(true);
    expect(isUpdateValueMutationAllowed({ asaasEnabled: false })).toBe(false); // global off
    process.env.PAYMENT_UPDATE_VALUE_ENABLED = "false";
    expect(isUpdateValueMutationAllowed({ asaasEnabled: true })).toBe(false); // feature off
    expect(isUpdateValueMutationAllowed(null)).toBe(false);
  });
});

describe("payment-operation — elegibilidade de status", () => {
  it("PUT de valor só em PENDING/OVERDUE", () => {
    expect(isProviderValueUpdatable("PENDING")).toBe(true);
    expect(isProviderValueUpdatable("OVERDUE")).toBe(true);
    for (const s of ["RECEIVED", "CONFIRMED", "REFUNDED", "CANCELLED", "FAILED", "WHATEVER"]) {
      expect(isProviderValueUpdatable(s)).toBe(false);
    }
  });
});

describe("payment-operation — monotonicidade (doc 172 §8, GO §20)", () => {
  it("nunca rebaixa RECEIVED/CONFIRMED para OPEN", () => {
    expect(resolveMonotonicStatus("RECEIVED", "PENDING")).toEqual({ status: "RECEIVED", regressed: true });
    expect(resolveMonotonicStatus("RECEIVED", "OVERDUE")).toEqual({ status: "RECEIVED", regressed: true });
    expect(resolveMonotonicStatus("CONFIRMED", "PENDING")).toEqual({ status: "CONFIRMED", regressed: true });
  });
  it("nunca apaga REFUNDED por fato antigo (OPEN/SETTLED)", () => {
    expect(resolveMonotonicStatus("REFUNDED", "PENDING")).toEqual({ status: "REFUNDED", regressed: true });
    expect(resolveMonotonicStatus("REFUNDED", "RECEIVED")).toEqual({ status: "REFUNDED", regressed: true });
  });
  it("upgrade legítimo OPEN → SETTLED permitido", () => {
    expect(resolveMonotonicStatus("PENDING", "RECEIVED")).toEqual({ status: "RECEIVED", regressed: false });
    expect(resolveMonotonicStatus("OVERDUE", "CONFIRMED")).toEqual({ status: "CONFIRMED", regressed: false });
  });
  it("lateral entre OPEN (PENDING↔OVERDUE) permitido", () => {
    expect(resolveMonotonicStatus("PENDING", "OVERDUE")).toEqual({ status: "OVERDUE", regressed: false });
    expect(resolveMonotonicStatus("OVERDUE", "PENDING")).toEqual({ status: "PENDING", regressed: false });
  });
  it("igual = no-op", () => {
    expect(resolveMonotonicStatus("RECEIVED", "RECEIVED")).toEqual({ status: "RECEIVED", regressed: false });
  });
});

describe("payment-operation — normalização de fato (doc 172 §9)", () => {
  it("traduz status e Decimaliza value; value ausente = null", () => {
    const a = normalizeProviderFact({ status: "pending", value: 70.5 }, mapStatus);
    expect(a.status).toBe("PENDING");
    expect(a.value?.toFixed(2)).toBe("70.50");
    expect(a.rawStatus).toBe("pending");
    const b = normalizeProviderFact({ status: "RECEIVED", value: null }, mapStatus);
    expect(b.value).toBeNull();
  });
});

describe("payment-operation — classificação conservadora do PUT (doc 172 §13, GO §27/§28)", () => {
  it("PUT enviado + falha ⇒ RECONCILE_REQUIRED (nunca definitivo sem contrato)", () => {
    expect(classifyUpdatePutFailure(true)).toBe("RECONCILE_REQUIRED");
  });
  it("falha ANTES de enviar ⇒ FAILED_DEFINITE (mutação impossível)", () => {
    expect(classifyUpdatePutFailure(false)).toBe("FAILED_DEFINITE");
  });
});
