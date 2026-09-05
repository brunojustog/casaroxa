import { describe, it, expect } from "vitest";
import { deriveCapabilities, type OrderKind } from "./operational-capabilities";
import type { OperationalOrderStatus } from "./operational-order";

const cap = (status: OperationalOrderStatus, kind: OrderKind, deliveryMode: string | null = null, consistency: "OK" | "DIVERGENT" | "LEGACY" = "OK") =>
  deriveCapabilities({ status, kind, deliveryMode, consistency, role: "OPERADOR" });

describe("capabilities — início comum (encomenda e venda)", () => {
  it("RECEBIDO→CONFIRM · CONFIRMADO→START_PRODUCTION · EM_PRODUCAO→MARK_READY", () => {
    for (const k of ["orderRequest", "sale"] as const) {
      expect(cap("RECEBIDO", k).primary).toBe("CONFIRM");
      expect(cap("CONFIRMADO", k).primary).toBe("START_PRODUCTION");
      expect(cap("EM_PRODUCAO", k).primary).toBe("MARK_READY");
    }
  });
  it("terminais não oferecem ação", () => {
    for (const s of ["ENTREGUE", "CANCELADO"] as const) {
      expect(cap(s, "orderRequest").terminal).toBe(true);
      expect(cap(s, "orderRequest").actions).toEqual([]);
    }
  });
});

describe("capabilities — matriz de ENTREGA (B3.1)", () => {
  it("encomenda RETIRADA + PRONTO → COMPLETE (sem 'saiu para entrega')", () => {
    const c = cap("PRONTO", "orderRequest", "PICKUP");
    expect(c.actions).toEqual(["COMPLETE"]);
  });
  it("encomenda ENTREGA + PRONTO → START_DELIVERY (primária única; força a etapa)", () => {
    const c = cap("PRONTO", "orderRequest", "DELIVERY");
    expect(c.primary).toBe("START_DELIVERY");
    expect(c.actions).toEqual(["START_DELIVERY"]); // sem COMPLETE secundário (ponto 11)
  });
  it("encomenda ENTREGA + EM_ENTREGA → COMPLETE", () => {
    expect(cap("EM_ENTREGA", "orderRequest", "DELIVERY").primary).toBe("COMPLETE");
  });
  it("venda pura RETIRADA/ENTREGA + PRONTO → COMPLETE(primária)+START_DELIVERY (Sale não tem modo)", () => {
    const c = cap("PRONTO", "sale", null);
    expect(c.primary).toBe("COMPLETE");
    expect(c.actions).toEqual(["COMPLETE", "START_DELIVERY"]);
  });
  it("venda pura EM_ENTREGA → COMPLETE", () => {
    expect(cap("EM_ENTREGA", "sale", null).primary).toBe("COMPLETE");
  });
});

describe("capabilities — divergência", () => {
  it("DIVERGENT bloqueia ações (só abrir detalhe)", () => {
    const c = cap("EM_PRODUCAO", "orderRequest", "DELIVERY", "DIVERGENT");
    expect(c.actions).toEqual([]);
    expect(c.blockedByDivergence).toBe(true);
  });
});

describe("F1.1-UX (doc 131): consistencia != capability", () => {
  it("terminal DIVERGENTE (venda ABERTA × progress ENTREGUE): sem acoes, terminal, flag de divergencia preservado", () => {
    const c = cap("ENTREGUE", "sale", null, "DIVERGENT");
    expect(c).toEqual({ primary: null, actions: [], terminal: true, blockedByDivergence: true });
  });
  it("vinculada DIVERGENTE nao terminal (OR PRONTA × Sale CONCLUIDA): nenhuma acao (nem COMPLETE, nem reparo)", () => {
    const c = cap("PRONTO", "orderRequest", "PICKUP", "DIVERGENT");
    expect(c.actions).toEqual([]); expect(c.primary).toBeNull(); expect(c.blockedByDivergence).toBe(true); expect(c.terminal).toBe(false);
  });
});
