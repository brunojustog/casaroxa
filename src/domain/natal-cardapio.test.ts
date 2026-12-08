import { describe, it, expect } from "vitest";
import {
  CARDAPIO_DE_NATAL,
  prazoDoProduto,
  produtosDoPanfleto,
} from "./natal-cardapio";
import {
  diaLegivel,
  diasDeRetiradaDeNatal,
  fechadoNoFimDeAno,
  horariosDeRetirada,
  prazoFechado,
  prazosDeNatal,
  problemasDaEncomendaDeNatal,
  VESPERA_FECHA_AS,
} from "./natal";

/**
 * O QUE ESTE ARQUIVO IMPEDE
 *
 * A pagina publica de Natal aceita dinheiro de cliente por um produto que a cozinha vai
 * ter que fazer num dia especifico, sem segunda chance. Os erros que custam de verdade:
 *
 *   1. aceitar encomenda depois do prazo da familia (salgados 15/12, doces 20/12 — datas
 *      DIFERENTES). O cliente paga, ninguem produz, ele descobre no dia da ceia;
 *   2. aceitar retirada num dia fechado (25/12, 01/01) ou depois das 17h do dia 24;
 *   3. oferecer um dia que o servidor vai recusar por antecedencia — o cliente preenche
 *      tudo pra levar erro no fim;
 *   4. deixar o panfleto e o catalogo divergirem em nome de produto, que quebra o vinculo
 *      em silencio.
 */

describe("o panfleto e uma lista fechada e coerente", () => {
  it("nao repete produto", () => {
    const nomes = produtosDoPanfleto();
    expect(new Set(nomes).size).toBe(nomes.length);
  });

  it("tem os 27 itens do panfleto impresso", () => {
    expect(produtosDoPanfleto()).toHaveLength(27);
  });

  it("toda secao aponta pra um prazo que existe", () => {
    const chaves = prazosDeNatal(2026).map((p) => p.chave);
    for (const secao of CARDAPIO_DE_NATAL) {
      expect(chaves).toContain(secao.prazo);
    }
  });

  it("cada produto do panfleto sabe seu prazo, e so os do panfleto", () => {
    for (const nome of produtosDoPanfleto()) {
      expect(prazoDoProduto(nome)).not.toBeNull();
    }
    // Item do catalogo que NAO esta no panfleto nao tem prazo de Natal.
    expect(prazoDoProduto("Frango Assado Inteiro")).toBeNull();
  });

  it("salgado e doce ficam em prazos diferentes — e o doce e o mais tarde", () => {
    expect(prazoDoProduto("Torta de Frango com Requeijão (congelada)")).toBe("salgados");
    expect(prazoDoProduto("Pavê Ouro Branco (travessa 1 kg)")).toBe("doces");
    const [salgados, doces] = ["salgados", "doces"].map(
      (c) => prazosDeNatal(2026).find((p) => p.chave === c)!.ate,
    );
    expect(salgados < doces).toBe(true);
  });
});

describe("dias em que a casa nao atende", () => {
  it("25/12 e 01/01 fechados, 24 e 26 abertos", () => {
    expect(fechadoNoFimDeAno("2026-12-25")).toBe(true);
    expect(fechadoNoFimDeAno("2027-01-01")).toBe(true);
    expect(fechadoNoFimDeAno("2026-12-24")).toBe(false);
    expect(fechadoNoFimDeAno("2026-12-26")).toBe(false);
    expect(fechadoNoFimDeAno("2026-12-31")).toBe(false);
  });

  it("dia fechado nao oferece horario nenhum", () => {
    expect(horariosDeRetirada("2026-12-25")).toEqual([]);
  });

  it("nenhum dia oferece horario que alcance o fechamento da vespera", () => {
    // So se conhece UMA hora de fechamento: 17h do dia 24. Enquanto as horas dos outros
    // dias nao forem informadas, nenhum dia promete mais do que a vespera — assim a
    // pagina nunca oferece um horario que a casa talvez nao cumpra.
    for (const dia of ["2026-12-22", "2026-12-24", "2026-12-26", "2026-12-31"]) {
      const horas = horariosDeRetirada(dia);
      expect(horas.length).toBeGreaterThan(0);
      expect(Math.max(...horas)).toBeLessThan(VESPERA_FECHA_AS);
    }
  });

  it("a vespera fica capada pelo fechamento dela, nao pela faixa geral", () => {
    // Se um dia a faixa geral for esticada, o dia 24 continua parando antes das 17h.
    expect(Math.max(...horariosDeRetirada("2026-12-24"))).toBeLessThan(VESPERA_FECHA_AS);
  });
});

describe("dias oferecidos respeitam a antecedencia", () => {
  it("nao oferece dia que o servidor recusaria por antecedencia", () => {
    // 08/12 10h SP, 48h de antecedencia -> o primeiro dia possivel e 10/12.
    const dias = diasDeRetiradaDeNatal(2026, new Date("2026-12-08T13:00:00Z"), 48);
    expect(dias[0]).toBe("2026-12-10");
    expect(dias).not.toContain("2026-12-09");
  });

  it("nunca oferece 25/12", () => {
    const dias = diasDeRetiradaDeNatal(2026, new Date("2026-12-01T13:00:00Z"), 0);
    expect(dias).not.toContain("2026-12-25");
    expect(dias).toContain("2026-12-24");
    expect(dias).toContain("2026-12-26");
  });

  it("vai ate 31/12 e nao passa", () => {
    const dias = diasDeRetiradaDeNatal(2026, new Date("2026-12-01T13:00:00Z"), 0);
    expect(dias[dias.length - 1]).toBe("2026-12-31");
  });
});

describe("prazo da familia fecha de verdade", () => {
  it("no dia do prazo ainda aceita; no dia seguinte nao", () => {
    expect(prazoFechado("salgados", new Date("2026-12-15T23:00:00Z"), 2026)).toBe(false);
    expect(prazoFechado("salgados", new Date("2026-12-16T12:00:00Z"), 2026)).toBe(true);
    // Doce tem 5 dias a mais: no dia 16 salgado fechou e doce nao.
    expect(prazoFechado("doces", new Date("2026-12-16T12:00:00Z"), 2026)).toBe(false);
    expect(prazoFechado("doces", new Date("2026-12-21T12:00:00Z"), 2026)).toBe(true);
  });

  it("o prazo conta pelo dia de Sao Paulo, nao pela data UTC", () => {
    // 16/12 01:00 UTC ainda e 15/12 22h em Sao Paulo -> prazo ABERTO.
    expect(prazoFechado("salgados", new Date("2026-12-16T01:00:00Z"), 2026)).toBe(false);
    // 16/12 12:00 UTC ja e 16/12 em Sao Paulo -> FECHADO.
    expect(prazoFechado("salgados", new Date("2026-12-16T12:00:00Z"), 2026)).toBe(true);
  });
});

describe("julgamento completo da encomenda", () => {
  const torta = "Torta de Frango com Requeijão (congelada)";
  const pave = "Pavê Ouro Branco (travessa 1 kg)";

  it("encomenda em dia, pra dia aberto, passa", () => {
    expect(
      problemasDaEncomendaDeNatal({
        produtos: [torta, pave],
        agora: new Date("2026-12-10T13:00:00Z"),
        retirada: new Date("2026-12-23T13:00:00Z"),
      }),
    ).toEqual([]);
  });

  it("salgado depois de 15/12 e recusado, e a mensagem diz a data", () => {
    const p = problemasDaEncomendaDeNatal({
      produtos: [torta],
      agora: new Date("2026-12-17T13:00:00Z"),
      retirada: new Date("2026-12-23T13:00:00Z"),
    });
    expect(p).toHaveLength(1);
    expect(p[0].campo).toBe("itens");
    expect(p[0].mensagem).toContain("15/12");
  });

  it("no dia 17 o doce ainda passa junto com o salgado barrado — um problema, nao dois", () => {
    const p = problemasDaEncomendaDeNatal({
      produtos: [torta, pave],
      agora: new Date("2026-12-17T13:00:00Z"),
      retirada: new Date("2026-12-23T13:00:00Z"),
    });
    expect(p.filter((x) => x.campo === "itens")).toHaveLength(1);
  });

  it("retirada em dia fechado e recusada", () => {
    const p = problemasDaEncomendaDeNatal({
      produtos: [pave],
      agora: new Date("2026-12-10T13:00:00Z"),
      retirada: new Date("2026-12-25T13:00:00Z"),
    });
    expect(p.some((x) => x.campo === "retirada" && x.mensagem.includes("25/12"))).toBe(true);
  });

  it("retirada depois das 17h do dia 24 e recusada", () => {
    const p = problemasDaEncomendaDeNatal({
      produtos: [pave],
      agora: new Date("2026-12-10T13:00:00Z"),
      retirada: new Date("2026-12-24T21:00:00Z"), // 18h em Sao Paulo
    });
    expect(p.some((x) => x.campo === "retirada" && x.mensagem.includes("17h"))).toBe(true);
  });

  it("16h do dia 24 passa — a hora e lida em Sao Paulo, nao em UTC", () => {
    // 19:00Z = 16:00 em Sao Paulo. Se a hora fosse lida da maquina (UTC) daria 19h e
    // esta retirada legitima seria recusada.
    expect(
      problemasDaEncomendaDeNatal({
        produtos: [pave],
        agora: new Date("2026-12-10T13:00:00Z"),
        retirada: new Date("2026-12-24T19:00:00Z"),
      }),
    ).toEqual([]);
  });

  it("os dois erros aparecem juntos", () => {
    const p = problemasDaEncomendaDeNatal({
      produtos: [torta],
      agora: new Date("2026-12-18T13:00:00Z"),
      retirada: new Date("2026-12-25T13:00:00Z"),
    });
    expect(p.map((x) => x.campo).sort()).toEqual(["itens", "retirada"]);
  });

  it("produto que nao e do panfleto nao inventa prazo de Natal", () => {
    expect(
      problemasDaEncomendaDeNatal({
        produtos: ["Frango Assado Inteiro"],
        agora: new Date("2026-12-30T13:00:00Z"),
        retirada: new Date("2026-12-31T13:00:00Z"),
      }),
    ).toEqual([]);
  });
});

describe("datas legiveis", () => {
  it("escreve como o Bruno le", () => {
    expect(diaLegivel("2026-12-15")).toBe("15/12");
    expect(diaLegivel("2027-01-01")).toBe("01/01");
  });
});
