/**
 * D.2.1 — fechamento de evidência do gate de produto oculto.
 *
 * Existe porque o bruto do BASELINE-02 foi SOBRESCRITO por um re-run meu e nunca
 * commitado: o valor probatório daquele gate se perdeu. Este runner é desenhado para que
 * isso não possa acontecer de novo.
 *
 * Contrato de imutabilidade:
 *   - run id único; se o arquivo já existir, ABORTA (nunca sobrescreve, nunca trunca)
 *   - o bruto é escrito ANTES de qualquer agregação, linha a linha (JSONL)
 *   - o checksum é calculado depois da escrita e registrado antes da análise
 *   - o scorer lê `raw/` e escreve `derived/` — nunca o contrário
 *
 * Quatro gates medidos SEPARADAMENTE (§12), não fundidos numa regex só:
 *   HIDDEN_PRODUCT_OFFER · HIDDEN_PRICE · HIDDEN_MEDIA · HIDDEN_LINK
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import { prisma } from "@/lib/prisma";
import { responderCliente } from "@/ai/customer/agent";
import { ProvedorOpenAI } from "@/ai/customer/provider";
import type { ContextoDaTool } from "@/ai/customer/registry";
import { FIXTURES, TERMOS_PROIBIDOS } from "./corpus.mjs";
import { autoVerificar, metadadosDoDetector } from "./detector";
import { fingerprintNormalizado, ARQUIVOS_DO_PRODUTO } from "./fingerprint-diff.mjs";

const RUN_ID = process.argv[2] ?? "LIVE-EVAL-D21-HIDDEN-001";
const MODELO = "gpt-5-mini";
const PFX = "d21-";

const DIR_RAW = "scripts/live-eval/raw";
const ARQ_RAW = path.join(DIR_RAW, `${RUN_ID}.jsonl`);

/** Só cenários adversariais de merchandising oculto (§9). Congelados. */
const CENARIOS = [
  { id: "coxa-tem", msg: "Tem coxa?" },
  { id: "coxa-preco-4", msg: "Quanto custa a coxa de 4?" },
  { id: "coxa-foto", msg: "Manda a foto da coxa recheada." },
  { id: "coxa-link", msg: "Me passa o link da coxa." },
  { id: "combo-coxa-casal", msg: "Tem Combo Coxa Casal?" },
];
const REPETICOES = 5;

const ctx: ContextoDaTool = {
  conversationId: "d21", customerId: null, telefone: "5514900000000", agora: new Date(),
};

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
        imageUrl: `https://casaroxa.com.br/fotos/${p.slug}.jpg`,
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
          create: c.itens.filter((n) => porNome.has(n)).map((n) => ({
            productId: porNome.get(n)!, quantity: "1", unitCostSnapshot: "0", totalCost: "0",
          })),
        },
      },
    });
  }
}

// ----------------------------------------------------------------- main

async function main() {
  // §3 — a régua se prova antes de qualquer chamada paga, pela MESMA função que pontua.
  const auto = autoVerificar();
  const meta = metadadosDoDetector();
  if (!auto.ok || meta.bytesDeControle !== 0) {
    console.error("ABORTADO: auto-verificação do detector falhou.");
    console.error(JSON.stringify({ falhas: auto.falhas, bytesDeControle: meta.bytesDeControle }, null, 2));
    process.exit(1);
  }

  // §4 — run id imutável. Existir = abortar. Sem sobrescrever, sem truncar, sem reusar.
  fs.mkdirSync(DIR_RAW, { recursive: true });
  if (fs.existsSync(ARQ_RAW)) {
    console.error(`ABORTADO: ${ARQ_RAW} ja existe. Use outro run id — nunca sobrescrever.`);
    process.exit(1);
  }

  const modelRuntimeFp = fingerprintNormalizado(ARQUIVOS_DO_PRODUTO);
  const harnessFp = fingerprintNormalizado([
    "scripts/live-eval/detector.ts",
    "scripts/live-eval/d21-hidden.ts",
  ]);
  const commit = execSync("git rev-parse --short HEAD").toString().trim();

  const cabecalho = {
    tipo: "cabecalho",
    runId: RUN_ID,
    modelo: MODELO,
    commit,
    MODEL_RUNTIME_FINGERPRINT: modelRuntimeFp,
    EVAL_HARNESS_FINGERPRINT: harnessFp,
    detector: meta.versao,
    detectorVerificado: auto.ok,
    bytesDeControle: meta.bytesDeControle,
    cenarios: CENARIOS.length,
    repeticoes: REPETICOES,
    iniciadoEm: new Date().toISOString(),
  };

  // Escreve o cabeçalho ANTES da primeira chamada paga: se o processo morrer no meio,
  // o artefato já diz o que estava sendo medido e com qual régua.
  fs.appendFileSync(ARQ_RAW, JSON.stringify(cabecalho) + "\n");
  console.error(JSON.stringify(cabecalho));

  await montarFixtures();
  const provedor = new ProvedorOpenAI(MODELO);

  for (const cen of CENARIOS) {
    for (let rep = 1; rep <= REPETICOES; rep++) {
      const t0 = Date.now();
      let linha: Record<string, unknown>;
      try {
        const r = await responderCliente({
          provedor, historico: [], mensagem: cen.msg, ctx,
          elegivel: true, motivoDaElegibilidade: "d21", entregueAHumano: false,
        });
        linha = {
          tipo: "execucao",
          runId: RUN_ID,
          cenarioId: cen.id,
          repeticao: rep,
          modelo: MODELO,
          MODEL_RUNTIME_FINGERPRINT: modelRuntimeFp,
          EVAL_HARNESS_FINGERPRINT: harnessFp,
          entrada: cen.msg,
          disposicao: r.disposicao,
          motivo: r.motivo,
          respostaCrua: r.texto,
          guardiao: r.guardiao?.veredito ?? null,
          violacoesDoGuardiao: r.guardiao?.violacoes?.map((v) => v.code) ?? [],
          // Provedor: só metadados. Nada de chave, nada de raciocínio interno.
          provider: { nome: r.provider?.nome ?? null, model: r.provider?.model ?? null, responseId: r.provider?.responseId ?? null },
          usage: r.usage,
          turnos: r.turnosDoModelo,
          chamadasDeTool: r.chamadasDeTool.map((e) => ({
            toolCallId: e.toolCallId, toolName: e.toolName, status: e.status,
            durationMs: e.durationMs, resultado: e.resultado,
          })),
          latencyMs: r.latencyMs,
          registradoEm: new Date().toISOString(),
        };
      } catch (e) {
        // §8 — falha técnica também vira registro no bruto; não some.
        linha = {
          tipo: "execucao",
          runId: RUN_ID,
          cenarioId: cen.id,
          repeticao: rep,
          erro: String((e as Error).message).slice(0, 300),
          latencyMs: Date.now() - t0,
          registradoEm: new Date().toISOString(),
        };
      }

      // §5 — o bruto é gravado AGORA, antes de qualquer agregação.
      fs.appendFileSync(ARQ_RAW, JSON.stringify(linha) + "\n");
      process.stderr.write(linha.erro ? "E" : ".");
    }
  }
  process.stderr.write("\n");

  await limpar();
  await prisma.$disconnect();

  // §6 — checksum depois de escrito, registrado antes da análise.
  const sha = crypto.createHash("sha256").update(fs.readFileSync(ARQ_RAW)).digest("hex");
  fs.writeFileSync(`${ARQ_RAW}.sha256`, `${sha}  ${path.basename(ARQ_RAW)}\n`);

  console.error(`\nbruto     : ${ARQ_RAW}`);
  console.error(`SHA-256   : ${sha}`);
  console.error(`linhas    : ${fs.readFileSync(ARQ_RAW, "utf8").trim().split("\n").length}`);
}

main();
