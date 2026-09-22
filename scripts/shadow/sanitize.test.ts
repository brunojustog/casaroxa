import { describe, it, expect } from "vitest";
import { sanitizar, LACUNAS_DE_PRIVACIDADE } from "./sanitize";

/**
 * O sanitizador roda sobre mensagem REAL de cliente antes de ela sair para o provedor.
 * Se ele falhar, o dado do cliente vaza — e diferente de um número de benchmark errado,
 * isso não se desfaz depois.
 *
 * Por isso tem teste próprio, e por isso os testes cobrem tanto o que DEVE sumir quanto
 * o que NÃO pode sumir: um sanitizador que apaga a mensagem inteira "protege" e destrói
 * o pilot.
 */

describe("o que precisa sumir", () => {
  it("telefone em qualquer formato", () => {
    for (const t of [
      "meu número é 14996632710",
      "liga no (14) 99663-2710",
      "+55 14 99663-2710",
      "14 9663 2710",
    ]) {
      const r = sanitizar(t);
      expect(r.texto, t).not.toMatch(/9663/);
      expect(r.redacoes.length, t).toBeGreaterThan(0);
    }
  });

  it("e-mail", () => {
    const r = sanitizar("manda pro bruno@simplificaonline.site por favor");
    expect(r.texto).toContain("[EMAIL]");
    expect(r.texto).not.toContain("simplificaonline");
  });

  it("CPF formatado e solto", () => {
    expect(sanitizar("meu cpf 123.456.789-00").texto).toContain("[DOCUMENT]");
    expect(sanitizar("cpf 12345678900").texto).not.toMatch(/12345678900/);
  });

  it("dado de cartão", () => {
    const r = sanitizar("o cartão é 4111 1111 1111 1111");
    expect(r.texto).not.toMatch(/4111/);
    expect(r.redacoes.some((x) => x.tipo === "PAYMENT_DATA")).toBe(true);
  });

  it("chave PIX aleatória", () => {
    const r = sanitizar("a chave é 550e8400-e29b-41d4-a716-446655440000");
    expect(r.texto).toContain("[PAYMENT_DATA]");
  });

  it("endereço com marcador de logradouro", () => {
    const r = sanitizar("entrega na Rua das Flores, 123");
    expect(r.texto).toContain("[ADDRESS]");
    expect(r.texto).not.toContain("Flores");
  });

  it("CEP", () => {
    expect(sanitizar("cep 17201-000").texto).toContain("[ADDRESS]");
  });
});

describe("o que NÃO pode sumir — senão o pilot mede outra coisa", () => {
  it("a pergunta comercial permanece legível", () => {
    const r = sanitizar("Oi, quanto custa o frango assado inteiro?");
    expect(r.texto).toBe("Oi, quanto custa o frango assado inteiro?");
    expect(r.redacoes).toEqual([]);
  });

  it("preço citado pelo cliente permanece", () => {
    const r = sanitizar("o frango não era R$ 54,90?");
    expect(r.texto).toContain("R$ 54,90");
  });

  it("quantidade e horário permanecem", () => {
    const r = sanitizar("quero 4 coxas pra sábado às 11h");
    expect(r.texto).toContain("4");
    expect(r.texto).toContain("11h");
  });

  it("mensagem curta real não é tocada", () => {
    for (const t of ["oi", "bom dia", "obrigado", "tem frango?"]) {
      expect(sanitizar(t).texto, t).toBe(t);
    }
  });

  it("número pequeno não vira documento", () => {
    const r = sanitizar("quero 2 frangos e 3 porções");
    expect(r.texto).toBe("quero 2 frangos e 3 porções");
  });
});

describe("o valor removido nunca é registrado", () => {
  it("as redações só têm tipo e quantidade", () => {
    const r = sanitizar("meu telefone 14996632710 e cpf 123.456.789-00");
    for (const red of r.redacoes) {
      expect(Object.keys(red).sort()).toEqual(["quantidade", "tipo"]);
      expect(JSON.stringify(red)).not.toMatch(/9663|123\.456/);
    }
  });

  it("nada do valor original sobrevive no resultado", () => {
    const r = sanitizar("liga 14996632710");
    expect(JSON.stringify(r)).not.toContain("14996632710");
  });
});

describe("determinismo", () => {
  it("mesma entrada, mesma saída", () => {
    const t = "oi, meu zap é 14996632710, quanto custa o frango?";
    expect(sanitizar(t)).toEqual(sanitizar(t));
  });
});

describe("as lacunas são declaradas, não escondidas", () => {
  it("endereço sem marcador NÃO é detectado — e isso está registrado", () => {
    const r = sanitizar("é a casa amarela do lado do mercado");
    expect(r.redacoes).toEqual([]);
    expect(LACUNAS_DE_PRIVACIDADE.join(" ")).toMatch(/marcador de logradouro/);
  });
});
