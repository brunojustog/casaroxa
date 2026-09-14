import { describe, expect, it } from "vitest";
import { lerMontagemMarmita } from "./monte-sua-marmita";

describe("lerMontagemMarmita", () => {
  it("separa cada marmita e o que tirar, e devolve o resto da observação", () => {
    const r = lerMontagemMarmita(
      "[Monte sua Marmita] 1) 2× Marmita de Costela G: sem maionese | 2) 1× Marmita de Frango G: sem maionese, sem farofa | 3) 1× Marmita de Costela G: completa — Bebidas: 2× Coca-Cola Lata 310ml — Obs: tocar a campainha",
    );
    expect(r.montagem).toEqual([
      { titulo: "1) 2x Costela G", detalhes: ["SEM MAIONESE"] },
      { titulo: "2) 1x Frango G", detalhes: ["SEM MAIONESE", "SEM FAROFA"] },
      { titulo: "3) 1x Costela G", detalhes: ["COMPLETA"] },
    ]);
    expect(r.resto).toBe("Bebidas: 2× Coca-Cola Lata 310ml — Obs: tocar a campainha");
  });

  it("observação de outra origem passa intacta", () => {
    expect(lerMontagemMarmita("[Monte seu Combo] Combo Costela: …")).toEqual({ montagem: [], resto: "[Monte seu Combo] Combo Costela: …" });
    expect(lerMontagemMarmita(null)).toEqual({ montagem: [], resto: "" });
  });
});
