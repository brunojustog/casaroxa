import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  aindaVaiProduzir,
  diasAte,
  janelaDeNatal,
  prazosDeNatal,
  producaoPorDia,
  quantidadeLegivel,
  temporadaDeNatal,
  totalDaEncomenda,
  totalPrevisto,
  type EncomendaDeNatal,
} from "./natal";

/**
 * O QUE ESTE ARQUIVO IMPEDE
 *
 * No Natal a casa produz contra encomenda, com prazo fechado e sem segunda chance: o que
 * for feito a mais não se vende no dia 26, e o que faltar não dá para repor. Os três erros
 * que custam dinheiro de verdade são:
 *
 *   1. somar no total de produção uma encomenda cancelada/recusada (produz-se à toa);
 *   2. confundir quilo com unidade (7 "unidades" de rocambole em vez de 7 kg);
 *   3. errar a contagem de dias até o prazo por causa do fuso (o banco é UTC, a casa é SP).
 */

const enc = (over: Partial<EncomendaDeNatal> = {}): EncomendaDeNatal => ({
  id: "x",
  numero: 1,
  cliente: "Fulano",
  telefone: "14999999999",
  pedidoEm: new Date("2026-12-08T12:00:00Z"),
  retiradaEm: new Date("2026-12-24T13:00:00Z"),
  status: "APROVADA",
  entrega: false,
  itens: [],
  ...over,
});

const item = (nome: string, quantidade: number, preco: number, porQuilo = false) => ({
  nome,
  quantidade,
  precoUnitario: preco,
  porQuilo,
  deNatal: true,
});

describe("encomenda que não vai mais pra cozinha não entra na produção", () => {
  it.each(["RECUSADA", "CANCELADA", "ENTREGUE", "PRONTA"])("%s fica de fora", (status) => {
    expect(aindaVaiProduzir(status)).toBe(false);
  });

  it.each(["PENDENTE", "APROVADA", "EM_PRODUCAO"])("%s entra", (status) => {
    expect(aindaVaiProduzir(status)).toBe(true);
  });

  it("o cancelamento não soma quilo nenhum na lista da cozinha", () => {
    const dias = producaoPorDia([
      enc({ id: "a", itens: [item("Rocambole com Requeijão e Bacon", 2, 99.9, true)] }),
      enc({ id: "b", status: "CANCELADA", itens: [item("Rocambole com Requeijão e Bacon", 10, 99.9, true)] }),
    ]);

    expect(dias).toHaveLength(1);
    expect(dias[0].linhas[0].quantidade.toNumber()).toBe(2);
    expect(dias[0].linhas[0].encomendas).toBe(1);
  });
});

describe("quilo e unidade nunca se misturam", () => {
  it("o mesmo nome em kg e em unidade vira DUAS linhas", () => {
    const dias = producaoPorDia([
      enc({
        itens: [item("Pudim Grande", 2, 70), item("Pudim Grande", 1.5, 70, true)],
      }),
    ]);

    expect(dias[0].linhas).toHaveLength(2);
    expect(dias[0].linhas.map((l) => l.porQuilo).sort()).toEqual([false, true]);
  });

  it("peso aparece com kg; unidade aparece sem", () => {
    expect(quantidadeLegivel(2.5, true)).toBe("2,5 kg");
    expect(quantidadeLegivel(3, false)).toBe("3");
  });

  it("peso redondo não vira 2,000 kg", () => {
    expect(quantidadeLegivel(2, true)).toBe("2 kg");
  });
});

describe("totais", () => {
  it("item por quilo: 2,5 kg a 99,90 dá 249,75", () => {
    expect(totalDaEncomenda([item("Rocambole", 2.5, 99.9, true)]).toFixed(2)).toBe("249.75");
  });

  it("mistura kg e unidade na mesma encomenda", () => {
    const total = totalDaEncomenda([
      item("Rocambole", 2, 99.9, true), // 199,80
      item("Pavê Ouro Branco", 1, 100), // 100,00
    ]);
    expect(total.toFixed(2)).toBe("299.80");
  });

  it("o total previsto ignora recusada e cancelada", () => {
    const total = totalPrevisto([
      enc({ itens: [item("Banoffe", 1, 85)] }),
      enc({ status: "RECUSADA", itens: [item("Banoffe", 10, 85)] }),
      enc({ status: "CANCELADA", itens: [item("Banoffe", 10, 85)] }),
    ]);
    expect(total.toFixed(2)).toBe("85.00");
  });

  it("mas conta a ENTREGUE — ela já é dinheiro da casa", () => {
    const total = totalPrevisto([enc({ status: "ENTREGUE", itens: [item("Banoffe", 1, 85)] })]);
    expect(total.toFixed(2)).toBe("85.00");
  });
});

describe("prazos e fuso", () => {
  it("08/12 até 15/12 são 7 dias", () => {
    expect(diasAte(new Date("2026-12-08T12:00:00Z"), "2026-12-15")).toBe(7);
  });

  /**
   * O banco guarda UTC. 2026-12-08T02:00Z ainda é dia 7 em São Paulo — se a conta usar a
   * data UTC, o painel diz "faltam 7 dias" num dia em que faltam 8, e alguém recusa uma
   * encomenda que ainda cabia.
   */
  it("02:00Z ainda é o dia anterior em São Paulo", () => {
    expect(diasAte(new Date("2026-12-08T02:00:00Z"), "2026-12-15")).toBe(8);
  });

  it("no próprio dia do prazo dá zero, e depois fica negativo", () => {
    expect(diasAte(new Date("2026-12-15T12:00:00Z"), "2026-12-15")).toBe(0);
    expect(diasAte(new Date("2026-12-16T12:00:00Z"), "2026-12-15")).toBe(-1);
  });

  it("salgados fecham antes dos doces", () => {
    const [salgados, doces] = prazosDeNatal(2026);
    expect(salgados.ate).toBe("2026-12-15");
    expect(doces.ate).toBe("2026-12-20");
    expect(salgados.ate < doces.ate).toBe(true);
  });

  it("a janela de retirada cobre a ceia e a virada", () => {
    const { de, ate } = janelaDeNatal(2026);
    expect(de <= "2026-12-24").toBe(true);
    expect(ate >= "2026-12-31").toBe(true);
  });
});

describe("agrupamento por dia", () => {
  it("dias saem em ordem e cada um com seus itens", () => {
    const dias = producaoPorDia([
      enc({ id: "a", retiradaEm: new Date("2026-12-24T13:00:00Z"), itens: [item("Banoffe", 1, 85)] }),
      enc({ id: "b", retiradaEm: new Date("2026-12-23T13:00:00Z"), itens: [item("Uvanoffe", 2, 90)] }),
      enc({ id: "c", retiradaEm: new Date("2026-12-24T16:00:00Z"), itens: [item("Banoffe", 3, 85)] }),
    ]);

    expect(dias.map((d) => d.dia)).toEqual(["2026-12-23", "2026-12-24"]);
    expect(dias[1].linhas[0].quantidade.toNumber()).toBe(4);
    expect(dias[1].linhas[0].encomendas).toBe(2);
  });

  /** Retirada às 23h de SP é 02:00Z do dia seguinte — não pode cair no dia errado. */
  it("retirada tarde da noite fica no dia certo de São Paulo", () => {
    const dias = producaoPorDia([
      enc({ retiradaEm: new Date("2026-12-25T02:00:00Z"), itens: [item("Pudim Grande", 1, 70)] }),
    ]);
    expect(dias[0].dia).toBe("2026-12-24");
  });
});

/**
 * INCIDENTE 08/12 — achado em producao no mesmo dia do deploy.
 *
 * O "Pudim de Leite Condensado" foi renomeado para "Pudim Pequeno" (e o preco subiu pra
 * 35,00) porque ele E o pequeno do panfleto de Natal. No caminho, ganhou a marca do
 * cardapio de Natal. So que ele e item do ano todo: tinha 42 vendas e 5 encomendas de
 * historico. A segunda porta da busca, que procura pelo ITEM em qualquer data, trouxe
 * cinco encomendas de setembro e outubro de volta como se fossem de Natal — e tres delas
 * estavam ENTREGUE, entao entraram no total previsto. A previsao inflava em silencio.
 *
 * A marca foi removida do pudim, mas o buraco era da consulta: marcar qualquer produto do
 * ano todo refaria o estrago. Dai o piso da temporada.
 */
describe("marcar produto do ano todo nao pode ressuscitar historico", () => {
  it("a temporada comeca antes dos prazos, com folga", () => {
    const inicio = temporadaDeNatal(2026);
    expect(inicio).toBe("2026-11-01");
    // Precisa abrir antes dos dois prazos, senao o piso barraria encomenda legitima.
    for (const prazo of prazosDeNatal(2026)) {
      expect(inicio < prazo.ate).toBe(true);
    }
    // E depois do pico anterior, senao nao barra historico nenhum.
    expect(inicio > "2026-10-31").toBe(true);
  });

  it("a segunda porta da consulta exige o piso da temporada", () => {
    const servico = fs.readFileSync(
      path.join(process.cwd(), "src/server/services/natal.service.ts"),
      "utf8",
    );
    // O item do cardapio de Natal nunca vem sozinho: vem sempre com o piso de createdAt.
    expect(servico).toMatch(/temporadaDeNatal/);
    const porta = servico.slice(servico.indexOf("AND: ["), servico.indexOf("AND: [") + 320);
    expect(porta).toMatch(/createdAt.*gte.*temporadaDeNatal/s);
    expect(porta).toMatch(/MARCA_CARDAPIO_NATAL/);
  });
});
