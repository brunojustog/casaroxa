import { describe, it, expect } from "vitest";
import {
  elegivelParaPontoParceiro,
  destinoDeItemSobEncomenda,
} from "./public-order-destination";

/**
 * RC3-A.1 §5/§6/§7 — para onde vai o "Encomendar" de um item público.
 *
 * O invariante que estes testes existem para proteger: `/encomenda/assados` é o fluxo
 * da COZINHA. Nenhum item do Empório, congelado, Casa & Churrasco ou Minas sob
 * encomenda pode apontar para lá — por mais que o `status` diga SOB_ENCOMENDA.
 * Status operacional não define casa comercial.
 */

const item = (category: string, requiresKitchen = true, sobEncomenda = true) => ({
  category,
  requiresKitchen,
  sobEncomenda,
});

const COZINHA = ["FRANGO", "COSTELA", "SUINOS", "ACOMPANHAMENTOS", "BEBIDAS", "EXTRAS", "COMBOS"];
const FORA_DA_COZINHA = ["EMPORIO", "CONGELADOS", "CASA_CHURRASCO"];

describe("destinoDeItemSobEncomenda — invariante de roteamento", () => {
  it("famílias da cozinha vão para o fluxo avançado de assados", () => {
    for (const c of COZINHA) {
      expect(destinoDeItemSobEncomenda(item(c, true))).toEqual({
        tipo: "rota",
        href: "/encomenda/assados",
        rotulo: "Fazer encomenda",
      });
    }
  });

  it("NENHUMA família de prateleira aponta para /encomenda/assados", () => {
    for (const c of FORA_DA_COZINHA) {
      for (const viagemAberta of [false, true]) {
        const d = destinoDeItemSobEncomenda(item(c, false), { viagemAberta });
        if (d.tipo === "rota") expect(d.href).not.toBe("/encomenda/assados");
      }
    }
  });

  it("congelados e Casa & Churrasco levam à sua âncora no Empório", () => {
    expect(destinoDeItemSobEncomenda(item("CONGELADOS", false))).toEqual({
      tipo: "rota",
      href: "/emporio#congelados",
      rotulo: "Ver no Empório",
    });
    expect(destinoDeItemSobEncomenda(item("CASA_CHURRASCO", false))).toEqual({
      tipo: "rota",
      href: "/emporio#casa-churrasco",
      rotulo: "Ver no Empório",
    });
  });

  it("prateleira de família nova cai no Empório, nunca nos assados", () => {
    const d = destinoDeItemSobEncomenda(item("FAMILIA_QUE_AINDA_NAO_EXISTE", false));
    expect(d).toEqual({ tipo: "rota", href: "/emporio", rotulo: "Ver no Empório" });
  });

  it("o status não decide nada — a categoria decide", () => {
    // Mesmo item "sob encomenda" nas duas famílias: destinos diferentes.
    expect(destinoDeItemSobEncomenda(item("SUINOS", true)).tipo).toBe("rota");
    const emporio = destinoDeItemSobEncomenda(item("EMPORIO", false), { viagemAberta: false });
    expect(emporio.tipo).toBe("indisponivel");
  });
});

describe("destinoDeItemSobEncomenda — Minas depende de viagem aberta", () => {
  it("SEM viagem: nenhum CTA, só o fato", () => {
    const d = destinoDeItemSobEncomenda(item("EMPORIO", false), { viagemAberta: false });
    expect(d.tipo).toBe("indisponivel");
    if (d.tipo === "indisponivel") {
      expect(d.aviso).toMatch(/viagem/i);
      expect(d.aviso).not.toMatch(/http|\/encomenda|\/emporio/);
    }
  });

  it("COM viagem: leva ao fluxo de encomenda do Empório", () => {
    expect(destinoDeItemSobEncomenda(item("EMPORIO", false), { viagemAberta: true })).toEqual({
      tipo: "rota",
      href: "/emporio/encomenda",
      rotulo: "Encomendar na próxima viagem",
    });
  });

  it("sem contexto, assume o caso conservador (sem viagem)", () => {
    expect(destinoDeItemSobEncomenda(item("EMPORIO", false)).tipo).toBe("indisponivel");
  });
});

describe("elegivelParaPontoParceiro — semântica histórica", () => {
  it("só CONGELADOS, como sempre foi", () => {
    expect(elegivelParaPontoParceiro({ category: "CONGELADOS" })).toBe(true);
    for (const c of ["FRANGO", "COSTELA", "ACOMPANHAMENTOS", "EMPORIO", "CASA_CHURRASCO"]) {
      expect(elegivelParaPontoParceiro({ category: c })).toBe(false);
    }
  });

  it("um catálogo de cozinha não tem NENHUM item elegível a ponto", () => {
    const catalogo = COZINHA.map((c) => ({ category: c }));
    expect(catalogo.some(elegivelParaPontoParceiro)).toBe(false);
  });
});

describe("precondição explícita: pronta entrega nunca fica indisponível (§14/§15)", () => {
  it("EMPORIO ATIVO de prateleira devolve compra_normal, mesmo sem viagem", () => {
    const pronta = { category: "EMPORIO", requiresKitchen: false, sobEncomenda: false };
    expect(destinoDeItemSobEncomenda(pronta, { viagemAberta: false })).toEqual({
      tipo: "compra_normal",
    });
  });

  it("nenhuma família de pronta entrega vira 'indisponivel' por falta de viagem", () => {
    for (const c of [...COZINHA, ...FORA_DA_COZINHA]) {
      const d = destinoDeItemSobEncomenda(
        { category: c, requiresKitchen: false, sobEncomenda: false },
        { viagemAberta: false },
      );
      expect(d.tipo).toBe("compra_normal");
    }
  });

  it("a mesma categoria muda de resposta conforme sobEncomenda — a precondição é do tipo", () => {
    const base = { category: "EMPORIO", requiresKitchen: false };
    expect(destinoDeItemSobEncomenda({ ...base, sobEncomenda: false }).tipo).toBe("compra_normal");
    expect(destinoDeItemSobEncomenda({ ...base, sobEncomenda: true }).tipo).toBe("indisponivel");
  });
});
