import { defineConfig } from "vitest/config";
import path from "node:path";
import fs from "node:fs";

// LOTE 2 (segurança) — suíte SEPARADA do gate de release (tests/integration).
// Testes de REPRODUÇÃO que falham primeiro (evidência). Carrega .env.staging
// (DATABASE_URL isolado, porta 5544). NUNCA produção.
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
    "Suíte de segurança exige .env.staging com DATABASE_URL na porta 5544 (banco isolado). Abortado por segurança.",
  );
}

export default defineConfig({
  test: {
    setupFiles: ["./tests/setup-segredos.ts"],
    environment: "node",
    globals: false,
    include: ["tests/security/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 30000,
    env,
    /**
     * Relatório em JSON, sempre, a cada execução.
     *
     * Em 2026-09-24 a suíte acusou UMA falha e eu não consegui dizer qual teste era — a
     * saída rolou antes de eu filtrar, e 22 execuções seguintes em três condições (catálogo
     * cheio, catálogo vazio, Postgres recém-iniciado, estresse dos testes de concorrência)
     * não reproduziram.
     *
     * Flake que não se captura não se investiga. O relatório fica no disco: da próxima vez
     * que acontecer, o arquivo diz o teste, a asserção, o arquivo e a ordem, sem depender
     * de alguém estar olhando na hora.
     */
    reporters: ["default", "json"],
    outputFile: { json: "tests/security/.ultimo-relatorio.json" },
    /**
     * `next-auth` precisa passar pelo Vite para o alias `next/server` abaixo valer — o que
     * fica em `node_modules` é externalizado e ignora `resolve.alias`.
     *
     * Sem isto, `src/server/auth-helpers.ts` (e tudo que o importa, inclusive o atendente)
     * é IMPOSSÍVEL de importar em teste. Não é preferência de configuração: era o motivo
     * de `handleIncomingWaMessage` nunca ter tido teste nenhum.
     */
    server: { deps: { inline: [/next-auth/, /@auth\/core/] } },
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
      /**
       * `next-auth` importa `next/server` sem extensão. O bundler do Next resolve; o Node
       * puro do vitest não, e o erro só aparece quando um teste alcança a cadeia
       * `stock.service → auth-helpers → auth → next-auth`.
       */
      { find: /^next\/server$/, replacement: path.resolve(__dirname, "./node_modules/next/server.js") },
    ],
  },
});
