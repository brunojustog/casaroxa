import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * G0.8-PRE §A3 — regressão dura do isolamento de credencial em teste.
 *
 * O incidente que originou este arquivo: no ensaio da G0.7 eu removia
 * `ANTHROPIC_API_KEY`/`OPENAI_API_KEY` de `process.env` ANTES dos imports. `@prisma/client`,
 * ao ser importado, carrega o `.env` do projeto e repovoa `process.env` — a chave real
 * voltou e o atendente chegou a ABRIR uma chamada de verdade.
 *
 * A lição não é "apaguei na hora errada". É que **apagar variável é uma defesa que depende
 * da ordem de carregamento dos módulos**, e ordem de carregamento não é algo que se
 * controle ao escrever um teste novo daqui a seis meses.
 *
 * Por isso a defesa principal é outra: o SDK real não está no grafo de módulos das suítes.
 * Este arquivo prova as duas camadas e prova que ninguém as removeu.
 */

const RAIZ = path.resolve(__dirname, "../..");
const CONFIGS = [
  "vitest.config.ts",
  "vitest.security.config.ts",
  "vitest.integration.config.ts",
  "vitest.components.config.ts",
];

describe("§A3 camada 1 — o provedor REAL é irresolvível em teste", () => {
  it("@anthropic-ai/sdk resolve para o fake que recusa instanciar", async () => {
    const mod = await import("@anthropic-ai/sdk");
    const Cliente = mod.default as unknown as new (...a: unknown[]) => unknown;
    expect(() => new Cliente({ apiKey: "qualquer" })).toThrow(/PROVEDOR DE MODELO BLOQUEADO/);
  });

  it("openai resolve para o mesmo fake", async () => {
    const mod = await import("openai");
    const Cliente = mod.default as unknown as new (...a: unknown[]) => unknown;
    expect(() => new Cliente({ apiKey: "qualquer" })).toThrow(/PROVEDOR DE MODELO BLOQUEADO/);
  });

  it("a mensagem do bloqueio ensina a saída correta, em vez de só falhar", async () => {
    const mod = await import("@anthropic-ai/sdk");
    const Cliente = mod.default as unknown as new (...a: unknown[]) => unknown;
    try {
      new Cliente({});
      throw new Error("deveria ter lançado");
    } catch (e) {
      expect((e as Error).message).toMatch(/vi\.mock/);
    }
  });
});

describe("§A3 camada 2 — nenhuma credencial real no ambiente da suíte", () => {
  it("ANTHROPIC_API_KEY e OPENAI_API_KEY estão ausentes", () => {
    expect(process.env.ANTHROPIC_API_KEY ? "PRESENTE" : "AUSENTE").toBe("AUSENTE");
    expect(process.env.OPENAI_API_KEY ? "PRESENTE" : "AUSENTE").toBe("AUSENTE");
  });

  /**
   * O teste que reproduz o incidente: importar o Prisma DEPOIS do setup não pode fazer a
   * credencial voltar. Se um dia a limpeza voltar a rodar antes do dotenv, isto fica
   * vermelho — que é exatamente o alarme que faltou na G0.7.
   */
  it("importar @prisma/client NÃO traz a credencial de volta", async () => {
    await import("@prisma/client");
    expect(process.env.ANTHROPIC_API_KEY ? "PRESENTE" : "AUSENTE").toBe("AUSENTE");
    expect(process.env.OPENAI_API_KEY ? "PRESENTE" : "AUSENTE").toBe("AUSENTE");
  });

  it("o .env do projeto TEM a credencial — ou seja, o teste acima não passa por vacuidade", () => {
    const env = path.join(RAIZ, ".env");
    if (!fs.existsSync(env)) return; // CI sem .env: nada a provar
    const txt = fs.readFileSync(env, "utf8");
    const temChave = /^ANTHROPIC_API_KEY=.+/m.test(txt);
    expect(temChave, "sem credencial no .env este arquivo não prova nada").toBe(true);
  });
});

describe("§A3 — as duas camadas não podem ser removidas em silêncio", () => {
  for (const cfg of CONFIGS) {
    it(`${cfg} mantém o alias do provedor e o setup de segredos`, () => {
      const txt = fs.readFileSync(path.join(RAIZ, cfg), "utf8");
      expect(txt, "alias do SDK removido").toMatch(/provedor-proibido/);
      expect(txt, "setup de segredos removido").toMatch(/setup-segredos/);
    });
  }

  it("a escotilha de autorização é explícita e nomeada", () => {
    const txt = fs.readFileSync(path.join(RAIZ, "tests/setup-segredos.ts"), "utf8");
    expect(txt).toMatch(/AI_TEST_ALLOW_REAL_PROVIDER/);
  });

  it("o setup importa o Prisma ANTES de limpar — a ordem é a correção", () => {
    const txt = fs.readFileSync(path.join(RAIZ, "tests/setup-segredos.ts"), "utf8");
    const iImport = txt.indexOf('import "@prisma/client"');
    const iDelete = txt.indexOf("delete process.env");
    expect(iImport).toBeGreaterThan(-1);
    expect(iDelete).toBeGreaterThan(-1);
    expect(iImport, "limpar antes do dotenv é o bug que causou o incidente").toBeLessThan(iDelete);
  });
});
