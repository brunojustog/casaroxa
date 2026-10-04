import { describe, it, expect } from "vitest";
import {
  MINUTOS_PADRAO_DE_ENTREGA,
  calcularEntregaPrevista,
  ehSuposicao,
  minutosParaEntrega,
  ordenarPorEntrega,
} from "./entrega-prevista";

const em = (iso: string) => new Date(iso);
const ENTRADA = "2026-10-04T12:00:00.000Z";

describe("a escada: agendado ganha de estimado, estimado ganha do padrao", () => {
  it("encomenda com hora combinada usa a hora combinada", () => {
    const r = calcularEntregaPrevista({
      requestedFor: "2026-10-04T21:00:00.000Z",
      occurredAt: ENTRADA,
      progressEstimateMinutes: 45,
    });
    expect(r.quando.toISOString()).toBe("2026-10-04T21:00:00.000Z");
    expect(r.fonte).toBe("AGENDADA");
  });

  it("sem agendamento, usa a estimativa que o cliente viu", () => {
    const r = calcularEntregaPrevista({ occurredAt: ENTRADA, progressEstimateMinutes: 45 });
    expect(r.quando.toISOString()).toBe("2026-10-04T12:45:00.000Z");
    expect(r.fonte).toBe("ESTIMADA");
  });

  it("sem nada, 30 minutos a partir da entrada (regra do Bruno)", () => {
    const r = calcularEntregaPrevista({ occurredAt: ENTRADA });
    expect(r.quando.toISOString()).toBe("2026-10-04T12:30:00.000Z");
    expect(r.fonte).toBe("PADRAO");
    expect(MINUTOS_PADRAO_DE_ENTREGA).toBe(30);
  });

  /**
   * O agendamento vence MESMO quando é mais tarde que a estimativa. Se invertesse, uma
   * encomenda das 18h viraria urgente ao meio-dia e empurraria para baixo o pedido que
   * realmente sai agora.
   */
  it("agendamento distante nao e rebaixado por uma estimativa curta", () => {
    const r = calcularEntregaPrevista({
      requestedFor: "2026-10-04T23:00:00.000Z",
      occurredAt: ENTRADA,
      progressEstimateMinutes: 10,
    });
    expect(r.fonte).toBe("AGENDADA");
    expect(r.quando.toISOString()).toBe("2026-10-04T23:00:00.000Z");
  });
});

describe("entradas ruins caem no padrao em vez de quebrar a tela", () => {
  it("data agendada invalida nao vira NaN no painel", () => {
    const r = calcularEntregaPrevista({ requestedFor: "nao e data", occurredAt: ENTRADA });
    expect(Number.isNaN(r.quando.getTime())).toBe(false);
    expect(r.fonte).toBe("PADRAO");
  });

  it("estimativa zero, negativa ou nula nao conta como estimativa", () => {
    for (const v of [0, -10, null, undefined]) {
      const r = calcularEntregaPrevista({ occurredAt: ENTRADA, progressEstimateMinutes: v });
      expect(r.fonte, String(v)).toBe("PADRAO");
      expect(r.quando.toISOString()).toBe("2026-10-04T12:30:00.000Z");
    }
  });

  it("aceita string ou Date, sem diferenca", () => {
    const a = calcularEntregaPrevista({ occurredAt: ENTRADA });
    const b = calcularEntregaPrevista({ occurredAt: em(ENTRADA) });
    expect(a.quando.toISOString()).toBe(b.quando.toISOString());
  });
});

describe("a tela precisa saber o que e compromisso e o que e chute", () => {
  it("so o padrao e suposicao", () => {
    expect(ehSuposicao("PADRAO")).toBe(true);
    expect(ehSuposicao("AGENDADA")).toBe(false);
    expect(ehSuposicao("ESTIMADA")).toBe(false);
  });
});

describe("ordem da fila", () => {
  type P = { id: string; quando: Date };
  const p = (id: string, iso: string): P => ({ id, quando: em(iso) });

  it("mais cedo primeiro", () => {
    const lista = [
      p("tarde", "2026-10-04T18:00:00.000Z"),
      p("cedo", "2026-10-04T12:00:00.000Z"),
      p("meio", "2026-10-04T15:00:00.000Z"),
    ];
    expect(ordenarPorEntrega(lista, (x) => x.quando, (x) => x.id).map((x) => x.id)).toEqual([
      "cedo",
      "meio",
      "tarde",
    ]);
  });

  /**
   * O painel recarrega a cada 5s. Dois pedidos na mesma hora trocando de lugar a cada
   * atualizacao fazem a cozinheira perder a linha de onde estava — por isso o desempate
   * e estavel, nao a ordem que o banco devolveu.
   */
  it("empate nao muda de lugar entre atualizacoes", () => {
    const mesmaHora = "2026-10-04T12:00:00.000Z";
    const a = [p("b", mesmaHora), p("a", mesmaHora), p("c", mesmaHora)];
    const b = [p("c", mesmaHora), p("b", mesmaHora), p("a", mesmaHora)];
    const ids = (l: P[]) => ordenarPorEntrega(l, (x) => x.quando, (x) => x.id).map((x) => x.id);
    expect(ids(a)).toEqual(ids(b));
    expect(ids(a)).toEqual(["a", "b", "c"]);
  });

  it("nao altera a lista recebida", () => {
    const lista = [p("z", "2026-10-04T18:00:00.000Z"), p("a", "2026-10-04T12:00:00.000Z")];
    ordenarPorEntrega(lista, (x) => x.quando, (x) => x.id);
    expect(lista.map((x) => x.id)).toEqual(["z", "a"]);
  });

  it("lista vazia nao quebra", () => {
    expect(ordenarPorEntrega([], () => new Date(), () => "")).toEqual([]);
  });
});

describe("falta quanto", () => {
  const agora = em("2026-10-04T12:00:00.000Z");

  it("conta pra frente e pra tras", () => {
    expect(minutosParaEntrega(em("2026-10-04T12:20:00.000Z"), agora)).toBe(20);
    expect(minutosParaEntrega(em("2026-10-04T11:45:00.000Z"), agora)).toBe(-15);
    expect(minutosParaEntrega(agora, agora)).toBe(0);
  });
});
