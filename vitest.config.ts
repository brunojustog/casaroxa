import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  // Tooling de TESTE apenas (doc 111 §13): vitest 4 (rolldown) precisa do runtime JSX automático para importar componentes
  // .tsx (tsconfig jsx=preserve) em testes de render SSR. Não altera o build/runtime produtivo (next build não lê este arquivo).
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    setupFiles: ["./tests/setup-segredos.ts"],
    environment: "node",
    globals: false,
    // `scripts/**` entra aqui porque o harness de eval tambem precisa de teste. O
    // detector do live-eval rodou quebrado sobre dois benchmarks inteiros (regex comecando
    // com o byte 0x08 em vez de \b) e ninguem percebeu — justamente porque so o PRODUTO
    // tinha teste, e a REGUA nao. Medicao sem verificacao e opiniao com casas decimais.
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
    },
  },
  resolve: {
    alias: [
      /**
       * G0.8-PRE §A3 — o SDK REAL nao existe em teste (tests/fakes/provedor-proibido.ts).
       *
       * Forma de ARRAY com regex de propósito: alias em objeto casa por PREFIXO, e isso
       * quebrava `openai/helpers/zod` (virava `<fake>/helpers/zod`). `^openai$` bloqueia o
       * cliente sem sequestrar os subcaminhos do pacote.
       */
      { find: /^@anthropic-ai\/sdk$/, replacement: path.resolve(__dirname, "./tests/fakes/provedor-proibido.ts") },
      { find: /^openai$/, replacement: path.resolve(__dirname, "./tests/fakes/provedor-proibido.ts") },
      { find: "@/", replacement: path.resolve(__dirname, "./src") + "/" },
    ],
  },
});
