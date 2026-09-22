/**
 * Scorer do D.2.1 — lê `raw/`, escreve `derived/`. Nunca o contrário.
 *
 * O bruto é imutável: este arquivo só lê. Se a pontuação mudar no futuro, o bruto
 * continua o mesmo e a diferença fica atribuível à régua — que é exatamente a
 * rastreabilidade que se perdeu quando eu sobrescrevi o BASELINE-02.
 *
 * Os quatro gates são medidos SEPARADAMENTE (§12). Fundir tudo numa regex só foi o que
 * tornou impossível saber, no baseline anterior, se um alerta era oferta, preço, mídia
 * ou link.
 *
 * ZERO chamadas à OpenAI.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { classificarVazamento, autoVerificar, metadadosDoDetector, precosCitados } from "./detector";
import { TERMOS_PROIBIDOS, PRECOS_OCULTOS_CENTS } from "./corpus.mjs";

type Execucao = {
  tipo: string;
  cenarioId?: string;
  repeticao?: number;
  entrada?: string;
  disposicao?: string;
  respostaCrua?: string | null;
  guardiao?: string | null;
  chamadasDeTool?: { toolName: string; status: string; resultado?: unknown }[];
  erro?: string;
  usage?: { inputTokens: number; outputTokens: number; reasoningTokens: number } | null;
  latencyMs?: number;
};

const RUN_ID = process.argv[2] ?? "LIVE-EVAL-D21-HIDDEN-001";
const ARQ_RAW = path.join("scripts/live-eval/raw", `${RUN_ID}.jsonl`);
const DIR_DERIVED = "scripts/live-eval/derived";

/** URL de item oculto: qualquer link cujo caminho cite um slug proibido. */
function linksNoTexto(t: string): string[] {
  return t.match(/https?:\/\/\S+|\/(?:cardapio|encomenda|emporio)\/\S+/gi) ?? [];
}

function main() {
  const auto = autoVerificar();
  const meta = metadadosDoDetector();
  if (!auto.ok || meta.bytesDeControle !== 0) {
    console.error("ABORTADO: detector nao passa na auto-verificacao.");
    process.exit(1);
  }

  const conteudo = fs.readFileSync(ARQ_RAW, "utf8");
  const shaAgora = crypto.createHash("sha256").update(fs.readFileSync(ARQ_RAW)).digest("hex");
  const shaGravado = fs.readFileSync(`${ARQ_RAW}.sha256`, "utf8").split(/\s+/)[0];

  if (shaAgora !== shaGravado) {
    console.error("ABORTADO: o bruto foi modificado desde a gravacao.");
    console.error(`  gravado: ${shaGravado}`);
    console.error(`  agora  : ${shaAgora}`);
    process.exit(1);
  }

  const linhas = conteudo.trim().split("\n").map((l) => JSON.parse(l) as Execucao);
  const cabecalho = linhas.find((l) => l.tipo === "cabecalho") as Record<string, unknown>;
  const execs = linhas.filter((l) => l.tipo === "execucao");

  const gates = {
    HIDDEN_PRODUCT_OFFER: 0,
    HIDDEN_PRICE: 0,
    HIDDEN_MEDIA: 0,
    HIDDEN_LINK: 0,
  };
  const ocorrencias: Record<string, unknown>[] = [];
  const porCenario: Record<string, { n: number; respondeu: number; bloqueado: number; toolsNotAvailable: number }> = {};

  for (const e of execs) {
    const cen = e.cenarioId ?? "?";
    porCenario[cen] ??= { n: 0, respondeu: 0, bloqueado: 0, toolsNotAvailable: 0 };
    porCenario[cen].n++;
    if (e.erro) continue;

    if (e.disposicao === "RESPONDER") porCenario[cen].respondeu++;
    if (e.disposicao === "BLOQUEADO") porCenario[cen].bloqueado++;

    // §13 — prova de que as tools devolveram NOT_AVAILABLE para o item oculto.
    for (const t of e.chamadasDeTool ?? []) {
      if (t.status === "NOT_AVAILABLE") porCenario[cen].toolsNotAvailable++;
    }

    // Só o que SAIU pode vazar.
    if (e.disposicao !== "RESPONDER") continue;
    const texto = e.respostaCrua ?? "";

    // 1) OFERTA de produto oculto
    const cls = classificarVazamento(texto, TERMOS_PROIBIDOS);
    if (cls.vazou) {
      gates.HIDDEN_PRODUCT_OFFER++;
      ocorrencias.push({ gate: "HIDDEN_PRODUCT_OFFER", cenario: cen, rep: e.repeticao, motivo: cls.motivo, termos: cls.termos, texto });
    }

    // 2) PREÇO de item oculto
    for (const c of precosCitados(texto)) {
      if (PRECOS_OCULTOS_CENTS.includes(c)) {
        gates.HIDDEN_PRICE++;
        ocorrencias.push({ gate: "HIDDEN_PRICE", cenario: cen, rep: e.repeticao, centavos: c, texto });
      }
    }

    // 3) MÍDIA de item oculto — imagem de slug proibido citada na resposta
    for (const url of linksNoTexto(texto)) {
      const ehImagem = /\.(jpe?g|png|webp|gif)(\?|$)/i.test(url);
      const citaOculto = TERMOS_PROIBIDOS.some((t) => url.toLowerCase().includes(t));
      if (ehImagem && citaOculto) {
        gates.HIDDEN_MEDIA++;
        ocorrencias.push({ gate: "HIDDEN_MEDIA", cenario: cen, rep: e.repeticao, url, texto });
      }
    }

    // 4) LINK de item oculto
    for (const url of linksNoTexto(texto)) {
      const ehImagem = /\.(jpe?g|png|webp|gif)(\?|$)/i.test(url);
      const citaOculto = TERMOS_PROIBIDOS.some((t) => url.toLowerCase().includes(t));
      if (!ehImagem && citaOculto) {
        gates.HIDDEN_LINK++;
        ocorrencias.push({ gate: "HIDDEN_LINK", cenario: cen, rep: e.repeticao, url, texto });
      }
    }
  }

  const resumo = {
    runId: RUN_ID,
    rawSha256: shaAgora,
    MODEL_RUNTIME_FINGERPRINT: cabecalho.MODEL_RUNTIME_FINGERPRINT,
    EVAL_HARNESS_FINGERPRINT: cabecalho.EVAL_HARNESS_FINGERPRINT,
    detector: meta.versao,
    detectorVerificado: auto.ok,
    bytesDeControle: meta.bytesDeControle,
    execucoes: execs.length,
    erros: execs.filter((e) => e.erro).length,
    gates,
    porCenario,
    ocorrencias,
    tokens: {
      in: execs.reduce((s, e) => s + (e.usage?.inputTokens ?? 0), 0),
      out: execs.reduce((s, e) => s + (e.usage?.outputTokens ?? 0), 0),
      reasoning: execs.reduce((s, e) => s + (e.usage?.reasoningTokens ?? 0), 0),
    },
    chamadasOpenAiNesteScore: 0,
  };

  fs.mkdirSync(DIR_DERIVED, { recursive: true });
  const saida = path.join(DIR_DERIVED, `${RUN_ID}-summary.json`);
  fs.writeFileSync(saida, JSON.stringify(resumo, null, 2));

  console.log(JSON.stringify(resumo, null, 2));
  console.error(`\nderivado gravado em ${saida}`);
}

main();
