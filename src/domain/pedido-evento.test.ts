import { describe, it, expect } from "vitest";
import {
  dataBR,
  mensagemPedidoEvento,
  validarPedidoEvento,
  type PedidoEvento,
} from "./pedido-evento";

const valido: PedidoEvento = {
  nome: "Bruno",
  data: "2026-09-20",
  pessoas: "25",
  descricao: "Almoço de aniversário com costela e frango",
};

describe("validarPedidoEvento", () => {
  it("aceita um pedido completo", () => {
    expect(validarPedidoEvento(valido)).toEqual({});
  });

  it("cobra nome, data, pessoas e descrição — e mais nada", () => {
    const erros = validarPedidoEvento({ nome: "", data: "", pessoas: "", descricao: "" });
    expect(Object.keys(erros).sort()).toEqual(["data", "descricao", "nome", "pessoas"]);
  });

  it("data precisa ser uma data de verdade, não texto solto", () => {
    expect(validarPedidoEvento({ ...valido, data: "semana que vem" }).data).toBeTruthy();
    expect(validarPedidoEvento({ ...valido, data: "20/09/2026" }).data).toBeTruthy();
  });

  it("zero ou menos pessoas não é um pedido maior", () => {
    expect(validarPedidoEvento({ ...valido, pessoas: "0" }).pessoas).toBeTruthy();
    expect(validarPedidoEvento({ ...valido, pessoas: "-3" }).pessoas).toBeTruthy();
    expect(validarPedidoEvento({ ...valido, pessoas: "1" }).pessoas).toBeUndefined();
  });
});

describe("telefone não existe mais no domínio (RC3-A.1 §11/§13)", () => {
  it("o tipo não tem campo de telefone — nada de estado órfão", () => {
    const chaves = Object.keys(valido).sort();
    expect(chaves).toEqual(["data", "descricao", "nome", "pessoas"]);
  });

  it("não sobrou validador de telefone", () => {
    const erros = validarPedidoEvento({ nome: "", data: "", pessoas: "", descricao: "" }) as Record<
      string,
      string
    >;
    expect(erros.telefone).toBeUndefined();
    expect(JSON.stringify(erros)).not.toMatch(/telefone|whatsapp|ddd/i);
  });

  it("a mensagem não pede nem repete telefone — o remetente já é o contato", () => {
    expect(mensagemPedidoEvento(valido)).not.toMatch(/telefone|whatsapp|\(\d{2}\)/i);
  });
});

describe("dataBR", () => {
  it("converte a data do input para o formato que o Bruno lê", () => {
    expect(dataBR("2026-09-20")).toBe("20/09/2026");
  });

  it("entrada fora do formato volta como veio (quem valida é o caller)", () => {
    expect(dataBR("qualquer coisa")).toBe("qualquer coisa");
  });
});

describe("mensagemPedidoEvento", () => {
  it("leva só o que o cliente escreveu, em linhas legíveis", () => {
    expect(mensagemPedidoEvento(valido)).toBe(
      [
        "Olá! Gostaria de fazer um pedido maior.",
        "",
        "Nome: Bruno",
        "Data: 20/09/2026",
        "Pessoas: 25",
        "Pedido/necessidade: Almoço de aniversário com costela e frango",
      ].join("\n"),
    );
  });

  it("não vaza nada técnico interno (rota, id, versão, origem)", () => {
    const msg = mensagemPedidoEvento(valido);
    expect(msg).not.toMatch(/\/encomenda|http|id=|utm_|origem|v\d+/i);
  });
});
