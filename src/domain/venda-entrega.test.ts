import { describe, it, expect } from "vitest";
import { vendaEhEntrega, mensagemPedidoPronto } from "./venda-entrega";

describe("venda-entrega — pedido anotado direto é entrega ou retirada?", () => {
  it("tem taxa de entrega nos itens → entrega", () => {
    expect(
      vendaEhEntrega({ itemNames: ["Marmita de Costela G", "Taxa de Entrega (moto — Jaú)"] }),
    ).toBe(true);
  });

  it("reconhece a taxa por prefixo, não por slug fixo (ponto de retirada, outra praça)", () => {
    expect(vendaEhEntrega({ itemNames: ["Taxa de Entrega — Lençóis"] })).toBe(true);
    expect(vendaEhEntrega({ itemNames: ["  taxa de entrega  "] })).toBe(true);
  });

  it("sem taxa, mas com Endereço: nas observações → entrega (cortesia, frete grátis)", () => {
    expect(
      vendaEhEntrega({
        itemNames: ["Frango Assado Inteiro"],
        notes: "ENTREGA - 11h00\nEndereço: Rua 7 de Setembro, 282\nBairro: Centro",
      }),
    ).toBe(true);
  });

  it("retirada na loja → não é entrega", () => {
    expect(
      vendaEhEntrega({
        itemNames: ["2x Marmita de Frango G"],
        notes: "RETIRADA NA LOJA - 12h15\nTelefone: 14997550603",
      }),
    ).toBe(false);
  });

  it("venda de balcão, sem item de taxa e sem observação → retirada (padrão conservador)", () => {
    expect(vendaEhEntrega({ itemNames: ["Coca-Cola 2L"], notes: null })).toBe(false);
    expect(vendaEhEntrega({ itemNames: [], notes: "" })).toBe(false);
  });

  it("item sem nome (combo removido) não quebra a regra", () => {
    expect(vendaEhEntrega({ itemNames: [null, undefined, "Costela 1kg"] })).toBe(false);
  });

  it("a palavra 'endereço' solta no meio de uma frase NÃO vira entrega", () => {
    expect(
      vendaEhEntrega({ itemNames: ["Costela 1kg"], notes: "Cliente perguntou o endereço da loja" }),
    ).toBe(false);
  });
});

describe("mensagemPedidoPronto — o texto que chega no WhatsApp do cliente", () => {
  it("RED do bug do Bruno (26/09): entrega NÃO manda o cliente buscar na loja", () => {
    const msg = mensagemPedidoPronto({ numero: 292, cliente: "Daiane", ehEntrega: true });
    expect(msg).not.toMatch(/buscar/i);
    expect(msg).toMatch(/moto/i);
    expect(msg).toContain("#292");
    expect(msg).toContain("Daiane");
  });

  it("retirada continua como sempre", () => {
    const msg = mensagemPedidoPronto({ numero: 295, cliente: "Juliana Ferraz", ehEntrega: false });
    expect(msg).toContain("pode buscar!");
    expect(msg).toContain("#295");
  });

  it("link de acompanhamento entra quando existe, e não deixa espaço sobrando quando não existe", () => {
    expect(
      mensagemPedidoPronto({ numero: 1, cliente: "A", ehEntrega: true, tracking: "https://x/pedido/1" }),
    ).toContain("https://x/pedido/1");
    expect(mensagemPedidoPronto({ numero: 1, cliente: "A", ehEntrega: false })).toMatch(/buscar!$/);
    expect(mensagemPedidoPronto({ numero: 1, cliente: "A", ehEntrega: false, tracking: null })).toMatch(/buscar!$/);
  });
});
