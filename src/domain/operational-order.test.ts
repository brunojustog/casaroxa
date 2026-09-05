import { describe, it, expect } from "vitest";
import {
  canonicalId, parseCanonicalId, deriveOrigin, deriveOperationalStatus,
  deriveOperationalPayment, deriveFulfillmentAt,
} from "./operational-order";

describe("canonical identity", () => {
  it("OrderRequest é canônico quando existe (namespaced)", () => {
    expect(canonicalId({ orderRequestId: "abc", saleId: "xyz" })).toBe("orderRequest:abc");
    expect(canonicalId({ orderRequestId: null, saleId: "xyz" })).toBe("sale:xyz");
    expect(() => canonicalId({ orderRequestId: null, saleId: null })).toThrow();
  });
  it("parse round-trip", () => {
    expect(parseCanonicalId("orderRequest:abc")).toEqual({ kind: "orderRequest", id: "abc" });
    expect(parseCanonicalId("sale:xyz")).toEqual({ kind: "sale", id: "xyz" });
    expect(() => parseCanonicalId("customer:1")).toThrow();
  });
});

describe("deriveOrigin (precedência, nunca por notes)", () => {
  it("ENCOMENDA vence mesmo com sale source OUTRO", () => {
    expect(deriveOrigin({ hasOrderRequest: true, salesEventId: null, saleSource: "OUTRO", openedInPdv: false })).toBe("ENCOMENDA");
  });
  it("PRE_VENDA quando salesEventId (mesmo source SITE)", () => {
    expect(deriveOrigin({ hasOrderRequest: false, salesEventId: "ev1", saleSource: "SITE", openedInPdv: false })).toBe("PRE_VENDA");
  });
  it("PDV vs BALCAO por openedInPdv (source LOJA)", () => {
    expect(deriveOrigin({ hasOrderRequest: false, salesEventId: null, saleSource: "LOJA", openedInPdv: true })).toBe("PDV");
    expect(deriveOrigin({ hasOrderRequest: false, salesEventId: null, saleSource: "LOJA", openedInPdv: false })).toBe("BALCAO");
  });
  it("SITE e OUTRO", () => {
    expect(deriveOrigin({ hasOrderRequest: false, salesEventId: null, saleSource: "SITE", openedInPdv: false })).toBe("SITE");
    expect(deriveOrigin({ hasOrderRequest: false, salesEventId: null, saleSource: "IFOOD", openedInPdv: false })).toBe("OUTRO");
    expect(deriveOrigin({ hasOrderRequest: false, salesEventId: null, saleSource: null, openedInPdv: false })).toBe("OUTRO");
  });
});

describe("deriveOperationalStatus (+ consistency)", () => {
  const S = deriveOperationalStatus;
  it("encomenda: OR mapeado; sale progress em dia → OK", () => {
    expect(S({ orderRequestStatus: "PENDENTE", saleStatus: null, saleProgress: null })).toEqual({ status: "RECEBIDO", consistency: "OK" });
    expect(S({ orderRequestStatus: "EM_PRODUCAO", saleStatus: "ABERTA", saleProgress: "PREPARANDO" })).toEqual({ status: "EM_PRODUCAO", consistency: "OK" });
    expect(S({ orderRequestStatus: "ENTREGUE", saleStatus: "CONCLUIDA", saleProgress: "ENTREGUE" })).toEqual({ status: "ENTREGUE", consistency: "OK" });
  });
  it("DIVERGENTE: OR PRONTA + Sale PREPARANDO (OR é autoridade, divergência sinalizada)", () => {
    expect(S({ orderRequestStatus: "PRONTA", saleStatus: "ABERTA", saleProgress: "PREPARANDO" })).toEqual({ status: "PRONTO", consistency: "DIVERGENT" });
  });
  it("DIVERGENTE: OR APROVADA + Sale progress PRONTO", () => {
    expect(S({ orderRequestStatus: "APROVADA", saleStatus: "ABERTA", saleProgress: "PRONTO" })).toEqual({ status: "CONFIRMADO", consistency: "DIVERGENT" });
  });
  it("DIVERGENTE: OR ENTREGUE + Sale ABERTA (progress NOVO)", () => {
    expect(S({ orderRequestStatus: "ENTREGUE", saleStatus: "ABERTA", saleProgress: "NOVO" })).toEqual({ status: "ENTREGUE", consistency: "DIVERGENT" });
  });
  it("cancelamento vence em qualquer objeto", () => {
    expect(S({ orderRequestStatus: "CANCELADA", saleStatus: "ABERTA", saleProgress: "NOVO" }).status).toBe("CANCELADO");
    expect(S({ orderRequestStatus: "RECUSADA", saleStatus: null, saleProgress: null }).status).toBe("CANCELADO");
    expect(S({ orderRequestStatus: null, saleStatus: "CANCELADA", saleProgress: "NOVO" }).status).toBe("CANCELADO");
  });
  it("cancelamento divergente: Sale CANCELADA mas OR ENTREGUE", () => {
    expect(S({ orderRequestStatus: "ENTREGUE", saleStatus: "CANCELADA", saleProgress: "ENTREGUE" })).toEqual({ status: "CANCELADO", consistency: "DIVERGENT" });
  });
  it("Sale pura: CONCLUIDA→ENTREGUE; ABERTA→progress", () => {
    expect(S({ orderRequestStatus: null, saleStatus: "CONCLUIDA", saleProgress: "NOVO" })).toEqual({ status: "ENTREGUE", consistency: "OK" });
    expect(S({ orderRequestStatus: null, saleStatus: "ABERTA", saleProgress: "PREPARANDO" })).toEqual({ status: "EM_PRODUCAO", consistency: "OK" });
    expect(S({ orderRequestStatus: null, saleStatus: "ABERTA", saleProgress: "SAIU_ENTREGA" })).toEqual({ status: "EM_ENTREGA", consistency: "OK" });
  });
});

describe("deriveOperationalPayment (Decimal exato)", () => {
  const P = deriveOperationalPayment;
  const base = { onlineStatus: null, isPreVenda: false, isPickupNoDeposit: false };
  it("zero → PENDENTE; zero + pré-venda/pickup-sem-sinal → NA_RETIRADA", () => {
    expect(P({ ...base, totalRevenue: "50.00", totalPaid: "0" })).toBe("PENDENTE");
    expect(P({ ...base, totalRevenue: "50.00", totalPaid: "0", isPreVenda: true })).toBe("NA_RETIRADA");
    expect(P({ ...base, totalRevenue: "50.00", totalPaid: "0", isPickupNoDeposit: true })).toBe("NA_RETIRADA");
  });
  it("parcial vs total (exato, sem float)", () => {
    expect(P({ ...base, totalRevenue: "50.00", totalPaid: "49.99" })).toBe("PARCIAL");
    expect(P({ ...base, totalRevenue: "50.00", totalPaid: "50.00" })).toBe("PAGO");
    expect(P({ ...base, totalRevenue: "50.00", totalPaid: "60.00" })).toBe("PAGO"); // múltiplos pagamentos somados no cache
  });
  it("online: RECEIVED/CONFIRMED→PAGO, REFUNDED→REFUND, CANCELLED→CANCELADO", () => {
    expect(P({ ...base, totalRevenue: "50.00", totalPaid: "0", onlineStatus: "RECEIVED" })).toBe("PAGO");
    expect(P({ ...base, totalRevenue: "50.00", totalPaid: "0", onlineStatus: "CONFIRMED" })).toBe("PAGO");
    expect(P({ ...base, totalRevenue: "50.00", totalPaid: "50.00", onlineStatus: "REFUNDED" })).toBe("REFUND");
    expect(P({ ...base, totalRevenue: "50.00", totalPaid: "0", onlineStatus: "CANCELLED" })).toBe("CANCELADO");
  });
});

describe("deriveFulfillmentAt (precedência de fonte)", () => {
  const d1 = new Date("2026-03-20T14:00:00Z"), d2 = new Date("2026-03-21T14:00:00Z"), d3 = new Date("2026-03-22T00:00:00Z");
  it("requestedFor > janela > eventDate > null", () => {
    expect(deriveFulfillmentAt({ orderRequestRequestedFor: d1, salesEventWindowStartsAt: d2, salesEventDate: d3 })).toEqual({ at: d1, source: "orderRequest.requestedFor" });
    expect(deriveFulfillmentAt({ orderRequestRequestedFor: null, salesEventWindowStartsAt: d2, salesEventDate: d3 })).toEqual({ at: d2, source: "salesEventWindow.startsAt" });
    expect(deriveFulfillmentAt({ orderRequestRequestedFor: null, salesEventWindowStartsAt: null, salesEventDate: d3 })).toEqual({ at: d3, source: "salesEvent.eventDate" });
    expect(deriveFulfillmentAt({ orderRequestRequestedFor: null, salesEventWindowStartsAt: null, salesEventDate: null })).toEqual({ at: null, source: "none" });
  });
});
