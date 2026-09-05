import { defineConfig } from "vitest/config";
import path from "node:path";
import { transform } from "esbuild";

/**
 * Suíte de testes de COMPONENTES (A0 / doc 89) — ISOLADA da suíte node existente.
 * environment=happy-dom (só aqui); include restrito a tests/components/*.test.tsx.
 * NÃO altera vitest.config.ts (unit/security seguem em environment=node).
 *
 * JSX: o Vitest 4 (rolldown) não transforma JSX sozinho. Em vez de adicionar
 * @vitejs/plugin-react (dependency nova, não autorizada), usamos o `esbuild` — que
 * JÁ está instalado (dep transitiva do vite) — num plugin inline mínimo que
 * transforma .tsx/.jsx do projeto (fora de node_modules) com o runtime automático
 * do React 19. Zero dependency nova.
 */
const esbuildJsx = {
  name: "esbuild-jsx",
  async transform(code: string, id: string) {
    const clean = id.split("?")[0];
    if (clean.includes("node_modules") || !/\.[jt]sx$/.test(clean)) return null;
    const result = await transform(code, {
      loader: clean.endsWith(".tsx") ? "tsx" : "jsx",
      jsx: "automatic",
      jsxImportSource: "react",
      sourcemap: true,
      sourcefile: clean,
    });
    return { code: result.code, map: result.map };
  },
};

export default defineConfig({
  plugins: [esbuildJsx],
  test: {
    environment: "happy-dom",
    globals: false,
    include: ["tests/components/**/*.test.tsx"],
    setupFiles: ["./tests/components/setup.ts"],
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
