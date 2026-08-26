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
    environment: "node",
    globals: false,
    include: ["tests/security/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 30000,
    env,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
