import { describe, it, expect } from "vitest";
import { kdsColumnForOperationalStatus, projectKdsRow, type KdsSourceRow } from "./kds";

// UX-KDS-02b (doc 140) — o card do KDS é decidido pelo servidor: venda pura pela `progress`, vinculada pelo
// OperationalOrder (OrderRequest.status é a fonte). Nenhum card oferece botão que o servidor sempre negaria.
const base = (d: Partial<KdsSourceRow> = {}): KdsSourceRow => ({
  id: "s1", status: "ABERTA", progress: "NOVO", openedInPdv: false, onlinePaymentStatus: null, orderRequest: null, ...d,
});
const linked = (orStatus: string, d: Partial<KdsSourceRow> = {}, deliveryMode = "PICKUP") =>
  base({ orderRequest: { id: "or1", status: orStatus, deliveryMode }, ...d });

describe("kdsColumnForOperationalStatus", () => {
  it("mapeia os 5 estados ativos e nega coluna aos terminais", () => {
    expect(kdsColumnForOperationalStatus("RECEBIDO")).toBe("NOVO");
    expect(kdsColumnForOperationalStatus("CONFIRMADO")).toBe("CONFIRMADO");
    expect(kdsColumnForOperationalStatus("EM_PRODUCAO")).toBe("PREPARANDO");
    expect(kdsColumnForOperationalStatus("PRONTO")).toBe("PRONTO");
    expect(kdsColumnForOperationalStatus("EM_ENTREGA")).toBe("SAIU_ENTREGA");
    expect(kdsColumnForOperationalStatus("ENTREGUE")).toBeNull();
    expect(kdsColumnForOperationalStatus("CANCELADO")).toBeNull();
  });
});

describe("projectKdsRow — venda pura (progress é o eixo; ação = próxima etapa via setSaleProgress)", () => {
  it("ABERTA: coluna = progress, nextProgress = etapa seguinte, sem ação de orquestrador", () => {
    const r = projectKdsRow(base({ progress: "PREPARANDO" }), "OPERADOR");
    expect(r).toMatchObject({ column: "PREPARANDO", linked: false, canonicalId: "sale:s1", action: null, nextProgress: "PRONTO", consistency: "OK" });
    expect(projectKdsRow(base({ progress: "SAIU_ENTREGA" }), "OPERADOR").nextProgress).toBe("ENTREGUE");
  });
  it("SITE pago online CONCLUIDA + NOVO: pendência conhecida → coluna NOVO, OK, ação normal", () => {
    const r = projectKdsRow(base({ status: "CONCLUIDA", onlinePaymentStatus: "RECEIVED" }), "OPERADOR");
    expect(r).toMatchObject({ column: "NOVO", nextProgress: "CONFIRMADO", consistency: "OK", divergence: null });
  });
  it("manual CONCLUIDA + PRONTO (ambígua): fica na coluna, marcada em revisão, MAS mantém a etapa (registrar a entrega É a resolução; sem efeito econômico)", () => {
    const r = projectKdsRow(base({ status: "CONCLUIDA", progress: "PRONTO" }), "OPERADOR");
    expect(r.column).toBe("PRONTO");
    expect(r.consistency).toBe("DIVERGENT");
    expect(r.divergence?.kind).toBe("SALE_CONCLUDED_FULFILLMENT_UNRECORDED");
    expect(r.nextProgress).toBe("SAIU_ENTREGA");
    expect(r.action).toBeNull();
  });
  it("outras divergências (ABERTA × ENTREGUE) → sem coluna e sem ação", () => {
    const r = projectKdsRow(base({ progress: "ENTREGUE" }), "OPERADOR");
    expect(r.column).toBeNull(); expect(r.nextProgress).toBeNull();
  });
});

describe("projectKdsRow — vinculada (OrderRequest.status é a fonte; ação canônica via orquestrador)", () => {
  it("coluna derivada da encomenda, NÃO da Sale.progress: OR EM_PRODUCAO + Sale NOVO → PREPARANDO/MARK_READY", () => {
    const r = projectKdsRow(linked("EM_PRODUCAO", { progress: "NOVO" }), "OPERADOR");
    expect(r).toMatchObject({ column: "PREPARANDO", linked: true, canonicalId: "orderRequest:or1", action: "MARK_READY", nextProgress: null, consistency: "OK" });
  });
  it("OR APROVADA → CONFIRMADO/START_PRODUCTION; OR PENDENTE → NOVO/CONFIRM", () => {
    expect(projectKdsRow(linked("APROVADA"), "OPERADOR")).toMatchObject({ column: "CONFIRMADO", action: "START_PRODUCTION" });
    expect(projectKdsRow(linked("PENDENTE"), "ADMIN")).toMatchObject({ column: "NOVO", action: "CONFIRM" });
  });
  it("OR PRONTA: retirada → PRONTO/COMPLETE (via lifecycle da encomenda, DATA-018); entrega → PRONTO/START_DELIVERY (bridge B3.1)", () => {
    expect(projectKdsRow(linked("PRONTA", {}, "PICKUP"), "OPERADOR")).toMatchObject({ column: "PRONTO", action: "COMPLETE" });
    expect(projectKdsRow(linked("PRONTA", {}, "DELIVERY"), "OPERADOR")).toMatchObject({ column: "PRONTO", action: "START_DELIVERY" });
  });
  it("bridge: OR PRONTA + Sale SAIU_ENTREGA → SAIU_ENTREGA/COMPLETE", () => {
    expect(projectKdsRow(linked("PRONTA", { progress: "SAIU_ENTREGA" }, "DELIVERY"), "OPERADOR")).toMatchObject({ column: "SAIU_ENTREGA", action: "COMPLETE", consistency: "OK" });
  });
  it("nunca oferece a ação de venda pura (setSaleProgress ENTREGUE seria negada pelo guard F1.2): nextProgress sempre null em vinculada", () => {
    for (const st of ["PENDENTE", "APROVADA", "EM_PRODUCAO", "PRONTA"]) {
      expect(projectKdsRow(linked(st, { progress: "SAIU_ENTREGA" }), "OPERADOR").nextProgress, st).toBeNull();
    }
  });
  it("divergente (OR PRONTA + Sale CONCLUIDA, R2): coluna pela encomenda, revisão, SEM ação", () => {
    const r = projectKdsRow(linked("PRONTA", { status: "CONCLUIDA" }), "ADMIN");
    expect(r.column).toBe("PRONTO"); expect(r.consistency).toBe("DIVERGENT"); expect(r.action).toBeNull(); expect(r.nextProgress).toBeNull();
  });
  it("encomenda terminal → sem coluna (não pertence ao painel)", () => {
    expect(projectKdsRow(linked("ENTREGUE", { status: "CONCLUIDA" }), "OPERADOR").column).toBeNull();
    expect(projectKdsRow(linked("CANCELADA"), "OPERADOR").column).toBeNull();
  });
});
