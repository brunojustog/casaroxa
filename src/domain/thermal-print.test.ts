import { describe, it, expect } from "vitest";
import {
  colunasDoPapel,
  formatThermalDestaque,
  formatThermalItem,
  formatThermalTexto,
  larguraVisual,
  quantidadeLabel,
  quebrarTexto,
  type ThermalLine,
} from "./thermal-print";

/**
 * RC3-A §20/§21 — o algoritmo de largura da térmica.
 *
 * O bug original: `NOME_MAX = floor(W/2) − 2` reservava 2 caracteres para um prefixo
 * que, montado, tinha 3 (`quantidade + espaço`), e a continuação era cortada em
 * `NOME_MAX + W − 3`. Resultado: toda linha no limite estourava 2 colunas, uma
 * quantidade por peso levava a 54 colunas num papel de 42, e nomes muito longos
 * perdiam caracteres. Aqui provamos os invariantes, não o layout de um produto.
 */

const LARGURAS = [24, 32, 42, 48];

/** Nenhuma linha visual pode passar da largura do papel. */
const cabe = (linhas: ThermalLine[], largura: number) =>
  linhas.every((l) => larguraVisual(l) <= largura);

/** Tudo que foi impresso, sem recuo nem ESC — para conferir que nada sumiu. */
const juntar = (linhas: ThermalLine[]) => linhas.map((l) => l.texto.trim()).join(" ");

describe("colunasDoPapel", () => {
  it("aceita a faixa 24–48", () => {
    expect(colunasDoPapel("32")).toBe(32);
    expect(colunasDoPapel("42")).toBe(42);
    expect(colunasDoPapel("24")).toBe(24);
    expect(colunasDoPapel("48")).toBe(48);
  });

  it("qualquer coisa fora da faixa, ausente ou inválida cai em 42", () => {
    for (const bruto of ["9", "99", "abc", "", null, undefined, "32.5", "-32"]) {
      expect(colunasDoPapel(bruto)).toBe(42);
    }
  });
});

describe("quantidadeLabel", () => {
  it("inteiro vira Nx", () => {
    expect(quantidadeLabel(1)).toBe("1x");
    expect(quantidadeLabel(12)).toBe("12x");
  });

  it("fracionário vira peso com 3 casas e vírgula", () => {
    expect(quantidadeLabel(0.44)).toBe("0,440kg");
    expect(quantidadeLabel(1.25)).toBe("1,250kg");
  });
});

describe("quebrarTexto", () => {
  it("não perde caractere nem quando a palavra é maior que a capacidade", () => {
    const palavra = "Supercalifragilisticoexpialidoso";
    expect(quebrarTexto(palavra, 8).join("")).toBe(palavra);
  });

  it("quebra em palavra quando dá", () => {
    expect(quebrarTexto("Costela assada na brasa", 12)).toEqual(["Costela", "assada na", "brasa"]);
  });

  it("respeita uma capacidade diferente na primeira linha", () => {
    const linhas = quebrarTexto("Coxa e Sobrecoxa Recheada Assada", 6, 20);
    expect(linhas[0].length).toBeLessThanOrEqual(6);
    expect(linhas.slice(1).every((l) => l.length <= 20)).toBe(true);
  });

  it("texto vazio não vira linha", () => {
    expect(quebrarTexto("   ", 10)).toEqual([]);
  });
});

describe("formatThermalItem — invariantes", () => {
  const CASOS: Array<[string, number, string]> = [
    ["1x", 1, "Costela 1kg"],
    ["2x", 2, "Coxa e Sobrecoxa — 6 un."],
    ["1x", 1, "Coxa e Sobrecoxa Recheada Assada"],
    ["0,440kg", 0.44, "Coxa e Sobrecoxa Recheada Assada"],
    ["1,250kg", 1.25, "Coxa e Sobrecoxa Assada por kg"],
    ["3x", 3, "Mandioca Cozida com Bacon e Alho 500g"],
    ["1x", 1, "Enroladinho de Presunto e Queijo — Assado (congelado)"],
  ];

  for (const largura of LARGURAS) {
    for (const [rotulo, q, nome] of CASOS) {
      it(`W=${largura} · ${rotulo} ${nome.slice(0, 18)}… cabe e não perde nada`, () => {
        const linhas = formatThermalItem({
          largura,
          quantidade: quantidadeLabel(q),
          nome,
        });
        // 1. cabe no papel
        expect(cabe(linhas, largura)).toBe(true);
        // 2. nenhum caractere do nome se perdeu (espaço em branco é layout, não conteúdo:
        //    uma palavra maior que a largura precisa ser partida)
        const semEspaco = (s: string) => s.replace(/\s/g, "");
        const impresso = semEspaco(juntar(linhas)).replace(semEspaco(quantidadeLabel(q)), "");
        expect(impresso).toBe(semEspaco(nome));
        // 3. a quantidade aparece exatamente uma vez
        const ocorrencias = linhas.filter((l) => l.texto.includes(quantidadeLabel(q))).length;
        expect(ocorrencias).toBe(1);
        // 4. determinístico
        expect(formatThermalItem({ largura, quantidade: quantidadeLabel(q), nome })).toEqual(linhas);
      });
    }
  }

  it("a continuação é identificável pelo recuo", () => {
    const linhas = formatThermalItem({
      largura: 32,
      quantidade: "2x",
      nome: "Coxa e Sobrecoxa Recheada Assada",
    });
    expect(linhas.length).toBeGreaterThan(1);
    expect(linhas[0].grande).toBe(true);
    expect(linhas[1].texto.startsWith("   ")).toBe(true);
    expect(linhas[1].grande).toBe(false);
  });

  it("nome curto continua numa linha só, como sempre saiu", () => {
    expect(formatThermalItem({ largura: 42, quantidade: "1x", nome: "Costela 1kg" })).toEqual([
      { texto: "1x Costela 1kg", grande: true },
    ]);
  });

  it("quantidade comprida em papel estreito não trunca o kg — ela ganha a própria linha", () => {
    const linhas = formatThermalItem({
      largura: 24,
      quantidade: "0,440kg",
      nome: "Coxa e Sobrecoxa Recheada Assada",
    });
    expect(cabe(linhas, 24)).toBe(true);
    expect(linhas[0].texto).toContain("kg");
    expect(juntar(linhas)).toContain("0,440kg");
  });
});

describe("formatThermalDestaque e formatThermalTexto", () => {
  it("bloco em destaque cabe e não perde caractere", () => {
    for (const largura of LARGURAS) {
      const linhas = formatThermalDestaque({
        largura,
        texto: "SEM MAIONESE E SEM CEBOLA, POR FAVOR",
        prefixo: "  ",
      });
      expect(cabe(linhas, largura)).toBe(true);
      expect(juntar(linhas).replace(/\s+/g, " ")).toBe("SEM MAIONESE E SEM CEBOLA, POR FAVOR");
    }
  });

  it("texto normal quebra na largura cheia", () => {
    const linhas = formatThermalTexto(32, "Bebidas: 2x Itubaína — Obs: entregar bem gelado");
    expect(cabe(linhas, 32)).toBe(true);
    expect(linhas.every((l) => !l.grande)).toBe(true);
  });
});
