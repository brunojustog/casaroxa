import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * G0.8 — a fronteira do agente novo MUDOU DE NATUREZA, e por isso este arquivo substitui
 * `ai-g0-inert-boundary.test.ts`.
 *
 * Aquele teste provava que **não existia caminho** de produção até `src/ai/customer`. Ele
 * foi escrito já sabendo que ficaria vermelho no dia do wiring — "e isso é o desenho, não
 * um defeito": o alarme que obriga a conexão a ser uma decisão revisada. Hoje é esse dia.
 *
 * A garantia, portanto, deixa de ser "não há caminho" e passa a ser mais exigente:
 *
 *     existe UM caminho, ele nasce da decisão de posse, e nada nele toca segredo
 *     antes de a posse existir.
 *
 * "Inerte" agora significa inalcançável por CONFIGURAÇÃO (rollout OFF), não por ausência
 * de código. É uma promessa mais fraca — e por isso precisa de prova mais forte.
 */

const RAIZ = path.resolve(__dirname, "../..");
const ler = (p: string) => fs.readFileSync(path.join(RAIZ, p), "utf8");
const semComentarios = (t: string) =>
  t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** Diretórios que compõem o que produção serve. */
const PRODUCAO = ["src/app", "src/server", "src/components", "src/lib", "src/domain"];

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

describe("G0.8 §5 — existe UM caminho de produção até o agente novo", () => {
  it("a varredura é real (não passa por vacuidade)", () => {
    expect(ARQUIVOS.length).toBeGreaterThan(200);
  });

  it("apenas a ponte alcança src/ai/customer", () => {
    const alcancam: string[] = [];
    for (const f of ARQUIVOS) {
      const txt = semComentarios(fs.readFileSync(f, "utf8"));
      if (/(from\s*["'`]|import\s*\(\s*["'`])(@\/ai\/customer|\.\.?\/.*ai\/customer)/.test(txt)) {
        alcancam.push(path.relative(RAIZ, f).replace(/\\/g, "/"));
      }
    }
    expect(alcancam.sort(), "mais de um ponto de entrada é como nasce resposta dupla").toEqual([
      "src/server/ai/new-agent-bridge.ts",
    ]);
  });

  it("a ponte é alcançada SÓ pelo ramo NEW_AGENT da decisão de posse", () => {
    const att = semComentarios(ler("src/server/ai/attendant.service.ts"));
    const chamadas = (att.match(/atenderComAgenteNovo\s*\(/g) ?? []).length;
    expect(chamadas, "uma chamada de import + uma de execução").toBe(1);

    const iPosse = att.indexOf('rota.dono === "NEW_AGENT"');
    const iPonte = att.indexOf("atenderComAgenteNovo(");
    expect(iPosse).toBeGreaterThan(-1);
    expect(iPonte).toBeGreaterThan(iPosse);
  });

  it("a decisão de posse continua ANTES de qualquer geração", () => {
    const att = semComentarios(ler("src/server/ai/attendant.service.ts"));
    const iDecisao = att.indexOf("decidirDonoDaResposta(");
    const iPonte = att.indexOf("atenderComAgenteNovo(");
    const iLegado = att.indexOf("const client = getClient()");
    expect(iDecisao).toBeGreaterThan(0);
    expect(iDecisao).toBeLessThan(iPonte);
    expect(iDecisao).toBeLessThan(iLegado);
  });

  it("falha do agente novo NÃO cai no legado", () => {
    const ponte = semComentarios(ler("src/server/ai/new-agent-bridge.ts"));
    expect(ponte).toMatch(/new_agent_provider_unavailable/);
    expect(ponte, "a ponte não pode conhecer o atendente legado").not.toMatch(
      /handleIncomingWaMessage|getClient\(/,
    );
  });
});

describe("G0.8 §4 — o segredo não é tocado no boot nem antes da posse", () => {
  it("o agente entra por import DINÂMICO — não carrega no boot", () => {
    const att = semComentarios(ler("src/server/ai/attendant.service.ts"));
    expect(att).toMatch(/await import\(\s*["']\.\/new-agent-bridge["']\s*\)/);
    expect(att, "import estático da ponte a carregaria no boot").not.toMatch(
      /^import .*new-agent-bridge/m,
    );

    const ponte = semComentarios(ler("src/server/ai/new-agent-bridge.ts"));
    expect(ponte).toMatch(/await Promise\.all\(\[\s*import\(/);
    expect(ponte).not.toMatch(/^import .*@\/ai\/customer/m);
  });

  it("o SDK da OpenAI é import dinâmico dentro do método", () => {
    const prov = ler("src/ai/customer/provider.ts");
    expect(prov).toMatch(/await import\(\s*["']openai["']\s*\)/);
    expect(prov, "import estático carregaria o SDK no boot").not.toMatch(
      /^import .* from ["']openai["']/m,
    );
  });

  it("a credencial é lida DENTRO de responder(), nunca no topo do módulo", () => {
    const prov = ler("src/ai/customer/provider.ts");
    const antesDaClasse = prov.slice(0, prov.indexOf("export class ProvedorOpenAI"));
    expect(antesDaClasse).not.toMatch(/lerCredencialOpenAI\s*\(/);
  });

  it("nenhum módulo do agente lê env no nível de módulo", () => {
    const dir = path.join(RAIZ, "src/ai/customer");
    for (const nome of fs.readdirSync(dir)) {
      if (!/\.ts$/.test(nome) || /\.test\.ts$/.test(nome)) continue;
      const txt = fs.readFileSync(path.join(dir, nome), "utf8");
      for (const linha of txt.split("\n").filter((l) => /^(const|let|export const)\s/.test(l))) {
        expect(linha, `${nome}: leitura de env no topo do módulo`).not.toMatch(/process\.env/);
      }
    }
  });

  it("a ponte não lê credencial — quem lê é o provedor, depois da posse", () => {
    const ponte = semComentarios(ler("src/server/ai/new-agent-bridge.ts"));
    expect(ponte).not.toMatch(/OPENAI_API_KEY|lerCredencialOpenAI/);
  });
});

describe("G0.8 §11/§12 — o registro de tools continua só de leitura", () => {
  it("toda tool registrada usa o prefixo cx_ e é readOnly", async () => {
    // Afirmado contra o REGISTRO, não contra o texto-fonte. A primeira versão deste teste
    // varria `name: "..."` no arquivo e acusou `orderBy: { name: "asc" }` — varredura de
    // texto não sabe a diferença entre uma tool e um campo de consulta.
    const { CUSTOMER_AGENT_TOOLS } = await import("@/ai/customer/registry");
    expect(CUSTOMER_AGENT_TOOLS.length).toBeGreaterThan(5);
    for (const t of CUSTOMER_AGENT_TOOLS) {
      expect(t.name, "tool fora do prefixo cx_").toMatch(/^cx_/);
      expect(t.readOnly, `${t.name} não é readOnly`).toBe(true);
    }
  });

  it("nenhuma tool exige papel de admin nem escreve", async () => {
    const { CUSTOMER_AGENT_TOOLS } = await import("@/ai/customer/registry");
    for (const t of CUSTOMER_AGENT_TOOLS) {
      expect((t as { requiresRole?: string }).requiresRole ?? null, `${t.name}`).toBeNull();
      expect(t.name, "nome sugere escrita").not.toMatch(/create|update|delete|cancel|refund|pay/i);
    }
  });

  it("nenhuma capacidade proibida aparece no runtime do agente", () => {
    const dir = path.join(RAIZ, "src/ai/customer");
    const PROIBIDO = [
      /prisma\.\w+\.(create|update|delete|upsert)\s*\(/,
      /sendText\s*\(/,
      /\btranscri(be|ption)\b/i,
      /\bvision\b/i,
    ];
    for (const nome of fs.readdirSync(dir)) {
      if (!/\.ts$/.test(nome) || /\.test\.ts$/.test(nome)) continue;
      const txt = semComentarios(fs.readFileSync(path.join(dir, nome), "utf8"));
      for (const re of PROIBIDO) {
        expect(re.test(txt), `${nome} contém capacidade proibida ${re}`).toBe(false);
      }
    }
  });
});
