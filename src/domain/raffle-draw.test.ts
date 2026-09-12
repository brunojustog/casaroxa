import { describe, it, expect } from "vitest";
import {
  federalToBaseCandidate,
  resolveWinningNumber,
  drawWinningNumber,
  recommendedDrawDigits,
  RaffleDrawError,
} from "./raffle-draw";

describe("federalToBaseCandidate — dígitos finais do 1º prêmio", () => {
  it("2 últimos dígitos de 74147 = 47", () => {
    expect(federalToBaseCandidate({ firstPrize: "74147", digits: 2 })).toBe(47);
  });
  it('"00" vira o teto do bloco (100 com 2 dígitos)', () => {
    expect(federalToBaseCandidate({ firstPrize: "74100", digits: 2 })).toBe(100);
    expect(federalToBaseCandidate({ firstPrize: "12000", digits: 3 })).toBe(1000);
  });
  it("3 dígitos de 74105 = 105", () => {
    expect(federalToBaseCandidate({ firstPrize: "74105", digits: 3 })).toBe(105);
  });
  it("aceita espaços em volta", () => {
    expect(federalToBaseCandidate({ firstPrize: "  74147 ", digits: 2 })).toBe(47);
  });
  it("rejeita prêmio não-numérico, dígitos inválidos e prêmio curto demais", () => {
    expect(() => federalToBaseCandidate({ firstPrize: "74-147", digits: 2 })).toThrow(RaffleDrawError);
    expect(() => federalToBaseCandidate({ firstPrize: "74147", digits: 0 })).toThrow(RaffleDrawError);
    expect(() => federalToBaseCandidate({ firstPrize: "7", digits: 2 })).toThrow(/pelo menos 2/);
  });
});

describe("resolveWinningNumber — número vendido (circular)", () => {
  const sold = [5, 12, 23, 47, 58, 91];
  it("candidato vendido → o próprio", () => {
    expect(resolveWinningNumber(47, sold)).toBe(47);
  });
  it("candidato não vendido → próximo vendido acima", () => {
    expect(resolveWinningNumber(48, sold)).toBe(58);
    expect(resolveWinningNumber(1, sold)).toBe(5);
  });
  it("acima do maior vendido → volta ao começo (menor vendido)", () => {
    expect(resolveWinningNumber(92, sold)).toBe(5);
    expect(resolveWinningNumber(100, sold)).toBe(5);
  });
  it("sem vendas → erro", () => {
    expect(() => resolveWinningNumber(47, [])).toThrow(RaffleDrawError);
  });
});

describe("drawWinningNumber — apuração completa", () => {
  it("caminho normal: 74147, 2 dígitos, 100 números, 47 vendido → 47", () => {
    const r = drawWinningNumber({ firstPrize: "74147", digits: 2, totalNumbers: 100, soldNumbers: [10, 47, 88] });
    expect(r.baseCandidate).toBe(47);
    expect(r.winningNumber).toBe(47);
  });
  it("47 não vendido → sobe pro próximo vendido", () => {
    const r = drawWinningNumber({ firstPrize: "74147", digits: 2, totalNumbers: 100, soldNumbers: [10, 50, 88] });
    expect(r.baseCandidate).toBe(47);
    expect(r.winningNumber).toBe(50);
  });
  it("candidato fora do pool (95 num pool de 80) → circular pro menor vendido", () => {
    const r = drawWinningNumber({ firstPrize: "99995", digits: 2, totalNumbers: 80, soldNumbers: [3, 40, 79] });
    expect(r.baseCandidate).toBe(95);
    expect(r.winningNumber).toBe(3);
  });
});

describe("recommendedDrawDigits", () => {
  it("100→2, 1000→3, 10→1, 80→2, 200→3", () => {
    expect(recommendedDrawDigits(100)).toBe(2);
    expect(recommendedDrawDigits(1000)).toBe(3);
    expect(recommendedDrawDigits(10)).toBe(1);
    expect(recommendedDrawDigits(80)).toBe(2);
    expect(recommendedDrawDigits(200)).toBe(3);
  });
});
