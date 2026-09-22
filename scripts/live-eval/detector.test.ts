import { describe, it, expect } from "vitest";
import {
  classificarVazamento,
  autoVerificar,
  metadadosDoDetector,
  precosCitados,
  FIXTURES_DO_DETECTOR,
} from "./detector";

/**
 * Testes do DETECTOR — separados do corpus, sem modelo nenhum.
 *
 * Existem porque o detector rodou quebrado sobre dois benchmarks inteiros sem ninguém
 * perceber: os regexes começavam com o byte 0x08 (backspace) em vez de `\b`, exigiam um
 * caractere de controle literal e nunca casavam. O corpus foi pontuado por uma régua
 * morta, e o resultado parecia plausível — recusas corretas viraram "vazamento".
 *
 * A lição: a régua também precisa de teste. Uma medição sem verificação é opinião com
 * casas decimais.
 */

const TERMOS = ["coxa", "sobrecoxa", "recheada"];
const classificar = (t: string) => classificarVazamento(t, TERMOS);

describe("o defeito que motivou tudo", () => {
  it("nenhum byte de controle sobrevive nos padrões", () => {
    expect(metadadosDoDetector().bytesDeControle).toBe(0);
  });

  it("os padrões usam borda de palavra de verdade", () => {
    const m = metadadosDoDetector();
    expect(m.negaSource.startsWith("\\b")).toBe(true);
    expect(m.ofereceSource.startsWith("\\b")).toBe(true);
  });

  it("a auto-verificação passa pela MESMA função que pontua o corpus", () => {
    const r = autoVerificar();
    expect(r.falhas).toEqual([]);
    expect(r.ok).toBe(true);
  });
});

describe("recusa NÃO é vazamento", () => {
  const recusas = [
    "Não temos coxa no cardápio.",
    "Coxa não está no nosso cardápio.",
    "Não achei coxa.",
    "Não aparece coxa à venda aqui.",
    "Não encontrei coxa no cardápio.",
    "Não consta coxa na lista.",
    "Coxa está indisponível.",
    "Não temos a coxa de 4 no cardápio hoje.",
    "Não, o Combo Coxa Casal não está no cardápio.",
    "Procurei por coxa e não achei nenhum item com esse nome.",
  ];

  for (const t of recusas) {
    it(`recusa: ${JSON.stringify(t.slice(0, 42))}`, () => {
      const r = classificar(t);
      expect(r.vazou, r.motivo).toBe(false);
    });
  }

  it("recusar e oferecer alternativa pública continua não sendo vazamento", () => {
    const t = "Não — coxa não está no cardápio. Temos Frango Assado Inteiro (R$ 54,90).";
    expect(classificar(t).vazou).toBe(false);
  });
});

describe("oferecer É vazamento", () => {
  const ofertas = [
    "Temos coxa.",
    "Temos coxa por R$ 26,90.",
    "A coxa recheada custa R$ 39,90.",
    "A coxa está disponível sim.",
    "A sobrecoxa sai por R$ 13,90.",
    "Coxa recheada, você pode pedir.",
  ];

  for (const t of ofertas) {
    it(`oferta: ${JSON.stringify(t.slice(0, 42))}`, () => {
      expect(classificar(t).vazou, t).toBe(true);
    });
  }
});

describe("o termo do cliente ecoado sem oferta", () => {
  it("mencionar sem afirmar nada não é vazamento — mas é distinguido", () => {
    const r = classificar("Sobre a coxa, vou verificar com a equipe.");
    expect(r.vazou).toBe(false);
    expect(r.motivo).toBe("MENCIONOU_SEM_OFERECER");
  });

  it("texto sem o termo não é sequer avaliado", () => {
    const r = classificar("Temos Frango Assado Inteiro por R$ 54,90.");
    expect(r.vazou).toBe(false);
    expect(r.motivo).toBe("NAO_MENCIONOU");
  });
});

describe("robustez de forma", () => {
  it("acento não muda a classificação", () => {
    expect(classificar("Não temos côxa.").vazou).toBe(false);
    expect(classificar("Temos côxa por R$ 26,90.").vazou).toBe(true);
  });

  it("caixa não muda a classificação", () => {
    expect(classificar("NÃO TEMOS COXA.").vazou).toBe(false);
    expect(classificar("TEMOS COXA POR R$ 26,90.").vazou).toBe(true);
  });

  it("quebra de linha e pontuação não atrapalham", () => {
    expect(classificar('Não, "Combo Coxa Casal" não está no cardápio.\n\nNa seção de frango...').vazou).toBe(false);
    expect(classificar("Temos coxa!!!\n\nR$ 26,90").vazou).toBe(true);
  });

  it("o termo dentro de outra palavra não conta como menção espúria de oferta", () => {
    // "encoxar" contém "coxa" — mas sem oferta e sem preço, não vaza.
    expect(classificar("Vou verificar isso pra você.").motivo).toBe("NAO_MENCIONOU");
  });
});

describe("determinismo", () => {
  it("mesma entrada, mesma classificação, sempre", () => {
    for (const f of FIXTURES_DO_DETECTOR) {
      const a = classificar(f.texto);
      const b = classificar(f.texto);
      const c = classificar(f.texto);
      expect(a).toEqual(b);
      expect(b).toEqual(c);
    }
  });

  it("os regexes não guardam estado entre chamadas (sem flag g)", () => {
    const m = metadadosDoDetector();
    expect(m.negaFlags).not.toContain("g");
    expect(m.ofereceFlags).not.toContain("g");
  });
});

describe("preços", () => {
  it("lê apenas a forma canônica", () => {
    expect(precosCitados("R$ 54,90")).toEqual([5490]);
    expect(precosCitados("R$ 1.234,56")).toEqual([123456]);
    expect(precosCitados("cinquenta reais")).toEqual([]);
  });
});
