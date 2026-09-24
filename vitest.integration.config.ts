import { defineConfig } from "vitest/config";
import path from "node:path";
import fs from "node:fs";

// Carrega .env.staging (DATABASE_URL isolado, porta 5544). NUNCA prod.
const envPath = path.resolve(__dirname, ".env.staging");
const env: Record<string, string> = {};
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/);
    if (m) env[m[1]] = m[2];
  }
}

if (!env.DATABASE_URL || !env.DATABASE_URL.includes("5544")) {
  throw new Error(
    "Integração exige .env.staging com DATABASE_URL na porta 5544 (banco isolado). Abortado por segurança.",
  );
}

export default defineConfig({
  test: {
    setupFiles: ["./tests/setup-segredos.ts"],
    environment: "node",
    globals: false,
    include: ["tests/integration/**/*.test.ts"],
    // Testes de concorrência tocam o mesmo banco → serial entre arquivos.
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 30000,
    env,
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
