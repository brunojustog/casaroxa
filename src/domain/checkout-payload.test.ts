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
  it("RED do bug: cupom aplicado no checkout sumia no caminho agendado", () => {
    const payload = buildScheduledOrderRequestPayload(input({ couponCode: "VOLTA10" }));
    // A intenção de cupom precisa chegar em quem aprova a encomenda.
    expect(JSON.stringify(payload)).toContain("VOLTA10");
  });

  it("sem cupom, as observações do cliente vão intactas", () => {
    const payload = buildScheduledOrderRequestPayload(input({ notes: "Sem pimenta" }));
    expect(payload.notes).toBe("Sem pimenta");
  });

  it("com cupom, preserva a observação do cliente e anexa a intenção", () => {
    const payload = buildScheduledOrderRequestPayload(
      input({ notes: "Sem pimenta", couponCode: "volta10" }),
    );
    expect(payload.notes).toContain("Sem pimenta");
    expect(payload.notes).toContain("VOLTA10");
  });

  it("respeita o limite de 500 chars do schema mantendo a intenção de cupom", () => {
    const payload = buildScheduledOrderRequestPayload(
      input({ notes: "x".repeat(600), couponCode: "VOLTA10" }),
    );
    expect(payload.notes!.length).toBeLessThanOrEqual(NOTES_MAX);
    expect(payload.notes).toContain("VOLTA10");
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
