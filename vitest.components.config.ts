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
    setupFiles: ["./tests/setup-segredos.ts", "./tests/components/setup.ts"],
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
