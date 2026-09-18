import { describe, it, expect } from "vitest";
import {
  assinaturaEnvio,
  buildBuilderOrderRequestPayload,
  montarNotes,
  type BuilderClienteDados,
  type BuilderEnvioInput,
} from "./builder-payload";

const cliente = (over: Partial<BuilderClienteDados> = {}): BuilderClienteDados => ({
  nome: "Fulano",
  telefone: "(14) 99999-1234",
  deliveryMode: "PICKUP",
  cep: "",
  rua: "",
  numero: "",
  bairro: "",
  complemento: "",
  referencia: "",
  obs: "",
  ...over,
});

const envio = (over: Partial<BuilderEnvioInput> = {}): BuilderEnvioInput => ({
  cliente: cliente(),
  slot: "2026-09-20T09:00:00-03:00",
  submissionId: "sub-1",
  notes: "[Monte seu Combo] Combo Costela: Costela 1kg, Arroz Branco",
  items: [{ productId: "p1", comboId: null, quantity: 1 }],
  ...over,
});

describe("builder-payload — envio dos funis guiados", () => {
  it("retirada não manda endereço nem CEP", () => {
    const p = buildBuilderOrderRequestPayload(envio());
    expect(p.deliveryMode).toBe("PICKUP");
    expect(p.cep).toBeUndefined();
    expect(p.address).toBeUndefined();
    expect(p.kitchenScheduled).toBe(true);
    expect(p.kind).toBe("SEMANAL");
  });

  it("entrega manda CEP só com dígitos (o servidor é quem decide a área)", () => {
    const p = buildBuilderOrderRequestPayload(
      envio({ cliente: cliente({ deliveryMode: "DELIVERY", cep: "17201-000", rua: "Rua A", bairro: "Centro" }) }),
    );
    expect(p.cep).toBe("17201000");
    expect(p.address).toBe("Rua A");
    expect(p.neighborhood).toBe("Centro");
  });

  it("Monte seu Combo manda as escolhas (o preço de combo é do servidor)", () => {
    const p = buildBuilderOrderRequestPayload(
      envio({ monteSeuCombo: [{ carneId: "c1", lados: { arroz: "a1", mandioca: null, farofa: "f1", maionese: "m1" } }] }),
    );
    expect(p.monteSeuCombo).toHaveLength(1);
    expect(p).not.toHaveProperty("unitPrice");
    expect(JSON.stringify(p)).not.toMatch(/priceCents|totalCents/);
  });

  it("Monte a sua Marmita não manda monteSeuCombo — só linhas de produto", () => {
    const p = buildBuilderOrderRequestPayload(envio());
    expect(p).not.toHaveProperty("monteSeuCombo");
    expect(p.items).toEqual([{ productId: "p1", comboId: null, quantity: 1 }]);
  });

  it("observação da cozinha mantém o formato que a comanda já imprime", () => {
    const notes = montarNotes({
      prefixo: "Monte sua Marmita",
      partes: ["1) 2× Marmita de Costela G: sem maionese"],
      extrasLabel: "Bebidas",
      extras: "1× Coca-Cola Lata 310ml",
      obs: "sem pimenta",
    });
    expect(notes).toBe(
      "[Monte sua Marmita] 1) 2× Marmita de Costela G: sem maionese — Bebidas: 1× Coca-Cola Lata 310ml — Obs: sem pimenta",
    );
  });

  it("observação respeita o limite de 500 do schema", () => {
    const notes = montarNotes({ prefixo: "Monte seu Combo", partes: ["x".repeat(900)] });
    expect(notes.length).toBe(500);
  });

  it("assinatura de idempotência: mesmo pedido → mesma chave; mudou algo material → outra", () => {
    const a = envio();
    expect(assinaturaEnvio(a)).toBe(assinaturaEnvio(envio()));
    expect(assinaturaEnvio(envio({ slot: "2026-09-21T09:00:00-03:00" }))).not.toBe(assinaturaEnvio(a));
    expect(assinaturaEnvio(envio({ items: [{ productId: "p1", comboId: null, quantity: 2 }] }))).not.toBe(
      assinaturaEnvio(a),
    );
  });

  it("assinatura ignora máscara do CEP (17201-000 e 17201000 são o mesmo pedido)", () => {
    const base = { deliveryMode: "DELIVERY" as const, rua: "Rua A", bairro: "Centro" };
    expect(assinaturaEnvio(envio({ cliente: cliente({ ...base, cep: "17201-000" }) }))).toBe(
      assinaturaEnvio(envio({ cliente: cliente({ ...base, cep: "17201000" }) })),
    );
  });
});
