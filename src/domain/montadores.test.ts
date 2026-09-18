import { describe, it, expect } from "vitest";
import { PRODUTOS_DE_MONTADOR, destinoDeMontador } from "./montadores";
import { COXA_BUILDER_PRODUTOS, MSC_CARNES, carnesDaFamilia, familiaDoProduto } from "./monte-seu-combo";
import { MARMITA_PRODUTOS } from "./monte-sua-marmita";
import { destinoComercialDoItem } from "./public-order-destination";
import { rotuloDeComanda } from "./print-label";

const COXA2 = "Coxa e Sobrecoxa — 2 un.";
const COXA4 = "Coxa e Sobrecoxa — 4 un.";
const COXA6 = "Coxa e Sobrecoxa — 6 un.";

const produto = (name: string, over: Record<string, unknown> = {}) => ({
  name,
  category: "FRANGO",
  requiresKitchen: true,
  sobEncomenda: false,
  ...over,
});

describe("famílias do montador (RC3-B §3/§4)", () => {
  it("a Coxa é a terceira família, com exatamente 4 e 6 unidades", () => {
    expect(carnesDaFamilia("coxa")).toEqual([COXA4, COXA6]);
  });

  it("o SKU de 2 un NÃO é carne de combo", () => {
    expect(familiaDoProduto(COXA2)).toBeNull();
    expect(MSC_CARNES[COXA2]).toBeUndefined();
  });

  it("os preços de combo são os congelados no RC3-B0.1", () => {
    expect(MSC_CARNES[COXA4].comboCents).toBe(5690);
    expect(MSC_CARNES[COXA6].comboCents).toBe(6990);
  });

  it("os acompanhamentos padrão são os contratados (farofa escala com o tamanho)", () => {
    expect(MSC_CARNES[COXA4].padrao).toEqual({
      arroz: "Arroz Branco",
      mandioca: "Mandioca Cozida com Bacon e Alho 500g",
      farofa: "Farofa da Casa 180g",
      maionese: "Maionese 350g",
    });
    expect(MSC_CARNES[COXA6].padrao.farofa).toBe("Farofa da Casa 280g");
  });

  it("nenhuma variante recheada entrou no montador", () => {
    expect(Object.keys(MSC_CARNES).some((n) => /rechead/i.test(n))).toBe(false);
  });
});

describe("lista de resolvidos por montador (RC3-B §7)", () => {
  it("a Coxa de combo entra; a de 2 un fica de fora de propósito", () => {
    expect(COXA_BUILDER_PRODUTOS).toEqual([COXA4, COXA6]);
    expect(PRODUTOS_DE_MONTADOR).toEqual(expect.arrayContaining([COXA4, COXA6]));
    expect(PRODUTOS_DE_MONTADOR).not.toContain(COXA2);
  });

  it("as marmitas continuam na lista (RC2 não foi alterado)", () => {
    expect(PRODUTOS_DE_MONTADOR).toEqual(expect.arrayContaining([...MARMITA_PRODUTOS]));
  });
});

describe("CTA de produto resolvido por montador (RC3-B §13/§14)", () => {
  it("a URL direta de 4 e 6 un leva ao montador, não ao carrinho", () => {
    for (const nome of [COXA4, COXA6]) {
      expect(destinoComercialDoItem(produto(nome))).toEqual({
        tipo: "rota",
        href: "/encomenda/combos?combo=coxa",
        rotulo: "Montar combo",
      });
    }
  });

  it("a URL direta de 2 un mantém a compra normal — papel comercial diferente", () => {
    expect(destinoComercialDoItem(produto(COXA2))).toEqual({ tipo: "compra_normal" });
    expect(destinoDeMontador(COXA2)).toBeNull();
  });

  it("Costela e Frango seguem com compra normal (estão no montador, mas são à-la-carte também)", () => {
    for (const nome of ["Costela 1kg", "Frango Assado Inteiro"]) {
      expect(destinoComercialDoItem(produto(nome))).toEqual({ tipo: "compra_normal" });
    }
  });

  it("um item sob encomenda de Minas continua seguindo a regra de casa comercial", () => {
    const d = destinoComercialDoItem(
      produto("Queijo Canastra", { category: "EMPORIO", requiresKitchen: false, sobEncomenda: true }),
      { viagemAberta: false },
    );
    expect(d.tipo).toBe("indisponivel");
  });
});

describe("rótulo de comanda (RC3-B §17/§18)", () => {
  it("os três SKUs de Coxa têm rótulo curto — inclusive o 2 un, que chega pela cozinha", () => {
    expect(rotuloDeComanda(COXA2)).toBe("COXA TRAD 2UN");
    expect(rotuloDeComanda(COXA4)).toBe("COXA TRAD 4UN");
    expect(rotuloDeComanda(COXA6)).toBe("COXA TRAD 6UN");
  });

  it("cabe no primeiro segmento de 14 caracteres do papel de 32 colunas", () => {
    for (const n of [COXA2, COXA4, COXA6]) {
      expect(rotuloDeComanda(n).length).toBeLessThanOrEqual(14);
    }
  });

  it("identifica família, variante e tamanho — o nome comercial não faria isso", () => {
    for (const [nome, tam] of [[COXA2, "2UN"], [COXA4, "4UN"], [COXA6, "6UN"]] as const) {
      const r = rotuloDeComanda(nome);
      expect(r).toContain("COXA");
      expect(r).toContain("TRAD");
      expect(r).toContain(tam);
      // o nome comercial, cortado em 14, seria idêntico nos três
      expect(nome.slice(0, 14)).toBe("Coxa e Sobreco");
    }
  });

  it("quem não tem rótulo declarado imprime o próprio nome", () => {
    expect(rotuloDeComanda("Costela 1kg")).toBe("Costela 1kg");
  });
});
