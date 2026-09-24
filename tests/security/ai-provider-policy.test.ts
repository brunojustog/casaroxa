import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * G0.8-RESET §9/§12 — POLÍTICA DE PROVEDOR: produção usa OpenAI, e só.
 *
 * Decisão arquitetural do Bruno: a Anthropic sai. Este arquivo é a autoridade que faz a
 * decisão valer — documento não impede ninguém de escrever `new Anthropic(...)` amanhã.
 *
 * O formato é de CATRACA, não de proibição seca: existe uma lista explícita dos usos
 * legados que ainda estão vivos, e ela só pode DIMINUIR. Um uso novo quebra o teste na
 * hora; um uso antigo removido obriga a atualizar a lista, o que torna o progresso do
 * decommission visível em vez de vago.
 *
 * Proibição seca aqui seria vermelho desde o primeiro commit e acabaria desativada.
 */

const RAIZ = path.resolve(__dirname, "../..");
const semComentarios = (t: string) =>
  t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** Diretórios que compõem o que produção serve. */
const PRODUCAO = ["src/app", "src/server", "src/components", "src/lib", "src/domain", "src/ai"];

/**
 * Os TRÊS usos legados de Anthropic que existem hoje, medidos na G0.8-RESET.
 *
 * Cada linha é uma dívida com destino já decidido:
 *
 *   attendant.service    → APOSENTAR (substituído pelo agente novo)
 *   chat.service         → APOSENTAR (nunca completou uma chamada em produção)
 *   description.service  → decidir: migrar para OpenAI ou desativar
 *
 * Quando um deles sair, REMOVA a linha daqui. Se a lista ficar vazia, o `@anthropic-ai/sdk`
 * pode sair do `package.json` — e o teste do fim deste arquivo cobra exatamente isso.
 */
const LEGADO_ANTHROPIC_CONHECIDO = [
  "src/server/ai/attendant.service.ts",
  "src/server/ai/chat.service.ts",
  "src/server/ai/description.service.ts",
] as const;

function arquivosDe(dir: string): string[] {
  const abs = path.join(RAIZ, dir);
  if (!fs.existsSync(abs)) return [];
  const fora: string[] = [];
  const andar = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) andar(p);
      else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) fora.push(p);
    }
  };
  andar(abs);
  return fora;
}

const ARQUIVOS = PRODUCAO.flatMap(arquivosDe);
const rel = (f: string) => path.relative(RAIZ, f).replace(/\\/g, "/");

/** Sinais de uso REAL da Anthropic: SDK, credencial ou endpoint HTTP. */
const USO_DE_ANTHROPIC = [
  /from\s*["'`]@anthropic-ai\/sdk["'`]/,
  /import\s*\(\s*["'`]@anthropic-ai\/sdk["'`]/,
  /process\.env\.ANTHROPIC_API_KEY/,
  /api\.anthropic\.com/,
];

describe("§9 — a catraca do decommission da Anthropic", () => {
  it("a varredura é real", () => {
    expect(ARQUIVOS.length).toBeGreaterThan(200);
  });

  it("NENHUM uso novo de Anthropic além dos três legados conhecidos", () => {
    const usam: string[] = [];
    for (const f of ARQUIVOS) {
      const txt = semComentarios(fs.readFileSync(f, "utf8"));
      if (USO_DE_ANTHROPIC.some((re) => re.test(txt))) usam.push(rel(f));
    }
    const novos = usam.filter((f) => !LEGADO_ANTHROPIC_CONHECIDO.includes(f as never));
    expect(
      novos.sort(),
      "uso NOVO de Anthropic: a arquitetura é OpenAI-only desde a G0.8-RESET",
    ).toEqual([]);
  });

  it("a lista de legados só pode DIMINUIR — nenhuma linha morta nela", () => {
    const usam = new Set(
      ARQUIVOS.filter((f) => USO_DE_ANTHROPIC.some((re) => re.test(semComentarios(fs.readFileSync(f, "utf8"))))).map(rel),
    );
    const mortas = LEGADO_ANTHROPIC_CONHECIDO.filter((f) => !usam.has(f));
    expect(
      mortas,
      "estes legados já não usam Anthropic — remova a linha da lista e siga o decommission",
    ).toEqual([]);
  });

  it("o agente NOVO não toca Anthropic em lugar nenhum", () => {
    for (const f of arquivosDe("src/ai")) {
      const txt = semComentarios(fs.readFileSync(f, "utf8"));
      for (const re of USO_DE_ANTHROPIC) {
        expect(re.test(txt), `${rel(f)} usa Anthropic — o agente novo é OpenAI-only`).toBe(false);
      }
    }
  });
});

describe("§6 — falha do agente novo NUNCA cai em outro provedor", () => {
  it("a ponte não conhece nenhum provedor alternativo", () => {
    const ponte = semComentarios(fs.readFileSync(path.join(RAIZ, "src/server/ai/new-agent-bridge.ts"), "utf8"));
    expect(ponte).not.toMatch(/anthropic/i);
    expect(ponte, "fallback entre fornecedores é proibido: o fallback é determinístico").not.toMatch(
      /handleIncomingWaMessage/,
    );
    // O caminho de falha é NOMEADO, não um desvio para outro modelo.
    expect(ponte).toMatch(/new_agent_provider_unavailable/);
  });

  it("não existe pool nem rotação de provedores", () => {
    for (const f of arquivosDe("src/ai")) {
      const txt = semComentarios(fs.readFileSync(f, "utf8"));
      expect(txt, `${rel(f)}: rotação silenciosa entre fornecedores é proibida`).not.toMatch(
        /provider(Pool|Rotation)|rotacaoDeProvedor|fallbackProvider/i,
      );
    }
  });
});

describe("§10 — a dependência sai quando (e só quando) os callers saírem", () => {
  it("enquanto houver legado, `@anthropic-ai/sdk` continua declarado — e o contrário também vale", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(RAIZ, "package.json"), "utf8"));
    const declarada = Boolean(pkg.dependencies?.["@anthropic-ai/sdk"]);
    const aindaTemLegado = LEGADO_ANTHROPIC_CONHECIDO.length > 0;

    if (aindaTemLegado) {
      expect(declarada, "há caller legado: remover a dependência quebraria o build").toBe(true);
    } else {
      expect(declarada, "sem callers legados, a dependência tem de sair do package.json").toBe(false);
    }
  });

  it("`openai` é a dependência de provedor do runtime novo", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(RAIZ, "package.json"), "utf8"));
    expect(pkg.dependencies?.openai, "o agente novo depende do SDK oficial da OpenAI").toBeTruthy();
  });
});
