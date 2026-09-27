import { describe, it, expect } from "vitest";
import {
  FILTROS_DE_HOJE,
  contarHoje,
  filtrarHoje,
  lerFiltro,
  ROTULO_DO_FILTRO,
  type ListasDeHoje,
} from "./hoje-filtro";
import type { OperationalOrderStatus } from "./operational-order";

type Item = { id: string; status: OperationalOrderStatus };
const i = (id: string, status: OperationalOrderStatus): Item => ({ id, status });

/**
 * Cenário com uma armadilha de propósito: `atrasado-pronto` está ATRASADO **e** PRONTO.
 * Ele tem de aparecer nos dois filtros — "Atrasados" é bucket de data, não estado.
 */
const LISTAS: ListasDeHoje<Item> = {
  today: [
    i("t1", "RECEBIDO"),
    i("t2", "CONFIRMADO"),
    i("t3", "EM_PRODUCAO"),
    i("t4", "EM_PRODUCAO"),
    i("t5", "PRONTO"),
    i("t6", "EM_ENTREGA"),
  ],
  overdue: [i("atrasado-pronto", "PRONTO"), i("atrasado-prod", "EM_PRODUCAO")],
  review: [i("div1", "EM_PRODUCAO")],
  completedToday: [i("c1", "ENTREGUE"), i("c2", "ENTREGUE")],
};

const ids = (arr: Item[]) => arr.map((x) => x.id).sort();

describe("lerFiltro — qualquer lixo vira 'sem filtro'", () => {
  it("aceita os sete filtros conhecidos", () => {
    for (const f of FILTROS_DE_HOJE) expect(lerFiltro(f)).toBe(f);
  });

  it("normaliza caixa e espaço", () => {
    expect(lerFiltro("  PRONTOS ")).toBe("prontos");
    expect(lerFiltro("Producao")).toBe("producao");
  });

  it("recusa qualquer outra coisa", () => {
    for (const v of [null, undefined, "", "   ", "entregue", "lixo", 1, {}, [], true]) {
      expect(lerFiltro(v), JSON.stringify(v)).toBeNull();
    }
  });
});

describe("cada filtro devolve o conjunto certo", () => {
  it("aguardando cobre RECEBIDO e CONFIRMADO — para a cozinha são a mesma coisa", () => {
    expect(ids(filtrarHoje(LISTAS, "aguardando"))).toEqual(["t1", "t2"]);
  });

  it("producao, prontos e entrega varrem a fila ATIVA INTEIRA (hoje + atrasados)", () => {
    expect(ids(filtrarHoje(LISTAS, "producao"))).toEqual(["atrasado-prod", "t3", "t4"]);
    expect(ids(filtrarHoje(LISTAS, "prontos"))).toEqual(["atrasado-pronto", "t5"]);
    expect(ids(filtrarHoje(LISTAS, "entrega"))).toEqual(["t6"]);
  });

  it("atrasados é BUCKET de data, não estado", () => {
    expect(ids(filtrarHoje(LISTAS, "atrasados"))).toEqual(["atrasado-prod", "atrasado-pronto"]);
  });

  it("concluidos traz os entregues de hoje", () => {
    expect(ids(filtrarHoje(LISTAS, "concluidos"))).toEqual(["c1", "c2"]);
  });

  it("revisao traz só os divergentes", () => {
    expect(ids(filtrarHoje(LISTAS, "revisao"))).toEqual(["div1"]);
  });
});

describe("as sobreposições são intencionais, e precisam estar documentadas por teste", () => {
  /**
   * O pedido atrasado E pronto aparece nos DOIS cartões. É o comportamento certo: ele é o
   * mais urgente da casa, e some justamente de quem filtra por "Prontos" se a gente
   * tratasse atraso como se fosse um estado.
   */
  it("um atrasado também aparece no filtro do seu estado", () => {
    expect(ids(filtrarHoje(LISTAS, "atrasados"))).toContain("atrasado-pronto");
    expect(ids(filtrarHoje(LISTAS, "prontos"))).toContain("atrasado-pronto");
  });

  it("somar os sete cartões NÃO dá o total — e nunca deu", () => {
    const soma = FILTROS_DE_HOJE.reduce((a, f) => a + contarHoje(LISTAS, f), 0);
    const distintos = new Set([
      ...LISTAS.today,
      ...LISTAS.overdue,
      ...LISTAS.review,
      ...LISTAS.completedToday,
    ]).size;
    expect(soma).toBeGreaterThan(distintos);
  });

  it("divergente NUNCA entra em filtro de estado, mesmo tendo status", () => {
    // `div1` é EM_PRODUCAO, mas está fora da fila ativa.
    expect(ids(filtrarHoje(LISTAS, "producao"))).not.toContain("div1");
  });

  it("concluído NUNCA entra em filtro de estado nem em atrasados", () => {
    for (const f of ["aguardando", "producao", "prontos", "entrega", "atrasados"] as const) {
      expect(ids(filtrarHoje(LISTAS, f)), f).not.toContain("c1");
    }
  });
});

/**
 * O INVARIANTE DA TELA: o número do cartão é o tamanho da lista que o clique abre.
 *
 * Se divergir, o operador perde a confiança na tela inteira — e num domingo de pico ele
 * não tem tempo de descobrir se o errado é o número ou a lista.
 */
describe("o contador e a lista não podem discordar", () => {
  it("para TODO filtro, contador === tamanho da lista", () => {
    for (const f of FILTROS_DE_HOJE) {
      expect(contarHoje(LISTAS, f), f).toBe(filtrarHoje(LISTAS, f).length);
    }
  });

  it("vale também com listas vazias", () => {
    const vazio: ListasDeHoje<Item> = { today: [], overdue: [], review: [], completedToday: [] };
    for (const f of FILTROS_DE_HOJE) {
      expect(contarHoje(vazio, f), f).toBe(0);
      expect(filtrarHoje(vazio, f)).toEqual([]);
    }
  });

  it("todo filtro tem rótulo legível", () => {
    for (const f of FILTROS_DE_HOJE) expect(ROTULO_DO_FILTRO[f].length).toBeGreaterThan(2);
  });
});
