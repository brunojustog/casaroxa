import { describe, it, expect } from "vitest";
import {
  buildScheduledOrderRequestPayload,
  NOTES_MAX,
  type ScheduledOrderRequestInput,
} from "./checkout-payload";

function input(over: Partial<ScheduledOrderRequestInput> = {}): ScheduledOrderRequestInput {
  return {
    customerName: "Fulano",
    customerPhone: "(14) 99999-1234",
    submissionId: "sub-1",
    requestedFor: "2026-09-20T09:00:00-03:00",
    deliveryMode: "PICKUP",
    cep: "17201-000",
    address: "Rua das Flores",
    addressNumber: "123",
    addressComplement: "",
    neighborhood: "Centro",
    reference: "",
    notes: "",
    couponCode: null,
    items: [{ id: "p1", kind: "PRODUTO", quantity: 2 }],
    ...over,
  };
}

describe("checkout agendado — payload (P3)", () => {
  it("cupom viaja em campo estruturado — NUNCA na observação", () => {
    const payload = buildScheduledOrderRequestPayload(
      input({ notes: "Sem pimenta", couponCode: "volta10" }),
    );
    expect(payload.couponCode).toBe("VOLTA10");
    // a observação do cliente é só dele: nenhum fluxo lê cupom de notes
    expect(payload.notes).toBe("Sem pimenta");
    expect(payload.notes).not.toMatch(/cupom/i);
  });

  it("sem cupom, não manda o campo", () => {
    const payload = buildScheduledOrderRequestPayload(input({ notes: "Sem pimenta" }));
    expect(payload.couponCode).toBeUndefined();
    expect(payload.notes).toBe("Sem pimenta");
  });

  it("o navegador NUNCA manda desconto, total ou validade", () => {
    const payload = buildScheduledOrderRequestPayload(input({ couponCode: "VOLTA10" }));
    const chaves = Object.keys(payload);
    expect(chaves).not.toContain("couponDiscount");
    expect(chaves).not.toContain("discount");
    expect(chaves).not.toContain("total");
    expect(JSON.stringify(payload)).not.toMatch(/discount|desconto|payable/i);
  });

  it("observação longa continua respeitando o limite do schema", () => {
    const payload = buildScheduledOrderRequestPayload(
      input({ notes: "x".repeat(400), couponCode: "VOLTA10" }),
    );
    expect(payload.notes!.length).toBeLessThanOrEqual(NOTES_MAX);
  });

  it("PICKUP não manda endereço; DELIVERY manda CEP e endereço", () => {
    expect(buildScheduledOrderRequestPayload(input()).cep).toBeUndefined();
    const d = buildScheduledOrderRequestPayload(input({ deliveryMode: "DELIVERY" }));
    expect(d.cep).toBe("17201-000");
    expect(d.address).toBe("Rua das Flores");
    expect(d.neighborhood).toBe("Centro");
  });

  it("itens viram productId/comboId e addons zerados somem", () => {
    const p = buildScheduledOrderRequestPayload(
      input({
        items: [
          { id: "c1", kind: "COMBO", quantity: 1, addons: [{ addonId: "a1", quantity: 0 }, { addonId: "a2", quantity: 2 }] },
        ],
      }),
    );
    expect(p.items[0]).toMatchObject({ comboId: "c1", productId: undefined, quantity: 1 });
    expect(p.items[0].addons).toEqual([{ addonId: "a2", quantity: 2 }]);
  });
});
