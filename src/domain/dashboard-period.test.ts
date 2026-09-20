import { describe, it, expect } from "vitest";
import {
  lerPeriodoKey,
  resolverPeriodo,
  alvoDoPeriodo,
  pctDoAlvo,
  faltaParaBreakEven,
  projecaoDoMes,
} from "./dashboard-period";

/** 20/09/2026, 14:00 — um sábado, meio do mês. */
const AGORA = new Date(2026, 8, 20, 14, 0, 0);

describe("lerPeriodoKey", () => {
  it.each([["7d"], ["30d"], ["custom"], ["mes"]])("aceita %s", (k) => {
    expect(lerPeriodoKey(k)).toBe(k);
  });

  it.each([[undefined], [null], [""], ["  "], ["ontem"], ["90d"]])(
    "%s cai no mês corrente em vez de quebrar",
    (v) => {
      expect(lerPeriodoKey(v as never)).toBe("mes");
    },
  );

  it("não se importa com caixa nem espaço", () => {
    expect(lerPeriodoKey("  7D  ")).toBe("7d");
  });
});

describe("resolverPeriodo", () => {
  it("7 dias termina hoje e cobre 7 dias, contando hoje", () => {
    const p = resolverPeriodo("7d", AGORA);
    expect(p.dias).toBe(7);
    expect(p.from.getDate()).toBe(14); // 14..20 = 7 dias
    expect(p.to.getDate()).toBe(20);
    expect(p.mesCorrente).toBe(false);
  });

  it("30 dias atravessa o mês anterior", () => {
    const p = resolverPeriodo("30d", AGORA);
    expect(p.dias).toBe(30);
    expect(p.from.getMonth()).toBe(7); // agosto
  });

  it("mês corrente vai do dia 1 ao último dia", () => {
    const p = resolverPeriodo("mes", AGORA);
    expect(p.from.getDate()).toBe(1);
    expect(p.from.getMonth()).toBe(8);
    expect(p.to.getDate()).toBe(30); // setembro tem 30
    expect(p.mesCorrente).toBe(true);
  });

  it("o começo do período é meia-noite e o fim é o último milissegundo", () => {
    const p = resolverPeriodo("mes", AGORA);
    expect([p.from.getHours(), p.from.getMinutes(), p.from.getSeconds()]).toEqual([0, 0, 0]);
    expect([p.to.getHours(), p.to.getMinutes(), p.to.getSeconds()]).toEqual([23, 59, 59]);
  });

  describe("personalizado", () => {
    it("usa o intervalo quando ele é válido", () => {
      const p = resolverPeriodo("custom", AGORA, { de: "2026-09-05", ate: "2026-09-06" });
      expect(p.key).toBe("custom");
      expect(p.dias).toBe(2);
      expect(p.mesCorrente).toBe(false);
    });

    it.each([
      ["sem datas", { de: null, ate: null }],
      ["só uma data", { de: "2026-09-05", ate: null }],
      ["data inválida", { de: "não é data", ate: "2026-09-06" }],
      ["invertido", { de: "2026-09-10", ate: "2026-09-01" }],
    ])("%s cai no mês corrente em vez de devolver janela sem sentido", (_, custom) => {
      const p = resolverPeriodo("custom", AGORA, custom as never);
      expect(p.mesCorrente).toBe(true);
      expect(p.from.getDate()).toBe(1);
    });

    it("a data é lida como LOCAL, não UTC — 06/09 começa em 06/09", () => {
      // regressão: `new Date("2026-09-06")` é UTC; com setHours local isso andava um dia
      // para trás em fuso atrás de UTC. Pedindo 06 a 13, o painel somava 05 e perdia 13.
      const p = resolverPeriodo("custom", AGORA, { de: "2026-09-06", ate: "2026-09-13" });
      expect(p.from.getDate()).toBe(6);
      expect(p.from.getMonth()).toBe(8);
      expect(p.to.getDate()).toBe(13);
      expect(p.dias).toBe(8);
    });

    it.each([["06/09/2026"], ["2026-9-6"], ["2026-09-06T10:00:00Z"], ["amanhã"]])(
      "formato %s não é aceito às cegas",
      (v) => {
        const p = resolverPeriodo("custom", AGORA, { de: v, ate: "2026-09-13" });
        expect(p.mesCorrente).toBe(true);
      },
    );

    it("um único dia continua sendo um dia", () => {
      const p = resolverPeriodo("custom", AGORA, { de: "2026-09-06", ate: "2026-09-06" });
      expect(p.dias).toBe(1);
    });
  });
});

describe("alvoDoPeriodo", () => {
  it("o mês corrente usa o alvo mensal cheio", () => {
    const p = resolverPeriodo("mes", AGORA);
    expect(alvoDoPeriodo(30000, p)).toBe(30000);
  });

  it("7 dias rateia o alvo — senão todo dia pareceria catástrofe", () => {
    const p = resolverPeriodo("7d", AGORA);
    expect(alvoDoPeriodo(30000, p)).toBe(7000);
  });

  it("30 dias rateados dão o alvo cheio", () => {
    const p = resolverPeriodo("30d", AGORA);
    expect(alvoDoPeriodo(30000, p)).toBe(30000);
  });

  it.each([[0], [-1], [Number.NaN]])("alvo %s não vira percentual maluco", (v) => {
    expect(alvoDoPeriodo(v, resolverPeriodo("mes", AGORA))).toBe(0);
  });
});

describe("pctDoAlvo", () => {
  it("setembro real: 9.378,47 de 30.000 = 31,3%", () => {
    expect(pctDoAlvo(9378.47, 30000)).toBe(31.3);
  });

  it("sem alvo definido não há percentual a mostrar", () => {
    expect(pctDoAlvo(1000, 0)).toBeNull();
  });

  it("acima do alvo passa de 100 sem travar", () => {
    expect(pctDoAlvo(45000, 30000)).toBe(150);
  });
});

describe("faltaParaBreakEven", () => {
  it("setembro real: custo fixo 6.350 e CMV 0,49 → faltam 3.072,51", () => {
    // 6350 / 0,51 = 12.450,98 de receita necessária; menos os 9.378,47 já feitos.
    const falta = faltaParaBreakEven(6350, 9378.47, 0.49);
    expect(falta).toBe(3072.51);
  });

  it("quando a margem já cobre o custo fixo, não falta nada", () => {
    expect(faltaParaBreakEven(6350, 20000, 0.49)).toBe(0);
  });

  it.each([[0], [1], [1.2], [49], [Number.NaN]])(
    "CMV %s não é fração válida — não dá para projetar margem",
    (cmv) => {
      expect(faltaParaBreakEven(6350, 1000, cmv)).toBeNull();
    },
  );

  it("recusa percentual passado por engano: 49 não é 49%, é 4900%", () => {
    // guarda contra a confusão que já aconteceu ao ligar o painel: DrePeriod.cmvPct
    // é fração, e tratá-lo como percentual dava um break-even quase igual ao custo fixo.
    expect(faltaParaBreakEven(6350, 9378.47, 49)).toBeNull();
  });
});

describe("projecaoDoMes", () => {
  it("no dia 20 com 9.378,47 projeta ~14.068 para os 30 dias", () => {
    const p = resolverPeriodo("mes", AGORA);
    const proj = projecaoDoMes(9378.47, AGORA, p);
    expect(proj).toBeCloseTo(14067.71, 1);
  });

  it("não projeta fora do mês corrente", () => {
    const p = resolverPeriodo("7d", AGORA);
    expect(projecaoDoMes(9378.47, AGORA, p)).toBeNull();
  });

  it("não projeta no dia 1 — um dia não é ritmo", () => {
    const dia1 = new Date(2026, 8, 1, 10, 0, 0);
    expect(projecaoDoMes(500, dia1, resolverPeriodo("mes", dia1))).toBeNull();
  });

  it("sem receita não há o que projetar", () => {
    const p = resolverPeriodo("mes", AGORA);
    expect(projecaoDoMes(0, AGORA, p)).toBeNull();
  });
});
