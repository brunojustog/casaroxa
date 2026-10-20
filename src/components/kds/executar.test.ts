import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ehVersaoVelha, executar } from "./executar";

/**
 * INCIDENTE DE 04/10 — a cozinha tocou em "Iniciar produção" duas horas depois de um deploy
 * e levou "Application error" no meio do serviço, com o pedido parado.
 *
 * Causa: os botões que gravam no servidor carregam um identificador próprio de cada versão
 * do sistema. O tablet estava com a página carregada da versão anterior; o identificador
 * antigo deixou de existir e a chamada falhou ANTES de chegar ao nosso código, derrubando a
 * página inteira.
 *
 * Um tablet de parede nunca é fechado — "é só recarregar" não resolve, porque ninguém
 * recarrega o que está funcionando até parar de funcionar.
 */

describe("reconhecer a tela velha falando com o servidor novo", () => {
  it("reconhece a mensagem real do incidente", () => {
    expect(
      ehVersaoVelha(
        new Error(
          'Failed to find Server Action "600d91967ec495bf3985". This request might be from an older or newer deployment.',
        ),
      ),
    ).toBe(true);
  });

  it("reconhece variações do mesmo problema", () => {
    for (const m of [
      "Failed to find Server Action",
      "An unexpected response was received from the server. Server Action not found",
      "This request might be from an older or newer deployment",
    ]) {
      expect(ehVersaoVelha(new Error(m)), m).toBe(true);
    }
  });

  it("NÃO confunde com falha comum de rede ou de regra", () => {
    for (const m of ["Failed to fetch", "NetworkError", "Estoque insuficiente", "Não autorizado"]) {
      expect(ehVersaoVelha(new Error(m)), m).toBe(false);
    }
  });

  it("aguenta o que não é Error", () => {
    expect(ehVersaoVelha("Failed to find Server Action xyz")).toBe(true);
    expect(ehVersaoVelha(null)).toBe(false);
    expect(ehVersaoVelha(undefined)).toBe(false);
    expect(ehVersaoVelha({})).toBe(false);
  });
});

describe("falha de ação nunca derruba a tela", () => {
  const recarregar = vi.fn();

  beforeEach(() => {
    recarregar.mockClear();
    vi.stubGlobal("window", { location: { reload: recarregar } });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sucesso passa direto", async () => {
    await expect(executar(async () => ({ ok: true }) as const)).resolves.toEqual({ ok: true });
    expect(recarregar).not.toHaveBeenCalled();
  });

  it("recusa de regra do servidor chega inteira ao operador", async () => {
    // Erro de negócio não é exceção: tem de continuar aparecendo com a mensagem original.
    await expect(
      executar(async () => ({ ok: false, error: "Pedido já foi concluído." }) as const),
    ).resolves.toEqual({ ok: false, error: "Pedido já foi concluído." });
    expect(recarregar).not.toHaveBeenCalled();
  });

  it("versão velha: recarrega a tela em vez de morrer", async () => {
    const r = await executar(async () => {
      throw new Error('Failed to find Server Action "abc". older or newer deployment.');
    });
    expect(r.ok).toBe(false);
    expect(recarregar).toHaveBeenCalledTimes(1);
  });

  it("queda de rede: mensagem em português, sem recarregar nem explodir", async () => {
    const r = await executar(async () => {
      throw new Error("Failed to fetch");
    });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toMatch(/internet/i);
    expect(recarregar).not.toHaveBeenCalled();
  });

  /**
   * O ponto do incidente: a exceção NÃO pode escapar. Se escapar, o React derruba a página
   * e a cozinha vê tela de erro no meio do serviço.
   */
  it("nenhuma exceção escapa, seja qual for", async () => {
    for (const lancar of [
      () => { throw new Error("qualquer coisa"); },
      () => { throw "string crua"; },
      () => { throw null; },
    ]) {
      await expect(executar(lancar as never)).resolves.toMatchObject({ ok: false });
    }
  });
});
