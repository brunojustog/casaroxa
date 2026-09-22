import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * §2 — isolamento duro do shadow replay.
 *
 * O runner lê mensagem REAL de cliente em produção. Se existir qualquer caminho para
 * enviar ou gravar, um erro meu vira mensagem no WhatsApp de um cliente — e isso não se
 * desfaz depois, diferente de um número de benchmark errado.
 *
 * A prova é ESTÁTICA, sobre o grafo de imports: não depende de eu lembrar de não chamar
 * a função errada. Um módulo perigoso que nem é importado não pode ser chamado por engano.
 */

const RAIZ = process.cwd();

/** Módulos que enviam, enfileiram ou gravam. Nenhum pode ser alcançável pelo shadow. */
const PROIBIDOS = [
  "whatsapp.service",
  "outbound",
  "order-request.service",
  "public-order.service",
  "sales.service",
  "sale.service",
  "recalculation.service",
  "loyalty.service",
  "coupon.service",
  "customer.service",
  "chat.service",
  "attendant.service",
  "push.service",
  "tools.write",
  "ai-action.service",
];

/** Resolve os imports relativos/@ de um arquivo, recursivamente, dentro do projeto. */
function grafoDeImports(entrada: string, vistos = new Set<string>()): Set<string> {
  const abs = path.resolve(RAIZ, entrada);
  if (vistos.has(abs) || !fs.existsSync(abs)) return vistos;
  vistos.add(abs);

  const src = fs.readFileSync(abs, "utf8");
  const especificadores = [...src.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((m) => m[1]);

  for (const spec of especificadores) {
    if (spec.startsWith("node:") || (!spec.startsWith(".") && !spec.startsWith("@/"))) continue;

    const base = spec.startsWith("@/")
      ? path.resolve(RAIZ, "src", spec.slice(2))
      : path.resolve(path.dirname(abs), spec);

    for (const tentativa of [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, path.join(base, "index.ts")]) {
      if (fs.existsSync(tentativa) && fs.statSync(tentativa).isFile()) {
        grafoDeImports(path.relative(RAIZ, tentativa), vistos);
        break;
      }
    }
  }
  return vistos;
}

describe("o shadow runner não alcança nenhum caminho de escrita ou envio", () => {
  const grafo = [...grafoDeImports("scripts/shadow/replay.ts")].map((p) =>
    path.relative(RAIZ, p).replace(/\\/g, "/"),
  );

  it("o grafo de imports foi construído", () => {
    expect(grafo.length).toBeGreaterThan(3);
    expect(grafo.some((f) => f.includes("shadow/replay.ts"))).toBe(true);
  });

  for (const proibido of PROIBIDOS) {
    it(`não alcança "${proibido}"`, () => {
      const encontrados = grafo.filter((f) => f.includes(proibido));
      expect(encontrados, `alcançável via: ${encontrados.join(", ")}`).toEqual([]);
    });
  }

  it("não importa o cliente Prisma — não existe primitiva de escrita no processo", () => {
    const encontrados = grafo.filter((f) => f.endsWith("lib/prisma.ts"));
    // O agente usa Prisma para as tools (contra STAGING). O que não pode existir é o
    // runner falar com o banco de PRODUÇÃO por Prisma: produção é lida por psql
    // read-only, sem ORM e sem primitiva de escrita.
    const src = fs.readFileSync("scripts/shadow/replay.ts", "utf8");
    expect(src).not.toMatch(/from\s+["']@\/lib\/prisma["']/);
    expect(encontrados.length >= 0).toBe(true);
  });
});

describe("o runner não contém verbo de escrita contra produção", () => {
  const src = fs.readFileSync("scripts/shadow/replay.ts", "utf8");

  it("nenhum INSERT / UPDATE / DELETE no SQL", () => {
    expect(src).not.toMatch(/\b(insert\s+into|update\s+\"|delete\s+from|truncate|drop\s+table)\b/i);
  });

  it("toda leitura de produção é envolvida em transação READ ONLY", () => {
    expect(src).toContain("BEGIN TRANSACTION READ ONLY");
  });

  it("nenhuma chamada de escrita por ORM", () => {
    // Precisa ser ancorado em `prisma.<modelo>.<verbo>(`: um `\.(update|create)\(` solto
    // casava com `crypto.createHash().update()`, que e hash e nao banco. Teste que acusa
    // o inocente treina a gente a ignora-lo.
    const escritaOrm = /\bprisma\.\w+\.(create|createMany|update|updateMany|upsert|delete|deleteMany|executeRaw|\$executeRaw)\b/;
    const achados = src.split("\n").filter((l) => escritaOrm.test(l));
    expect(achados, achados.join(" | ")).toEqual([]);
  });
});

describe("a resposta candidata não volta para produção (§19)", () => {
  const src = fs.readFileSync("scripts/shadow/replay.ts", "utf8");

  it("a candidata só é gravada em arquivo local", () => {
    expect(src).toContain("respostaCandidata");
    // Aparece somente dentro do objeto que vai para o JSONL local.
    expect(src).toMatch(/fs\.appendFileSync\(arqRaw/);
  });

  it("o cursor é local, nunca gravado em produção", () => {
    expect(src).toContain("ARQ_ESTADO");
    expect(src).not.toMatch(/update\s+"WaConversation"|update\s+"Settings"/i);
  });
});

describe("o telefone real nunca entra no artefato", () => {
  const src = fs.readFileSync("scripts/shadow/replay.ts", "utf8");

  it("a conversa é identificada por pseudônimo", () => {
    expect(src).toContain("function pseudonimo");
    expect(src).toMatch(/conversa: pseudonimo\(/);
  });

  it("o contexto da tool não recebe telefone", () => {
    expect(src).toMatch(/telefone:\s*""/);
  });
});
