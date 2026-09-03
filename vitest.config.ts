import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  // Tooling de TESTE apenas (doc 111 §13): vitest 4 (rolldown) precisa do runtime JSX automático para importar componentes
  // .tsx (tsconfig jsx=preserve) em testes de render SSR. Não altera o build/runtime produtivo (next build não lê este arquivo).
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "node",
    globals: false,
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
