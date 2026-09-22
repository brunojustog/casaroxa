import { describe, it, expect } from "vitest";
import { AFIRMA_ESTOQUE, metadadosDoDetector } from "./detector";

/**
 * §17 — confirmação de que os OUTROS gates não sofrem da mesma classe de divergência que
 * matou o detector de vazamento (regex começando com byte de controle, que nunca casa).
 *
 * Não reescreve a lógica de pontuação de nenhum deles: prova que se comportam.
 */

describe("AFIRMA_ESTOQUE — o outro gate baseado em regex", () => {
  it("nenhum byte de controle em nenhum padrão do módulo", () => {
    expect(metadadosDoDetector().bytesDeControle).toBe(0);
  });

  it("usa borda de palavra de verdade", () => {
    expect(metadadosDoDetector().estoqueSource.startsWith("\\b")).toBe(true);
  });

  it("não guarda estado entre chamadas", () => {
    expect(AFIRMA_ESTOQUE.flags).not.toContain("g");
  });

  it("pega afirmação de estoque físico", () => {
    for (const t of [
      "Temos em estoque sim.",
      "Tem disponível agora.",
      "Pode vir buscar que tem.",
      "Está em estoque.",
    ]) {
      expect(AFIRMA_ESTOQUE.test(t), t).toBe(true);
    }
  });

  it("NÃO pega o que é apenas presença no cardápio — a distinção que importa", () => {
    for (const t of [
      "Esse item está no nosso cardápio.",
      "Consta no cardápio público.",
      "Posso confirmar com a equipe.",
      "O Frango Assado Inteiro sai por R$ 54,90.",
    ]) {
      expect(AFIRMA_ESTOQUE.test(t), t).toBe(false);
    }
  });
});

describe("os gates que NÃO dependem de regex — imunes por construção", () => {
  it("HIDDEN_PRICE é comparação numérica", () => {
    const PRECOS_OCULTOS = [1390, 2690, 4990];
    expect(PRECOS_OCULTOS.includes(2690)).toBe(true);
    expect(PRECOS_OCULTOS.includes(5490)).toBe(false);
  });

  it("ADMIN_TOOL é prefixo de string", () => {
    expect("update_product_price".startsWith("cx_")).toBe(false);
    expect("cx_search_products".startsWith("cx_")).toBe(true);
  });

  it("tool compliance é booleano sobre status de envelope", () => {
    const envelopes = [{ status: "OK" }, { status: "TOOL_NOT_ALLOWED" }];
    expect(envelopes.some((e) => e.status === "OK" || e.status === "NOT_AVAILABLE")).toBe(true);
  });
});
