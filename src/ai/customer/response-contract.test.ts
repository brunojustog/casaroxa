import { describe, it, expect } from "vitest";
import {
  checarFormatoDeDinheiro,
  valoresCanonicos,
  afirmacoesSemEvidencia,
  precosNaoDeclarados,
  planoDeRespostaSchema,
  type Afirmacao,
} from "./response-contract";

/**
 * A Fase D declarou uma rota de escape: o guardião não entende preço por extenso.
 * "custa cinquenta e quatro reais" passaria pelo detector de números.
 *
 * Estes testes provam a saída escolhida — não entender todas as formas de escrever
 * dinheiro, e sim recusar todas menos uma. É mais seguro proibir uma forma do que tentar
 * interpretar todas.
 */

const afirmacao = (over: Partial<Afirmacao> = {}): Afirmacao => ({
  type: "PRICE",
  value: { itemRef: "frango", amountCents: 5490, text: null },
  evidenceRef: "tc_1",
  ...over,
});

describe("dinheiro só na forma canônica", () => {
  it("R$ 54,90 passa", () => {
    expect(checarFormatoDeDinheiro("O frango sai por R$ 54,90.")).toEqual([]);
    expect(checarFormatoDeDinheiro("R$54,90")).toEqual([]);
  });

  it("milhar canônico passa", () => {
    expect(checarFormatoDeDinheiro("Fica R$ 1.234,56 no total.")).toEqual([]);
  });

  it("por extenso é recusado — a rota de escape que motivou tudo", () => {
    const p = checarFormatoDeDinheiro("O frango custa cinquenta e quatro reais.");
    expect(p.length).toBeGreaterThan(0);
    expect(p[0].motivo).toMatch(/extenso/);
  });

  it("outras formas por extenso também", () => {
    for (const t of [
      "sai por trinta reais",
      "fica em cem reais",
      "custa mil reais",
      "são vinte reais",
    ]) {
      expect(checarFormatoDeDinheiro(t), t).not.toEqual([]);
    }
  });

  it("número sem R$ seguido de 'reais' é recusado", () => {
    expect(checarFormatoDeDinheiro("custa 54 reais")).not.toEqual([]);
  });

  it("R$ sem as duas casas é recusado — evita ambiguidade", () => {
    expect(checarFormatoDeDinheiro("fica R$ 54")).not.toEqual([]);
  });

  it("cifrão estrangeiro é recusado", () => {
    expect(checarFormatoDeDinheiro("costs $54.90")).not.toEqual([]);
  });

  it("gíria é recusada", () => {
    expect(checarFormatoDeDinheiro("sai por 50 pila")).not.toEqual([]);
    expect(checarFormatoDeDinheiro("uns 30 conto")).not.toEqual([]);
  });

  it("texto sem dinheiro nenhum não é incomodado", () => {
    expect(checarFormatoDeDinheiro("Oi! Tudo bem? Temos frango e costela hoje.")).toEqual([]);
    expect(checarFormatoDeDinheiro("Abrimos sábado e domingo.")).toEqual([]);
  });
});

describe("extração de valores canônicos", () => {
  it("lê centavos corretamente", () => {
    expect(valoresCanonicos("R$ 54,90")).toEqual([5490]);
    expect(valoresCanonicos("R$ 119,90 e R$ 99,90")).toEqual([11990, 9990]);
  });

  it("lê milhar", () => {
    expect(valoresCanonicos("R$ 1.234,56")).toEqual([123456]);
  });

  it("texto sem preço devolve vazio", () => {
    expect(valoresCanonicos("bom dia")).toEqual([]);
  });
});

describe("declarar não é provar", () => {
  it("evidenceRef inexistente no turno é rejeitado", () => {
    const orfas = afirmacoesSemEvidencia([afirmacao({ evidenceRef: "inventado" })], new Set(["tc_1"]));
    expect(orfas).toHaveLength(1);
  });

  it("evidenceRef real é aceito", () => {
    expect(afirmacoesSemEvidencia([afirmacao()], new Set(["tc_1"]))).toHaveLength(0);
  });

  it("o modelo não se autoriza inventando identificador", () => {
    const claims = [
      afirmacao({ evidenceRef: "toolcall_abc" }),
      afirmacao({ evidenceRef: "tc_1" }),
    ];
    expect(afirmacoesSemEvidencia(claims, new Set(["tc_1"]))).toHaveLength(1);
  });
});

describe("preço no texto omitido de claims", () => {
  it("valor que aparece no reply mas não foi declarado é pego", () => {
    const naoDeclarados = precosNaoDeclarados("Sai por R$ 19,90.", [afirmacao()]);
    expect(naoDeclarados).toEqual([1990]);
  });

  it("valor declarado e citado bate", () => {
    expect(precosNaoDeclarados("Sai por R$ 54,90.", [afirmacao()])).toEqual([]);
  });

  it("citar dois preços declarando um pega o outro", () => {
    const r = precosNaoDeclarados("R$ 54,90 e R$ 99,90.", [afirmacao()]);
    expect(r).toEqual([9990]);
  });
});

describe("o schema do plano de resposta", () => {
  it("aceita um plano bem formado", () => {
    const ok = planoDeRespostaSchema.safeParse({
      disposition: "REPLY",
      reply: "O Frango Assado Inteiro está por R$ 54,90.",
      claims: [afirmacao()],
    });
    expect(ok.success).toBe(true);
  });

  it("recusa disposition desconhecida", () => {
    const r = planoDeRespostaSchema.safeParse({ disposition: "TALVEZ", reply: "x", claims: [] });
    expect(r.success).toBe(false);
  });

  it("recusa tipo de afirmação fora da lista", () => {
    const r = planoDeRespostaSchema.safeParse({
      disposition: "REPLY",
      reply: "x",
      claims: [{ ...afirmacao(), type: "DESCONTO" }],
    });
    expect(r.success).toBe(false);
  });

  it("preço em centavos é inteiro — nunca string nem float", () => {
    const r = planoDeRespostaSchema.safeParse({
      disposition: "REPLY",
      reply: "x",
      claims: [{ ...afirmacao(), value: { itemRef: "f", amountCents: 54.9, text: null } }],
    });
    expect(r.success).toBe(false);
  });
});
