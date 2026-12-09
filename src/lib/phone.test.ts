import { describe, it, expect } from "vitest";
import { toE164BR, telLink } from "./phone";

describe("toE164BR", () => {
  it("acrescenta o 55 no fixo digitado como o cliente le", () => {
    // O caso real: Settings.phoneNumber e digitado "(14) 3323-1012".
    expect(toE164BR("(14) 3323-1012")).toBe("+551433231012");
  });

  it("acrescenta o 55 no celular de 11 digitos sem pais", () => {
    expect(toE164BR("14 99723-1968")).toBe("+5514997231968");
  });

  it("nao duplica o pais em numero que ja vem com 55", () => {
    // Este e o formato do whatsappNumber, que ja e cadastrado com DDI.
    expect(toE164BR("5514997231968")).toBe("+5514997231968");
    expect(toE164BR("551433231012")).toBe("+551433231012");
  });

  it("ignora qualquer pontuacao", () => {
    expect(toE164BR("+55 (14) 3323-1012")).toBe("+551433231012");
  });

  it("devolve null em numero curto, longo ou vazio", () => {
    // Nao publicar telefone invalido nos dados estruturados nem gerar
    // um link tel: que o cliente aperta e nao completa.
    expect(toE164BR("3323-1012")).toBeNull(); // sem DDD
    expect(toE164BR("14332310121234")).toBeNull(); // digitos demais
    expect(toE164BR("")).toBeNull();
    expect(toE164BR("   ")).toBeNull();
    expect(toE164BR("liga pra loja")).toBeNull();
  });

  it("devolve null em null e undefined", () => {
    expect(toE164BR(null)).toBeNull();
    expect(toE164BR(undefined)).toBeNull();
  });
});

describe("telLink", () => {
  it("monta o href tel: a partir do numero formatado", () => {
    expect(telLink("(14) 3323-1012")).toBe("tel:+551433231012");
  });

  it("devolve null quando o numero nao serve, para a linha nao aparecer", () => {
    expect(telLink(null)).toBeNull();
    expect(telLink("3323-1012")).toBeNull();
  });
});
