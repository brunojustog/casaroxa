import { describe, it, expect } from "vitest";
import {
  pedidoPathFromCanonicalId, canonicalIdFromPedidoPath, atendimentoHrefFromCanonicalId,
} from "./operational-order-url";

describe("operational-order-url (B2)", () => {
  it("encode: canonicalId → caminho estrutural (sem nome de model cru)", () => {
    expect(pedidoPathFromCanonicalId("orderRequest:abc")).toBe("/pedidos/order-request/abc");
    expect(pedidoPathFromCanonicalId("sale:xyz")).toBe("/pedidos/sale/xyz");
  });

  it("decode: segmento (kind,id) → canonicalId do read model", () => {
    expect(canonicalIdFromPedidoPath("order-request", "abc")).toBe("orderRequest:abc");
    expect(canonicalIdFromPedidoPath("sale", "xyz")).toBe("sale:xyz");
  });

  it("round-trip estável p/ bookmark/refresh", () => {
    for (const cid of ["orderRequest:abc123", "sale:xyz789"]) {
      const path = pedidoPathFromCanonicalId(cid);
      const [, , kind, id] = path.split("/"); // ["", "pedidos", kind, id]
      expect(canonicalIdFromPedidoPath(kind, id)).toBe(cid);
    }
  });

  it("kind desconhecido / vazio → null (leva a 404 na página)", () => {
    expect(canonicalIdFromPedidoPath("venda", "x")).toBeNull();
    expect(canonicalIdFromPedidoPath("", "x")).toBeNull();
    expect(canonicalIdFromPedidoPath("sale", "")).toBeNull();
  });

  it("canonicalId inválido lança no encode", () => {
    expect(() => pedidoPathFromCanonicalId("lixo-sem-kind")).toThrow();
  });

  it("encode faz percent-encoding do id", () => {
    expect(pedidoPathFromCanonicalId("sale:a b")).toBe("/pedidos/sale/a%20b");
  });

  it("Abrir atendimento roteia sem o usuário escolher o sistema (ponto 11)", () => {
    expect(atendimentoHrefFromCanonicalId("orderRequest:o1")).toBe("/encomendas/o1");
    expect(atendimentoHrefFromCanonicalId("sale:s1")).toBe("/vendas/s1");
  });
});
