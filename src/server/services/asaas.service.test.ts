import { describe, it, expect } from "vitest";
import { mapAsaasStatus } from "./asaas.service";

describe("mapAsaasStatus", () => {
  it("mapeia RECEIVED e RECEIVED_IN_CASH", () => {
    expect(mapAsaasStatus("RECEIVED")).toBe("RECEIVED");
    expect(mapAsaasStatus("RECEIVED_IN_CASH")).toBe("RECEIVED");
  });

  it("mapeia CONFIRMED", () => {
    expect(mapAsaasStatus("CONFIRMED")).toBe("CONFIRMED");
  });

  it("mapeia OVERDUE", () => {
    expect(mapAsaasStatus("OVERDUE")).toBe("OVERDUE");
  });

  it("agrupa REFUND_* em REFUNDED", () => {
    expect(mapAsaasStatus("REFUNDED")).toBe("REFUNDED");
    expect(mapAsaasStatus("REFUND_REQUESTED")).toBe("REFUNDED");
    expect(mapAsaasStatus("REFUND_IN_PROGRESS")).toBe("REFUNDED");
  });

  it("agrupa CHARGEBACK_*, DUNNING_* em FAILED", () => {
    expect(mapAsaasStatus("CHARGEBACK_REQUESTED")).toBe("FAILED");
    expect(mapAsaasStatus("CHARGEBACK_DISPUTE")).toBe("FAILED");
    expect(mapAsaasStatus("AWAITING_CHARGEBACK_REVERSAL")).toBe("FAILED");
    expect(mapAsaasStatus("DUNNING_REQUESTED")).toBe("FAILED");
    expect(mapAsaasStatus("DUNNING_RECEIVED")).toBe("FAILED");
  });

  it("default e PENDING/risk_analysis viram PENDING", () => {
    expect(mapAsaasStatus("PENDING")).toBe("PENDING");
    expect(mapAsaasStatus("AWAITING_RISK_ANALYSIS")).toBe("PENDING");
    expect(mapAsaasStatus("string_qualquer_desconhecida")).toBe("PENDING");
    expect(mapAsaasStatus("")).toBe("PENDING");
  });

  it("é case-insensitive", () => {
    expect(mapAsaasStatus("received")).toBe("RECEIVED");
    expect(mapAsaasStatus("Received")).toBe("RECEIVED");
  });
});

// PAY-13a (doc 156) — matriz FAIL-CLOSED do classificador de falha do provedor (allow-list de DEFINITE_NO_CREATE).
import { classifyAsaasHttpFailure } from "./asaas.service";
describe("classifyAsaasHttpFailure (fail-closed)", () => {
  const structured = { errors: [{ code: "invalid_value", description: "O valor da cobrança é inválido" }] };
  it("400 com errors[] estruturado → DEFINITE_NO_CREATE (rejeição de validação documentada, nada criado)", () => {
    expect(classifyAsaasHttpFailure(400, structured)).toEqual({ kind: "DEFINITE_NO_CREATE", code: "invalid_value" });
  });
  it("401 com errors[] (invalid_access_token, observado ao vivo no sandbox) → DEFINITE_NO_CREATE", () => {
    expect(classifyAsaasHttpFailure(401, { errors: [{ code: "invalid_access_token", description: "A chave de API fornecida é inválida" }] }).kind).toBe("DEFINITE_NO_CREATE");
  });
  it("400 SEM errors[] estruturado (corpo desconhecido/HTML/null) → AMBIGUOUS", () => {
    expect(classifyAsaasHttpFailure(400, null).kind).toBe("AMBIGUOUS");
    expect(classifyAsaasHttpFailure(400, { message: "Bad Request" }).kind).toBe("AMBIGUOUS");
    expect(classifyAsaasHttpFailure(400, { errors: [] }).kind).toBe("AMBIGUOUS");
    expect(classifyAsaasHttpFailure(400, { errors: ["texto solto"] }).kind).toBe("AMBIGUOUS");
  });
  it("403 / 404 / 409 / 422 / 429 → AMBIGUOUS mesmo com errors[] (sem garantia documentada de não-criação; 429 pode ser pós-processamento)", () => {
    for (const st of [403, 404, 409, 422, 429]) expect(classifyAsaasHttpFailure(st, structured).kind).toBe("AMBIGUOUS");
  });
  it("5xx e códigos futuros/desconhecidos → AMBIGUOUS", () => {
    for (const st of [500, 502, 503, 504, 418, 299, 0]) expect(classifyAsaasHttpFailure(st, structured).kind).toBe("AMBIGUOUS");
  });
});
