import { describe, it, expect } from "vitest";
import {
  unidadePorExtenso,
  tetoDaUnidade,
  lerQuantidade,
  quantidadeSuspeita,
  avisoDeQuantidade,
} from "./quantidade-cozinha";

/**
 * O caso que motivou esta trava: ingrediente em QUILO, ela digita 500 pensando em grama.
 * Sem trava, o custo do prato sai 1000× errado e a cascata leva isso pro CMV em silêncio.
 */

describe("a trava de ordem de grandeza", () => {
  it("pega o erro que motivou tudo: 500 num ingrediente medido em quilos", () => {
    expect(quantidadeSuspeita("KG", 500)).toBe(true);
  });

  it("não atrapalha a quantidade real de quilo (máximo já usado em produção: 2,31)", () => {
    expect(quantidadeSuspeita("KG", 2.31)).toBe(false);
    expect(quantidadeSuspeita("KG", 5)).toBe(false);
  });

  it("deixa passar a maior quantidade de grama que existe hoje (609 g de farinha)", () => {
    expect(quantidadeSuspeita("G", 608.696)).toBe(false);
  });

  it("mas pega 500 mil gramas", () => {
    expect(quantidadeSuspeita("G", 500_000)).toBe(true);
  });

  it("o teto é exclusivo: exatamente no teto ainda passa", () => {
    expect(quantidadeSuspeita("KG", 10)).toBe(false);
    expect(quantidadeSuspeita("KG", 10.001)).toBe(true);
  });

  it("ml aguenta os 300 do pudim e barra o absurdo", () => {
    expect(quantidadeSuspeita("ML", 300)).toBe(false);
    expect(quantidadeSuspeita("ML", 50_000)).toBe(true);
  });

  it("unidade: 3 ovos passa, 900 ovos pergunta", () => {
    expect(quantidadeSuspeita("UNIDADE", 3)).toBe(false);
    expect(quantidadeSuspeita("UNIDADE", 900)).toBe(true);
  });

  it("na dúvida não atrapalha: unidade desconhecida nunca é suspeita", () => {
    expect(tetoDaUnidade("XPTO")).toBeNull();
    expect(quantidadeSuspeita("XPTO", 999_999)).toBe(false);
  });

  it("todas as unidades do enum têm teto — nenhuma fica sem rede", () => {
    const doEnum = ["KG", "G", "UNIDADE", "PACOTE", "LITRO", "ML", "PORCAO", "BOTIJAO", "CAIXA"];
    for (const u of doEnum) expect(tetoDaUnidade(u), u).not.toBeNull();
  });
});

describe("ler o que ela digita de verdade", () => {
  it("aceita vírgula decimal — é assim que se escreve aqui", () => {
    expect(lerQuantidade("0,5")).toBe(0.5);
    expect(lerQuantidade("1,25")).toBe(1.25);
  });

  it("aceita ponto também, e ignora espaço sobrando", () => {
    expect(lerQuantidade(" 2.5 ")).toBe(2.5);
  });

  it("campo vazio é null, não zero — zero seria uma receita sem ingrediente", () => {
    expect(lerQuantidade("")).toBeNull();
    expect(lerQuantidade("   ")).toBeNull();
  });

  it("texto que não é número é null", () => {
    expect(lerQuantidade("bastante")).toBeNull();
    expect(lerQuantidade("meio maço")).toBeNull();
  });
});

describe("a unidade falada do jeito dela", () => {
  it("traduz a sigla: KG vira quilos, não 'KG'", () => {
    expect(unidadePorExtenso("KG")).toBe("quilos");
    expect(unidadePorExtenso("G")).toBe("gramas");
    expect(unidadePorExtenso("UNIDADE")).toBe("unidades");
    expect(unidadePorExtenso("ML")).toBe("mililitros");
  });

  it("unidade que eu não conheço não vira erro na cara dela", () => {
    expect(unidadePorExtenso("XPTO")).toBe("xpto");
  });
});

describe("o aviso", () => {
  it("em quilo, sugere a conversão que ela provavelmente quis", () => {
    const m = avisoDeQuantidade("Farinha de trigo", "KG", 500);
    expect(m).toContain("Farinha de trigo");
    expect(m).toContain("quilos");
    expect(m).toContain("gramas");
    expect(m).toContain("0,5");
  });

  it("nas outras unidades, só pede conferência — sem inventar conversão", () => {
    const m = avisoDeQuantidade("Ovos", "UNIDADE", 900);
    expect(m).toContain("Ovos");
    expect(m).toContain("unidades");
    expect(m).not.toContain("se você quis dizer");
  });
});
