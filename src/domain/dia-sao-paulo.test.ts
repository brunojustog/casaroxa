import { describe, it, expect } from "vitest";
import {
  chaveDoDiaSP,
  inicioDoDiaSP,
  fimDoDiaSP,
  intervaloDoMesSP,
  diasDoMes,
  diaDaSemanaSP,
  fimDeSemanaDoMes,
} from "./dia-sao-paulo";

/**
 * REGRESSÃO do bug conhecido do /relatorios (report.service.ts:571).
 *
 * Lá, `new Date("2026-09-13")` é lido como meia-noite UTC e depois normalizado com
 * `setHours` local — em fuso atrás de UTC o intervalo anda um dia para trás, e o
 * relatório "retorna um dia a menos". Nada aqui pode repetir isso.
 */

describe("chaveDoDiaSP — a que dia o instante pertence, visto de São Paulo", () => {
  it("meio-dia é trivial", () => {
    expect(chaveDoDiaSP(new Date("2026-09-13T15:00:00Z"))).toBe("2026-09-13");
  });

  it("03:00Z é o começo do dia em SP — pertence ao mesmo dia", () => {
    expect(chaveDoDiaSP(new Date("2026-09-13T03:00:00Z"))).toBe("2026-09-13");
  });

  it("02:59Z ainda é a noite do dia ANTERIOR em SP", () => {
    // 23:59 de 12/09 em São Paulo. Agrupar por data UTC jogaria para 13/09.
    expect(chaveDoDiaSP(new Date("2026-09-13T02:59:00Z"))).toBe("2026-09-12");
  });

  it("uma venda das 22h de sábado não vaza para domingo", () => {
    // 22:00 de sábado 19/09 em SP = 01:00Z de domingo 20/09.
    expect(chaveDoDiaSP(new Date("2026-09-20T01:00:00Z"))).toBe("2026-09-19");
    expect(diaDaSemanaSP(chaveDoDiaSP(new Date("2026-09-20T01:00:00Z")))).toBe(6);
  });
});

describe("inicioDoDiaSP / fimDoDiaSP", () => {
  it("o dia 13 começa às 03:00Z e termina no começo do 14", () => {
    expect(inicioDoDiaSP("2026-09-13").toISOString()).toBe("2026-09-13T03:00:00.000Z");
    expect(fimDoDiaSP("2026-09-13").toISOString()).toBe("2026-09-14T03:00:00.000Z");
  });

  it("o intervalo [início, fim) contém a noite toda e nada do dia seguinte", () => {
    const de = inicioDoDiaSP("2026-09-13");
    const ate = fimDoDiaSP("2026-09-13");
    const noite = new Date("2026-09-14T02:30:00Z"); // 23:30 de 13/09 em SP
    const madrugadaSeguinte = new Date("2026-09-14T03:30:00Z"); // 00:30 de 14/09 em SP
    expect(noite >= de && noite < ate).toBe(true);
    expect(madrugadaSeguinte >= de && madrugadaSeguinte < ate).toBe(false);
  });

  it("pedir de 06 a 13 cobre os dois extremos — não anda um dia para trás", () => {
    // É exatamente o sintoma relatado no /relatorios.
    const de = inicioDoDiaSP("2026-09-06");
    const ate = fimDoDiaSP("2026-09-13");
    const cedoNoPrimeiro = new Date("2026-09-06T03:30:00Z"); // 00:30 de 06/09 SP
    const tardeNoUltimo = new Date("2026-09-14T01:00:00Z"); // 22:00 de 13/09 SP
    const vesperaDoPrimeiro = new Date("2026-09-06T02:00:00Z"); // 23:00 de 05/09 SP
    expect(cedoNoPrimeiro >= de).toBe(true);
    expect(tardeNoUltimo < ate).toBe(true);
    expect(vesperaDoPrimeiro >= de).toBe(false);
  });

  it("recusa formato que não seja YYYY-MM-DD em vez de inventar uma data", () => {
    expect(() => inicioDoDiaSP("13/09/2026")).toThrow();
    expect(() => inicioDoDiaSP("2026-9-6")).toThrow();
  });
});

describe("intervaloDoMesSP", () => {
  it("setembro de 2026 vai de 01/09 03:00Z a 01/10 03:00Z", () => {
    const { de, ate } = intervaloDoMesSP(2026, 9);
    expect(de.toISOString()).toBe("2026-09-01T03:00:00.000Z");
    expect(ate.toISOString()).toBe("2026-10-01T03:00:00.000Z");
  });

  it("dezembro vira o ano corretamente", () => {
    const { ate } = intervaloDoMesSP(2026, 12);
    expect(ate.getUTCFullYear()).toBe(2027);
    expect(ate.getUTCMonth()).toBe(0);
  });

  it("a última venda do mês, às 23h do dia 30, ainda é de setembro", () => {
    const { de, ate } = intervaloDoMesSP(2026, 9);
    const ultima = new Date("2026-10-01T02:00:00Z"); // 23:00 de 30/09 em SP
    expect(ultima >= de && ultima < ate).toBe(true);
  });
});

describe("diasDoMes e diaDaSemanaSP", () => {
  it("setembro de 2026 tem 30 dias", () => {
    expect(diasDoMes(2026, 9)).toHaveLength(30);
    expect(diasDoMes(2026, 9)[0]).toBe("2026-09-01");
    expect(diasDoMes(2026, 9)[29]).toBe("2026-09-30");
  });

  it("fevereiro bissexto tem 29", () => {
    expect(diasDoMes(2024, 2)).toHaveLength(29);
  });

  it.each([
    ["2026-09-19", 6, "sábado"],
    ["2026-09-20", 0, "domingo"],
    ["2026-09-21", 1, "segunda"],
  ])("%s é %i (%s)", (dia, dow) => {
    expect(diaDaSemanaSP(dia)).toBe(dow);
  });
});

describe("fimDeSemanaDoMes", () => {
  const fds = fimDeSemanaDoMes(2026, 9);

  it("agrupa sábado com o domingo seguinte", () => {
    const comDois = fds.filter((f) => f.dias.length === 2);
    expect(comDois.length).toBeGreaterThanOrEqual(3);
    for (const f of comDois) {
      expect(diaDaSemanaSP(f.dias[0])).toBe(6);
      expect(diaDaSemanaSP(f.dias[1])).toBe(0);
    }
  });

  it("nenhum dia de fim de semana fica de fora", () => {
    const agrupados = new Set(fds.flatMap((f) => f.dias));
    const esperados = diasDoMes(2026, 9).filter((d) => [0, 6].includes(diaDaSemanaSP(d)));
    expect([...agrupados].sort()).toEqual(esperados.sort());
  });

  it("rotula de forma legível", () => {
    expect(fds.some((f) => /^\d{2}–\d{2}\/09$/.test(f.label))).toBe(true);
  });

  it("um domingo que abre o mês entra sozinho em vez de sumir", () => {
    // 01/11/2026 é um domingo.
    const nov = fimDeSemanaDoMes(2026, 11);
    expect(nov[0].dias).toEqual(["2026-11-01"]);
    expect(nov[0].label).toBe("01/11");
  });
});
