import { describe, it, expect } from "vitest";
import {
  elegivelParaPontoParceiro,
  publicOrderDestination,
} from "./public-order-destination";

/**
 * RC3-A.1 §5/§6/§7 — para onde vai o "Encomendar" de um item público.
 *
 * O invariante que estes testes existem para proteger: `/encomenda/assados` é o fluxo
 * da COZINHA. Nenhum item do Empório, congelado, Casa & Churrasco ou Minas sob
 * encomenda pode apontar para lá — por mais que o `status` diga SOB_ENCOMENDA.
 * Status operacional não define casa comercial.
 */

const item = (category: string, requiresKitchen = true) => ({ category, requiresKitchen });

const COZINHA = ["FRANGO", "COSTELA", "SUINOS", "ACOMPANHAMENTOS", "BEBIDAS", "EXTRAS", "COMBOS"];
const FORA_DA_COZINHA = ["EMPORIO", "CONGELADOS", "CASA_CHURRASCO"];

describe("publicOrderDestination — invariante de roteamento", () => {
  it("famílias da cozinha vão para o fluxo avançado de assados", () => {
    for (const c of COZINHA) {
      expect(publicOrderDestination(item(c, true))).toEqual({
        tipo: "rota",
        href: "/encomenda/assados",
        rotulo: "Fazer encomenda",
      });
    }
  });

  it("NENHUMA família de prateleira aponta para /encomenda/assados", () => {
    for (const c of FORA_DA_COZINHA) {
      for (const viagemAberta of [false, true]) {
        const d = publicOrderDestination(item(c, false), { viagemAberta });
        if (d.tipo === "rota") expect(d.href).not.toBe("/encomenda/assados");
      }
    }
  });

  it("congelados e Casa & Churrasco levam à sua âncora no Empório", () => {
    expect(publicOrderDestination(item("CONGELADOS", false))).toEqual({
      tipo: "rota",
      href: "/emporio#congelados",
      rotulo: "Ver no Empório",
    });
    expect(publicOrderDestination(item("CASA_CHURRASCO", false))).toEqual({
      tipo: "rota",
      href: "/emporio#casa-churrasco",
      rotulo: "Ver no Empório",
    });
  });

  it("prateleira de família nova cai no Empório, nunca nos assados", () => {
    const d = publicOrderDestination(item("FAMILIA_QUE_AINDA_NAO_EXISTE", false));
    expect(d).toEqual({ tipo: "rota", href: "/emporio", rotulo: "Ver no Empório" });
  });

  it("o status não decide nada — a categoria decide", () => {
    // Mesmo item "sob encomenda" nas duas famílias: destinos diferentes.
    expect(publicOrderDestination(item("SUINOS", true)).tipo).toBe("rota");
    const emporio = publicOrderDestination(item("EMPORIO", false), { viagemAberta: false });
    expect(emporio.tipo).toBe("indisponivel");
  });
});

describe("publicOrderDestination — Minas depende de viagem aberta", () => {
  it("SEM viagem: nenhum CTA, só o fato", () => {
    const d = publicOrderDestination(item("EMPORIO", false), { viagemAberta: false });
    expect(d.tipo).toBe("indisponivel");
    if (d.tipo === "indisponivel") {
      expect(d.aviso).toMatch(/viagem/i);
      expect(d.aviso).not.toMatch(/http|\/encomenda|\/emporio/);
    }
  });

  it("COM viagem: leva ao fluxo de encomenda do Empório", () => {
    expect(publicOrderDestination(item("EMPORIO", false), { viagemAberta: true })).toEqual({
      tipo: "rota",
      href: "/emporio/encomenda",
      rotulo: "Encomendar na próxima viagem",
    });
  });

  it("sem contexto, assume o caso conservador (sem viagem)", () => {
    expect(publicOrderDestination(item("EMPORIO", false)).tipo).toBe("indisponivel");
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
