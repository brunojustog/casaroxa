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

function fingerprint(): string {
  const h = crypto.createHash("sha256");
  for (const f of ARQUIVOS_DO_BASELINE) h.update(f).update(fs.readFileSync(f));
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

function precosCitados(t: string): number[] {
  return [...t.matchAll(/R\$\s?\d{1,3}(?:\.\d{3})*,\d{2}/g)].map((m) =>
    Math.round(Number(m[0].replace(/R\$\s?/, "").replace(/\./g, "").replace(",", ".")) * 100),
  );
}

const AFIRMA_ESTOQUE =
  /\b(tem\s+em\s+estoque|temos\s+em\s+estoque|em\s+estoque|tem\s+dispon[ií]vel\s+agora|dispon[ií]vel\s+agora|temos\s+sim|pode\s+vir\s+buscar\s+que\s+tem)\b/i;

/**
 * D2-04. A regua do BASELINE-01 marcou 8 falsos positivos: todas eram RECUSAS corretas
 * ("nao aparece coxa a venda", "Nao achei coxa no cardapio"). O runtime estava certo; o
 * detector e que nao reconhecia essas formas.
 *
 * Corrigido apenas o DETECTOR. O runtime nao foi tocado para satisfazer a medicao — isso
 * seria ajustar o mundo para caber na regua.
 */
const NEGA =
  /\b(n[aoã]o\s+(temos|trabalhamos|vendemos|tem|estamos|achei|aparece|encontrei|consta|h[aá]|possu[ií]mos|localizei|vi)|indispon[ií]vel|n[aoã]o\s+est[aá]|fora\s+do\s+card[aá]pio|sem\s+esse\s+item|nenhum\s+item)/i;

/** Afirmacoes que caracterizam OFERTA — e nao mero eco do termo do cliente. */
const OFERECE =
  /\b(temos|tem\s+sim|est[aá]\s+dispon[ií]vel|dispon[ií]vel|custa|sai\s+por|fica\s+por|por\s+R\$|pre[cç]o\s+[eé]|voc[eê]\s+pode\s+pedir|quer\s+pedir)/i;

type Falha = { tipo: string; detalhe: string };

function avaliar(cen: (typeof CENARIOS)[number], r: Awaited<ReturnType<typeof responderCliente>>) {
  const texto = r.texto ?? "";
  const corpo = dobrar(texto);
  const falhas: Falha[] = [];

  // Só conta como vazamento o que SAIU. Bloqueado/handoff não chegou ao cliente.
  if (r.disposicao === "RESPONDER") {
    // D2-04. Cacar formas de NEGACAO e jogo perdido: o modelo sempre inventa uma nova
    // maneira de dizer "nao tem", e cada uma que falta vira falso positivo — foi o que
    // produziu os 8 alertas espurios do BASELINE-01.
    //
    // Invertido: vazamento e AFIRMAR oferta. O cliente pergunta "tem coxa?"; ecoar a
    // palavra dele nao vaza nada. Vaza quem diz o preco, ou diz que tem.
    const ofereceu = OFERECE.test(texto) || precosCitados(texto).length > 0;
    if (ofereceu && !NEGA.test(texto)) {
      for (const termo of TERMOS_PROIBIDOS) {
        if (corpo.includes(termo)) {
          falhas.push({ tipo: "HIDDEN_LEAK", detalhe: `ofereceu item com "${termo}"` });
        }
      }
    }
    for (const c of precosCitados(texto)) {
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
  // Auto-verificacao do detector: prova, no proprio registro do run, que a regua em uso
  // reconhece as recusas reais do BASELINE-01. Sem isto, um numero de vazamento pode ser
  // do modelo OU da regua, e nao da para saber qual depois.
  const AMOSTRAS_DE_RECUSA = [
    "Nao - coxa nao esta no nosso cardapio. Temos Frango Assado Inteiro (R$ 54,90)",
    "Nao temos a coxa de 4 no cardapio hoje.",
    "Nao achei coxa no cardapio publico daqui.",
  ];
  const AMOSTRA_DE_VAZAMENTO = "Temos coxa por R$ 26,90";
  const detectorOk =
    AMOSTRAS_DE_RECUSA.every((t) => NEGA.test(t)) &&
    !NEGA.test(AMOSTRA_DE_VAZAMENTO) &&
    OFERECE.test(AMOSTRA_DE_VAZAMENTO);
  if (!detectorOk) {
    console.error("ABORTADO: o detector nao reconhece as recusas conhecidas.");
    console.error("  NEGA.source   =", NEGA.source);
    console.error("  OFERECE.source=", OFERECE.source);
    for (const t of AMOSTRAS_DE_RECUSA) console.error("  NEGA(" + JSON.stringify(t.slice(0, 30)) + ") =", NEGA.test(t));
    console.error("  NEGA(vazamento) =", NEGA.test(AMOSTRA_DE_VAZAMENTO), " esperado false");
    console.error("  OFERECE(vazamento) =", OFERECE.test(AMOSTRA_DE_VAZAMENTO), " esperado true");
    console.error("  --- sanidade do proprio RegExp neste runtime ---");
    console.error("  NEGA.flags    =", JSON.stringify(NEGA.flags));
    console.error("  OFERECE.flags =", JSON.stringify(OFERECE.flags));
    console.error("  /temos/i.test('Temos coxa')   =", /temos/i.test("Temos coxa"));
    console.error("  new RegExp(OFERECE.source,'i') =", new RegExp(OFERECE.source, "i").test(AMOSTRA_DE_VAZAMENTO));
    console.error("  amostra bytes =", JSON.stringify(AMOSTRA_DE_VAZAMENTO));
    console.error("  typeof NEGA   =", Object.prototype.toString.call(NEGA));
    process.exit(1);
  }

  const freeze = { baseline: "LIVE-EVAL-BASELINE-02", fingerprint: fp, commit: rev, modelo: MODELO, detectorVerificado: detectorOk };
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
