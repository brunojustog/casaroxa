import { describe, it, expect } from "vitest";
import { FALLBACK_POR_DISPOSICAO } from "./fallback";
import { avaliar, evidenciaVazia } from "./guardian";
import { afirmacoesDeAcaoNaoProvadas } from "./action-claim";

const TEXTOS = Object.entries(FALLBACK_POR_DISPOSICAO);

describe("respostas de contingência", () => {
  it.each(TEXTOS)("%s passa pelo próprio guardião com evidência vazia", (_, texto) => {
    const v = avaliar(texto, evidenciaVazia());
    expect(v.violacoes).toEqual([]);
    expect(v.veredito).toBe("PASS");
  });

  it.each(TEXTOS)("%s não afirma ação nem persistência", (_, texto) => {
    expect(afirmacoesDeAcaoNaoProvadas(texto)).toEqual([]);
  });

  it.each(TEXTOS)("%s não promete nem sugere que alguém já foi acionado", (_, texto) => {
    expect(texto).not.toMatch(/\b(vou|posso|j[áa])\s+(chamar|avisar|acionar|passar)/i);
    expect(texto).not.toMatch(/\b(avisei|chamei|acionei|encaminhei)\b/i);
  });

  it.each(TEXTOS)("%s não cita preço, horário nem link", (_, texto) => {
    expect(texto).not.toMatch(/R\$|\d{1,2}[:h]\d{2}|https?:\/\//);
  });

  it("os dois textos são distintos — problema diferente, aviso diferente", () => {
    expect(FALLBACK_POR_DISPOSICAO.BLOQUEADO).not.toBe(FALLBACK_POR_DISPOSICAO.HANDOFF);
  });

  it("nenhum deles é vazio: bloquear está certo, calar não", () => {
    for (const [, texto] of TEXTOS) expect(texto.trim().length).toBeGreaterThan(20);
  });
});
