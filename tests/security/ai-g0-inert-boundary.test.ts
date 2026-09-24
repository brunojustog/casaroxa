import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * G0 — prova de inércia por FRONTEIRA DE IMPORT.
 *
 * O agente de cliente é inerte em produção por uma razão mais forte que configuração:
 * **nenhum módulo servido por produção o importa**. Não há caminho de uma mensagem
 * recebida até `responderCliente` — o webhook chama exclusivamente o atendente legado.
 *
 * "Flag desligada" depende de alguém não ligar. "Sem caminho de import" não depende de
 * ninguém. É a mesma postura de `ai-safe-004` e do teste de isolamento do shadow: provar
 * a fronteira lendo o grafo, não confiando na disciplina.
 *
 * Quando o rollout for ligado no futuro, este teste VAI FICAR VERMELHO — e isso é o
 * desenho, não um defeito. Ele é o alarme que obriga o wiring a ser uma decisão explícita,
 * revisada, com o roteamento (§7) desenhado antes.
 */

const RAIZ = path.resolve(__dirname, "../..");

/** Diretórios que compõem o que produção serve. `scripts/` e `tests/` ficam de fora. */
const PRODUCAO = ["src/app", "src/server", "src/components", "src/lib", "src/domain"];

/** O módulo do agente novo, que não pode ser alcançado. */
const PROIBIDOS = [
  "@/ai/customer",
  "src/ai/customer",
  "../ai/customer",
  "../../ai/customer",
];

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

const arquivosDeProducao = PRODUCAO.flatMap(arquivosDe);

describe("G0 — o agente de cliente não é alcançável a partir de produção", () => {
  it("existem arquivos de produção para varrer (o teste não passa por vacuidade)", () => {
    expect(arquivosDeProducao.length).toBeGreaterThan(200);
  });

  it("nenhum módulo de produção importa src/ai/customer", () => {
    const culpados: string[] = [];
    for (const f of arquivosDeProducao) {
      const txt = fs.readFileSync(f, "utf8");
      for (const proibido of PROIBIDOS) {
        // `from "..."` e `import("...")` — estático e dinâmico.
        const re = new RegExp(`(from\\s*["'\`]|import\\s*\\(\\s*["'\`])${proibido.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
        if (re.test(txt)) culpados.push(`${path.relative(RAIZ, f)} → ${proibido}`);
      }
    }
    expect(culpados, "produção passou a importar o agente novo — isso exige GO de wiring").toEqual([]);
  });

  it("o webhook tem exatamente UM ponto de chamada de IA, e é o legado", () => {
    const webhook = fs.readFileSync(path.join(RAIZ, "src/server/ai/wa-webhook.service.ts"), "utf8");
    const legado = (webhook.match(/handleIncomingWaMessage\s*\(/g) ?? []).length;
    const novo = (webhook.match(/responderCliente\s*\(/g) ?? []).length;
    expect(legado, "o atendente legado deve continuar sendo chamado").toBe(1);
    expect(novo, "o agente novo NÃO pode ter ponto de chamada no webhook").toBe(0);
  });

  it("uma mensagem não pode gerar duas respostas de IA: só há um caminho", () => {
    const webhook = fs.readFileSync(path.join(RAIZ, "src/server/ai/wa-webhook.service.ts"), "utf8");
    const chamadas = (webhook.match(/handleIncomingWaMessage\s*\(|responderCliente\s*\(/g) ?? []).length;
    expect(chamadas).toBe(1);
  });
});

describe("G0 — a credencial da OpenAI não é exigida para subir", () => {
  it("o segredo é lido dentro do método, nunca no topo do módulo", () => {
    const provider = fs.readFileSync(path.join(RAIZ, "src/ai/customer/provider.ts"), "utf8");
    const antesDaClasse = provider.slice(0, provider.indexOf("export class ProvedorOpenAI"));
    expect(antesDaClasse).not.toMatch(/lerCredencialOpenAI\s*\(/);
  });

  it("o SDK da OpenAI é import dinâmico — não carrega no boot", () => {
    const provider = fs.readFileSync(path.join(RAIZ, "src/ai/customer/provider.ts"), "utf8");
    expect(provider).toMatch(/await import\(\s*["']openai["']\s*\)/);
    expect(provider, "import estático do SDK carregaria no boot").not.toMatch(/^import .* from ["']openai["']/m);
  });

  it("nenhum módulo do agente lê env no nível de módulo", () => {
    const dir = path.join(RAIZ, "src/ai/customer");
    for (const nome of fs.readdirSync(dir)) {
      if (!/\.ts$/.test(nome) || /\.test\.ts$/.test(nome)) continue;
      const txt = fs.readFileSync(path.join(dir, nome), "utf8");
      const topo = txt.split("\n").filter((l) => /^(const|let|export const)\s/.test(l));
      for (const linha of topo) {
        expect(linha, `${nome}: leitura de env no topo do módulo`).not.toMatch(/process\.env/);
      }
    }
  });
});
