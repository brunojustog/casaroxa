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

describe("deriveOperationalStatus (+ consistency + divergence) — F1.1-UX (doc 131)", () => {
  const S = deriveOperationalStatus;
  const okk = (status: string, consistency = "OK") => ({ status, consistency, divergence: null });
  it("encomenda: OR é a autoridade; tracking da Sale em dia ou atrasado → OK", () => {
    expect(S({ orderRequestStatus: "PENDENTE", saleStatus: null, saleProgress: null })).toEqual(okk("RECEBIDO"));
    expect(S({ orderRequestStatus: "APROVADA", saleStatus: "ABERTA", saleProgress: "NOVO" })).toEqual(okk("CONFIRMADO"));
    expect(S({ orderRequestStatus: "EM_PRODUCAO", saleStatus: "ABERTA", saleProgress: "PREPARANDO" })).toEqual(okk("EM_PRODUCAO"));
    expect(S({ orderRequestStatus: "PRONTA", saleStatus: "ABERTA", saleProgress: "NOVO" })).toEqual(okk("PRONTO"));
    expect(S({ orderRequestStatus: "ENTREGUE", saleStatus: "CONCLUIDA", saleProgress: "ENTREGUE" })).toEqual(okk("ENTREGUE"));
  });
  it("PROGRESS_MAP NAO e invariante de igualdade em vinculadas: OR PRONTA + Sale PREPARANDO / OR APROVADA + Sale PRONTO → OK (tracking secundario)", () => {
    expect(S({ orderRequestStatus: "PRONTA", saleStatus: "ABERTA", saleProgress: "PREPARANDO" })).toEqual(okk("PRONTO"));
    expect(S({ orderRequestStatus: "APROVADA", saleStatus: "ABERTA", saleProgress: "PRONTO" })).toEqual(okk("CONFIRMADO"));
  });
  it("vinculada terminal canonica: OR ENTREGUE + Sale CONCLUIDA com progress NOVO → OK (conclusao canonica nao toca progress; A07 pos-reconciliacao)", () => {
    expect(S({ orderRequestStatus: "ENTREGUE", saleStatus: "CONCLUIDA", saleProgress: "NOVO" })).toEqual(okk("ENTREGUE"));
  });
  it("bridge B3.1: OR PRONTA + Sale SAIU_ENTREGA → EM_ENTREGA OK", () => {
    expect(S({ orderRequestStatus: "PRONTA", saleStatus: "ABERTA", saleProgress: "SAIU_ENTREGA" })).toEqual(okk("EM_ENTREGA"));
  });
  it("DIVERGENTE: OR ENTREGUE + Sale ABERTA (DATA-018 historico) → diagnostico humano, sem reparo", () => {
    const r = S({ orderRequestStatus: "ENTREGUE", saleStatus: "ABERTA", saleProgress: "NOVO" });
    expect(r.status).toBe("ENTREGUE"); expect(r.consistency).toBe("DIVERGENT");
    expect(r.divergence).toMatchObject({ kind: "ORDER_DELIVERED_SALE_OPEN", reviewRequired: true, autoRepair: false });
    expect(r.divergence!.message).toMatch(/revisão manual/i); expect(r.divergence!.message).not.toMatch(/ABERTA|PROGRESS_MAP|enum/);
  });
  it("DIVERGENTE: OR nao terminal + Sale CONCLUIDA (materializacao DATA-032 / R2 historicos) → status = OR, revisao manual", () => {
    for (const or of ["APROVADA", "EM_PRODUCAO", "PRONTA"]) {
      const r = S({ orderRequestStatus: or, saleStatus: "CONCLUIDA", saleProgress: "NOVO" });
      expect(r.consistency).toBe("DIVERGENT");
      expect(r.divergence?.kind).toBe("SALE_CONCLUDED_ORDER_OPEN");
      expect(r.divergence?.autoRepair).toBe(false);
    }
    expect(S({ orderRequestStatus: "PRONTA", saleStatus: "CONCLUIDA", saleProgress: "NOVO" }).status).toBe("PRONTO");
  });
  it("DIVERGENTE: OR nao terminal + Sale ABERTA com progress ENTREGUE", () => {
    const r = S({ orderRequestStatus: "PRONTA", saleStatus: "ABERTA", saleProgress: "ENTREGUE" });
    expect(r).toMatchObject({ status: "PRONTO", consistency: "DIVERGENT" });
    expect(r.divergence?.kind).toBe("SALE_PROGRESS_DELIVERED_ORDER_OPEN");
  });
  it("LEGACY: OR ENTREGUE sem Sale (pre-vinculo, classe B) → ENTREGUE/LEGACY, sem divergencia", () => {
    expect(S({ orderRequestStatus: "ENTREGUE", saleStatus: null, saleProgress: null })).toEqual(okk("ENTREGUE", "LEGACY"));
  });
  it("cancelamento vence em qualquer objeto", () => {
    expect(S({ orderRequestStatus: "CANCELADA", saleStatus: "ABERTA", saleProgress: "NOVO" })).toEqual(okk("CANCELADO"));
    expect(S({ orderRequestStatus: "RECUSADA", saleStatus: null, saleProgress: null }).status).toBe("CANCELADO");
    expect(S({ orderRequestStatus: null, saleStatus: "CANCELADA", saleProgress: "NOVO" })).toEqual(okk("CANCELADO"));
  });
  it("cancelamento divergente: Sale CANCELADA mas OR ENTREGUE / OR CANCELADA mas Sale CONCLUIDA", () => {
    const a = S({ orderRequestStatus: "ENTREGUE", saleStatus: "CANCELADA", saleProgress: "ENTREGUE" });
    expect(a).toMatchObject({ status: "CANCELADO", consistency: "DIVERGENT" }); expect(a.divergence?.kind).toBe("CANCEL_MISMATCH");
    expect(S({ orderRequestStatus: "CANCELADA", saleStatus: "CONCLUIDA", saleProgress: "NOVO" }).divergence?.kind).toBe("CANCEL_MISMATCH");
  });
  // UX-KDS-02 (doc 140): conclusão ECONÔMICA (status) ≠ conclusão OPERACIONAL (fulfillment). Só dados persistidos
  // confiáveis decidem: progress ENTREGUE, openedInPdv (entrega no ato) ou conclusão pelo pagamento online (webhook).
  it("Sale pura CONCLUIDA + progress ENTREGUE → ENTREGUE OK (fulfillment registrado), qualquer origem", () => {
    expect(S({ orderRequestStatus: null, saleStatus: "CONCLUIDA", saleProgress: "ENTREGUE" })).toEqual(okk("ENTREGUE"));
    expect(S({ orderRequestStatus: null, saleStatus: "CONCLUIDA", saleProgress: "ENTREGUE", concludedByPayment: true })).toEqual(okk("ENTREGUE"));
  });
  it("PDV (openedInPdv=true) CONCLUIDA → ENTREGUE OK com qualquer progress (checkout = pagamento + entrega no ato)", () => {
    for (const pr of ["NOVO", "CONFIRMADO", "PREPARANDO", "PRONTO", "SAIU_ENTREGA", "ENTREGUE"]) {
      expect(S({ orderRequestStatus: null, saleStatus: "CONCLUIDA", saleProgress: pr, openedInPdv: true })).toEqual(okk("ENTREGUE"));
    }
  });
  it("SITE pago online (concludedByPayment) CONCLUIDA + NOVO → RECEBIDO OK (pendência CONHECIDA, não concluído operacionalmente); + PRONTO → PRONTO", () => {
    expect(S({ orderRequestStatus: null, saleStatus: "CONCLUIDA", saleProgress: "NOVO", concludedByPayment: true })).toEqual(okk("RECEBIDO"));
    expect(S({ orderRequestStatus: null, saleStatus: "CONCLUIDA", saleProgress: "PREPARANDO", concludedByPayment: true })).toEqual(okk("EM_PRODUCAO"));
    expect(S({ orderRequestStatus: null, saleStatus: "CONCLUIDA", saleProgress: "PRONTO", concludedByPayment: true })).toEqual(okk("PRONTO"));
    expect(S({ orderRequestStatus: null, saleStatus: "CONCLUIDA", saleProgress: "SAIU_ENTREGA", concludedByPayment: true })).toEqual(okk("EM_ENTREGA"));
  });
  it("manual (WhatsApp/LOJA sem PDV) CONCLUIDA + progress não terminal → AMBÍGUO: DIVERGENT/revisão, nem ENTREGUE nem ativo, sem reparo", () => {
    for (const pr of ["NOVO", "CONFIRMADO", "PREPARANDO", "PRONTO", "SAIU_ENTREGA"]) {
      const r = S({ orderRequestStatus: null, saleStatus: "CONCLUIDA", saleProgress: pr });
      expect(r.consistency, pr).toBe("DIVERGENT");
      expect(r.status, pr).not.toBe("ENTREGUE");
      expect(r.divergence).toMatchObject({ kind: "SALE_CONCLUDED_FULFILLMENT_UNRECORDED", reviewRequired: true, autoRepair: false });
      expect(r.divergence!.message).toMatch(/entrega não foi registrada/);
      expect(r.divergence!.message).toMatch(/Nenhuma ação automática/);
    }
    // omitir os discriminadores == false (compat com chamadores antigos → nunca "conclui" por omissão)
    expect(S({ orderRequestStatus: null, saleStatus: "CONCLUIDA", saleProgress: "NOVO", openedInPdv: false, concludedByPayment: false }).consistency).toBe("DIVERGENT");
  });
  it("Sale pura ABERTA → progress (inalterado)", () => {
    expect(S({ orderRequestStatus: null, saleStatus: "ABERTA", saleProgress: "NOVO" })).toEqual(okk("RECEBIDO"));
    expect(S({ orderRequestStatus: null, saleStatus: "ABERTA", saleProgress: "PREPARANDO" })).toEqual(okk("EM_PRODUCAO"));
    expect(S({ orderRequestStatus: null, saleStatus: "ABERTA", saleProgress: "PRONTO" })).toEqual(okk("PRONTO"));
    expect(S({ orderRequestStatus: null, saleStatus: "ABERTA", saleProgress: "SAIU_ENTREGA" })).toEqual(okk("EM_ENTREGA"));
  });
  it("Sale pura DIVERGENTE: ABERTA × progress ENTREGUE (estado impossivel pelo dominio — DATA-031 historico) NUNCA e OK", () => {
    const r = S({ orderRequestStatus: null, saleStatus: "ABERTA", saleProgress: "ENTREGUE" });
    expect(r.status).toBe("ENTREGUE"); expect(r.consistency).toBe("DIVERGENT");
    expect(r.divergence).toMatchObject({ kind: "SALE_OPEN_PROGRESS_DELIVERED", reviewRequired: true, autoRepair: false });
    expect(r.divergence!.message).toMatch(/não corresponde ao andamento/);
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
