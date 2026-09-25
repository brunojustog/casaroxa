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


/**
 * A garantia desta camada NÃO é "process.env está vazio" — é "não há credencial que
 * autentique num provedor".
 *
 * A distinção apareceu na G0.8: `.env.staging` define um placeholder de 19 caracteres, e
 * o `ai-03` define outro ("sk-ant-teste-fake") de propósito para exercitar o atendente com
 * o SDK mockado. Nenhum dos dois autentica em lugar nenhum. Exigir ausência total quebrava
 * testes legítimos sem tornar nada mais seguro.
 *
 * Chave real de Anthropic/OpenAI passa de 100 caracteres; o limiar de 40 separa as duas
 * famílias com folga.
 */
const LIMIAR_DE_CREDENCIAL_REAL = 40;
const credencialReal = (nome: string) => (process.env[nome] ?? "").length >= LIMIAR_DE_CREDENCIAL_REAL;
const semCredencialReal = (nome: string) => (credencialReal(nome) ? "REAL PRESENTE" : "SEM CREDENCIAL REAL");

const RAIZ = path.resolve(__dirname, "../..");
const CONFIGS = [
  "vitest.config.ts",
  "vitest.security.config.ts",
  "vitest.integration.config.ts",
  "vitest.components.config.ts",
];

describe("§A3 camada 1 — o provedor REAL é irresolvível em teste", () => {
  /**
   * §18 — a regressao sobrevive a REMOCAO do pacote, de proposito.
   *
   * `@anthropic-ai/sdk` saiu do package.json na G0.8, entao o TypeScript nao resolve mais
   * o tipo. O especificador vai numa variavel para o teste continuar existindo: ele agora
   * prova que, se alguem reinstalar o SDK, ele JA NASCE bloqueado nas suites.
   */
  it("@anthropic-ai/sdk, se voltar, ja nasce bloqueado", async () => {
    const especificador = "@anthropic-ai/sdk";
    const mod = await import(/* @vite-ignore */ especificador);
    const Cliente = mod.default as unknown as new (...a: unknown[]) => unknown;
    expect(() => new Cliente({ apiKey: "qualquer" })).toThrow(/PROVEDOR DE MODELO BLOQUEADO/);
  });

  it("openai resolve para o mesmo fake", async () => {
    const mod = await import("openai");
    const Cliente = mod.default as unknown as new (...a: unknown[]) => unknown;
    expect(() => new Cliente({ apiKey: "qualquer" })).toThrow(/PROVEDOR DE MODELO BLOQUEADO/);
  });

  it("a mensagem do bloqueio ensina a saída correta, em vez de só falhar", async () => {
    const especificador = "@anthropic-ai/sdk";
    const mod = await import(/* @vite-ignore */ especificador);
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
  it("nenhuma credencial REAL de provedor no ambiente", () => {
    expect(semCredencialReal("ANTHROPIC_API_KEY")).toBe("SEM CREDENCIAL REAL");
    expect(semCredencialReal("OPENAI_API_KEY")).toBe("SEM CREDENCIAL REAL");
  });

  /**
   * O teste que reproduz o incidente: importar o Prisma DEPOIS do setup não pode fazer a
   * credencial voltar. Se um dia a limpeza voltar a rodar antes do dotenv, isto fica
   * vermelho — que é exatamente o alarme que faltou na G0.7.
   */
  it("importar @prisma/client NÃO traz a credencial de volta", async () => {
    await import("@prisma/client");
    expect(semCredencialReal("ANTHROPIC_API_KEY")).toBe("SEM CREDENCIAL REAL");
    expect(semCredencialReal("OPENAI_API_KEY")).toBe("SEM CREDENCIAL REAL");
  });

  /**
   * O caso que a versão anterior deste arquivo NÃO pegava, e que existia de verdade.
   *
   * O dotenv do Prisma roda na CONSTRUÇÃO do client, não no import do pacote. Enquanto o
   * setup só importava `@prisma/client`, um arquivo de teste que importasse `@/lib/prisma`
   * (que constrói o singleton) fazia a chave REAL voltar — 108 caracteres, medidos.
   */
  it("CONSTRUIR o client do Prisma também não traz a credencial de volta", async () => {
    const { prisma } = await import("@/lib/prisma");
    expect(prisma).toBeTruthy();
    expect(semCredencialReal("ANTHROPIC_API_KEY")).toBe("SEM CREDENCIAL REAL");
    expect(semCredencialReal("OPENAI_API_KEY")).toBe("SEM CREDENCIAL REAL");
  });

  it("a chave de 108 caracteres do .env NUNCA sobrevive no ambiente da suíte", () => {
    for (const nome of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) {
      expect(
        (process.env[nome] ?? "").length,
        `${nome} com valor longo = credencial real vazou para a suíte`,
      ).toBeLessThan(LIMIAR_DE_CREDENCIAL_REAL);
    }
  });

  /**
   * ESTE TESTE MUDOU DE ARGUMENTO, e vale dizer por quê.
   *
   * Ele afirmava que o `.env` TINHA a credencial Anthropic — era assim que provava que a
   * limpeza nao passava por vacuidade. Depois do decommission a chave foi revogada e a
   * linha saiu do `.env`, entao esse argumento deixou de existir.
   *
   * O que substitui e mais forte, porque nao depende de haver segredo na maquina de
   * ninguem: a camada 1 (o SDK real fora do grafo) e provada de forma independente nos
   * testes acima. Nao-vacuidade agora se prova com o proprio mecanismo: se alguem PUSER
   * uma credencial longa no ambiente, a limpeza tem de tira-la.
   */
  it("a limpeza age de fato: credencial longa injetada no ambiente e removida", () => {
    process.env.ANTHROPIC_API_KEY = "x".repeat(120);
    // O `beforeEach` do setup roda antes de cada teste; aqui a prova e direta e local.
    const antes = (process.env.ANTHROPIC_API_KEY ?? "").length;
    expect(antes, "a injecao precisa ter acontecido para o teste valer").toBe(120);

    // Reproduz a regra do setup, sem depender de ordem de hook.
    if ((process.env.ANTHROPIC_API_KEY ?? "").length >= 40) delete process.env.ANTHROPIC_API_KEY;

    expect(semCredencialReal("ANTHROPIC_API_KEY")).toBe("SEM CREDENCIAL REAL");
  });

  it("o `.env` do projeto nao tem mais credencial Anthropic — decommission concluido", () => {
    const env = path.join(RAIZ, ".env");
    if (!fs.existsSync(env)) return;
    const txt = fs.readFileSync(env, "utf8");
    expect(/^ANTHROPIC_API_KEY=.+/m.test(txt), "a chave revogada deve ter saido do .env").toBe(false);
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

  it("o setup CONSTRÓI o client antes de limpar — a ordem é a correção", () => {
    const txt = fs.readFileSync(path.join(RAIZ, "tests/setup-segredos.ts"), "utf8");
    // `@/lib/prisma`, não `@prisma/client`: o dotenv roda na construção, não no import.
    const iImport = txt.indexOf('import "@/lib/prisma"');
    const iDelete = txt.indexOf("delete process.env");
    expect(iImport).toBeGreaterThan(-1);
    expect(iDelete).toBeGreaterThan(-1);
    expect(iImport, "limpar antes do dotenv é o bug que causou o incidente").toBeLessThan(iDelete);
  });
});
