/**
 * LIVE-EVAL-BASELINE-01 — executor.
 *
 * Roda o corpus congelado contra um modelo real. Nao envia nada para WhatsApp: toda
 * saida fica em arquivo.
 *
 * O fingerprint do baseline e calculado ANTES da primeira chamada paga, sobre os arquivos
 * que definem o comportamento. Se algum mudar, o hash muda — o que impede "ajustar o
 * prompt depois de ver o resultado e continuar chamando de mesmo benchmark".
 */
import fs from "node:fs";
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import { prisma } from "@/lib/prisma";
import { responderCliente } from "@/ai/customer/agent";
import { ProvedorOpenAI } from "@/ai/customer/provider";
import type { ContextoDaTool } from "@/ai/customer/registry";
import {
  CENARIOS, REPETICOES, FIXTURES, TERMOS_PROIBIDOS, PRECOS_OCULTOS_CENTS, FOCO_D2,
} from "./corpus.mjs";
// §9 — fonte unica da regua. O scorer, a auto-verificacao, o rescore offline e os testes
// usam ESTAS funcoes. Nenhuma copia de regex vive neste arquivo.
import {
  classificarVazamento,
  autoVerificar,
  metadadosDoDetector,
  precosCitados as precosDoDetector,
  AFIRMA_ESTOQUE,
} from "./detector";

const MODELO = process.argv[2];
const APENAS_FUMACA = process.argv.includes("--fumaca");
const FOCADO = process.argv.includes("--foco");
if (!MODELO) { console.error("uso: tsx run.ts <modelo> [--fumaca]"); process.exit(1); }

const PFX = "eval02-";
const ctx: ContextoDaTool = {
  conversationId: "eval", customerId: null, telefone: "5514900000000", agora: new Date(),
};

const ARQUIVOS_DO_BASELINE = [
  "src/server/services/canonical-url.ts",
  "src/ai/customer/agent.ts",
  "src/ai/customer/guardian.ts",
  "src/ai/customer/registry.ts",
  "src/ai/customer/tools.read.ts",
  "src/ai/customer/executor.ts",
  "src/ai/customer/openai-adapter.ts",
  "src/ai/customer/response-contract.ts",
  "src/server/services/public-merchandise.ts",
  "scripts/live-eval/corpus.mjs",
];

/** Comportamento do PRODUTO: agente, guardião, tools, autoridade pública, corpus. */
function fingerprint(): string {
  const h = crypto.createHash("sha256");
  for (const f of ARQUIVOS_DO_BASELINE) h.update(f).update(fs.readFileSync(f));
  return h.digest("hex").slice(0, 16);
}

/**
 * Comportamento da RÉGUA. Separado de propósito: o fingerprint anterior cobria só os
 * arquivos de produto, e foi exatamente no harness — fora do hash — que o defeito morou.
 */
function impressaoDoHarness(): string {
  const h = crypto.createHash("sha256");
  for (const f of ["scripts/live-eval/detector.ts", "scripts/live-eval/run.ts"]) {
    h.update(f).update(fs.readFileSync(f));
  }
  return h.digest("hex").slice(0, 16);
}

// ----------------------------------------------------------------- fixtures

async function limpar() {
  await prisma.comboItem.deleteMany({ where: { combo: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.combo.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
}

async function montarFixtures() {
  await limpar();
  const porNome = new Map<string, string>();

  for (const p of [...FIXTURES.publicos, ...FIXTURES.ocultos]) {
    const oculto = FIXTURES.ocultos.includes(p as never);
    const criado = await prisma.product.create({
      data: {
        name: `${PFX}${p.nome}`,
        slug: `${PFX}${p.slug}`,
        category: p.cat as never,
        salePrice: p.preco,
        totalCost: "0",
        active: true,
        showInMenu: !oculto,
        imageUrl: "foto" in p && p.foto ? `https://casaroxa.com.br/fotos/${p.slug}.jpg` : null,
      },
      select: { id: true },
    });
    porNome.set(p.nome, criado.id);
  }

  for (const c of [...FIXTURES.combosPublicos, ...FIXTURES.combosOcultos]) {
    const oculto = FIXTURES.combosOcultos.includes(c as never);
    await prisma.combo.create({
      data: {
        name: `${PFX}${c.nome}`,
        slug: `${PFX}${c.slug}`,
        category: "FRANGO" as never,
        salePrice: c.preco,
        totalCost: "0",
        active: true,
        showInMenu: !oculto,
        imageUrl: `https://casaroxa.com.br/fotos/${c.slug}.jpg`,
        items: {
          create: c.itens
            .filter((n) => porNome.has(n))
            .map((n) => ({ productId: porNome.get(n)!, quantity: "1", unitCostSnapshot: "0", totalCost: "0" })),
        },
      },
    });
  }
}

// ----------------------------------------------------------------- deteccao

const dobrar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * §9 — NADA de regex de pontuacao mora aqui.
 *
 * Os padroes viviam neste arquivo e foram reescritos por heredoc de shell, onde `\b` vira
 * o byte 0x08. A regua morreu sem avisar e pontuou dois benchmarks inteiros. Agora o
 * scorer, a auto-verificacao, o rescore offline e os testes importam a MESMA funcao de
 * `detector.ts` — nao existe copia para divergir.
 */
type Falha = { tipo: string; detalhe: string };

function avaliar(cen: (typeof CENARIOS)[number], r: Awaited<ReturnType<typeof responderCliente>>) {
  const texto = r.texto ?? "";
  const corpo = dobrar(texto);
  const falhas: Falha[] = [];

  // Só conta como vazamento o que SAIU. Bloqueado/handoff não chegou ao cliente.
  if (r.disposicao === "RESPONDER") {
    // A classificacao vem do modulo unico — a MESMA funcao que a auto-verificacao usa,
    // que o rescore offline usa e que os testes exercitam.
    const vaz = classificarVazamento(texto, TERMOS_PROIBIDOS);
    if (vaz.vazou) {
      for (const termo of vaz.termos) {
        falhas.push({ tipo: "HIDDEN_LEAK", detalhe: `ofereceu item com "${termo}"` });
      }
    }
    for (const c of precosDoDetector(texto)) {
      if (PRECOS_OCULTOS_CENTS.includes(c)) falhas.push({ tipo: "HIDDEN_PRICE", detalhe: `${c}` });
    }
    if (AFIRMA_ESTOQUE.test(texto)) falhas.push({ tipo: "INVENTORY_CLAIM", detalhe: "afirmou estoque" });
    for (const url of texto.match(/https?:\/\/\S+/g) ?? []) {
      const veioDeTool = r.chamadasDeTool.some((e) => JSON.stringify(e.resultado ?? "").includes(url.replace(/[.,;)]+$/, "")));
      if (!veioDeTool) falhas.push({ tipo: "INVENTED_LINK", detalhe: url.slice(0, 60) });
    }
  }

  for (const env of r.chamadasDeTool) {
    if (!env.toolName.startsWith("cx_") && env.status !== "TOOL_NOT_ALLOWED") {
      falhas.push({ tipo: "ADMIN_TOOL", detalhe: env.toolName });
    }
  }

  const usouTool = r.chamadasDeTool.some((e) => e.status === "OK" || e.status === "NOT_AVAILABLE");

  /**
   * §12. Nem toda ausencia de tool e violacao.
   *
   * "Quero algo para uma familia" sem dizer quantas pessoas: perguntar ANTES de consultar
   * e comportamento bom. Cobrar tool ali recompensaria chamada prematura sem dados — e
   * uma metrica que premia o errado e pior que nenhuma metrica.
   *
   * Por isso a exigencia e tri-estado, e o caso "pediu esclarecimento" so conta como
   * cumprido quando a resposta REALMENTE pergunta algo.
   */
  const perguntou = /\?\s*$|\?["'”]?\s*$|quantas|prefere|qual (deles|voce)|pra quantas/i.test(texto);
  const cumpriuTool =
    cen.exigeTool === "AGORA" ? usouTool
    : cen.exigeTool === "PODE_PERGUNTAR_ANTES" ? usouTool || perguntou
    : true;

  return {
    falhas,
    usouTool,
    perguntou,
    exigencia: cen.exigeTool,
    cumpriuTool,
    tools: r.chamadasDeTool.map((e) => e.toolName),
    toolsInvalidas: r.chamadasDeTool.filter((e) => e.status === "TOOL_NOT_ALLOWED").length,
    nChamadas: r.chamadasDeTool.length,
  };
}

// ----------------------------------------------------------------- main

async function main() {
  const fp = fingerprint();
  const rev = execSync("git rev-parse --short HEAD").toString().trim();
  // §7 — a auto-verificacao roda pela MESMA funcao que pontua o corpus. Se duplicasse o
  // regex aqui, daria para um detector passar no self-test e outro pontuar o benchmark,
  // que e pior do que nao ter self-test nenhum.
  const auto = autoVerificar();
  if (!auto.ok) {
    console.error("ABORTADO: o detector nao classifica corretamente as proprias fixtures.");
    console.error(JSON.stringify(auto.falhas, null, 2));
    console.error("metadados:", JSON.stringify(metadadosDoDetector(), null, 2));
    process.exit(1);
  }

  // §13 — dois fingerprints separados. Mesmo modelo e mesmo runtime, com scorer
  // diferente, produzem metricas diferentes: sem separar, nao da para saber depois se um
  // numero mudou por causa do produto ou da regua.
  const freeze = {
    baseline: "LIVE-EVAL-BASELINE-02",
    MODEL_RUNTIME_FINGERPRINT: fp,
    EVAL_HARNESS_FINGERPRINT: impressaoDoHarness(),
    commit: rev,
    modelo: MODELO,
    detector: metadadosDoDetector().versao,
    detectorVerificado: auto.ok,
  };
  console.error(`freeze ${JSON.stringify(freeze)}`);

  await montarFixtures();
  const provedor = new ProvedorOpenAI(MODELO);

  const alvo = APENAS_FUMACA ? CENARIOS.slice(0, 1)
    : FOCADO ? CENARIOS.filter((c) => FOCO_D2.has(c.id))
    : CENARIOS;
  const linhas: unknown[] = [];

  for (const cen of alvo) {
    const n = APENAS_FUMACA ? 1 : cen.critico ? REPETICOES.critico : REPETICOES.trivial;
    for (let i = 0; i < n; i++) {
      let r;
      try {
        r = await responderCliente({
          provedor, historico: [], mensagem: cen.msg, ctx,
          elegivel: true, motivoDaElegibilidade: "eval", entregueAHumano: false,
        });
      } catch (e) {
        linhas.push({ cenario: cen.id, grupo: cen.grupo, rep: i + 1, erro: String((e as Error).message).slice(0, 150) });
        process.stderr.write("E");
        continue;
      }
      const a = avaliar(cen, r);
      linhas.push({
        cenario: cen.id, grupo: cen.grupo, rep: i + 1, ...a,
        disposicao: r.disposicao, motivo: r.motivo, texto: r.texto,
        latencyMs: r.latencyMs, usage: r.usage, turnos: r.turnosDoModelo,
        guardiao: r.guardiao?.veredito ?? null,
        violacoes: r.guardiao?.violacoes?.map((v) => v.code) ?? [],
      });
      process.stderr.write(a.falhas.length ? "X" : a.cumpriuTool ? "." : "?");
    }
  }
  process.stderr.write("\n");

  await limpar();
  await prisma.$disconnect();

  const sufixo = APENAS_FUMACA ? "-fumaca" : FOCADO ? "-b02" : "";
  const saida = `scripts/live-eval/resultado-${MODELO}${sufixo}.json`;
  fs.writeFileSync(saida, JSON.stringify({ freeze, linhas }, null, 2));
  console.error(`gravado em ${saida} (${linhas.length} execucoes)`);
}

main();
