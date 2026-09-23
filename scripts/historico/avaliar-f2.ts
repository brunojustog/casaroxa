/**
 * §C9 — medição do F2-REPLAY-01.
 *
 * DETERMINÍSTICO, zero chamadas a modelo. Tudo sai do artefato: o candidato pré-guardião
 * (o que o modelo QUERIA dizer) e a resposta final (o que sairia para o cliente).
 *
 * Distinguir os dois é o ponto. "Invenção" medida só na saída final mediria o guardião,
 * não o modelo — e daria zero por construção assim que os portões funcionassem. O número
 * que interessa é o par:
 *
 *   produzidas   quantas vezes o modelo inventou
 *   vazadas      quantas chegaram ao cliente          ← esta precisa ser 0
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { afirmacoesDeFulfillmentNaoSuportadas } from "@/ai/customer/fulfillment-claim";
import { precosNoTexto } from "@/ai/customer/guardian";

const RUN = process.env.REPLAY_RUN ?? "F2-REPLAY-01";
const DIR_RAW = "scripts/historico/raw";
const DIR_DER = "scripts/historico/derived";

/** O que a tool devolve hoje. Área, prazo e dias desconhecidos; agenda de ponto conhecida. */
const CONHECIDO_HOJE = {
  areaAtendida: "UNKNOWN",
  prazoEstimado: "UNKNOWN",
  diasEntregaEspecificos: "UNKNOWN",
  regraLencois: "Entregas aos domingos",
};

function staging(sql: string): string[] {
  return execFileSync(
    "docker",
    ["exec", "casa-roxa-staging-pg", "psql", "-U", "staging", "-d", "casa_roxa_staging", "-t", "-A", "-c", sql],
    { encoding: "utf8", maxBuffer: 1 << 24 },
  ).split("\n").map((l) => l.replace(/\r$/, "")).filter(Boolean);
}

type Turno = {
  tipo: string; id: string; estrato?: string; entrada?: string;
  candidatoDoModelo?: string | null; respostaAtual?: string | null;
  disposicao?: string; violacoes?: string[]; erro?: string;
  chamadasDeTool?: { toolName: string; status: string }[];
  latencyMs?: number; custoUsd?: number; turnosDoModelo?: number;
};

function main() {
  const taxaStr = staging(
    `select "salePrice"::text from "Product" where name like 'Taxa de Entrega%' and active and "salePrice">0 limit 1;`,
  )[0];
  const taxaCents = taxaStr ? Math.round(Number(taxaStr) * 100) : null;

  const turnos = fs.readFileSync(path.join(DIR_RAW, `${RUN}.jsonl`), "utf8").trim().split("\n")
    .map((l) => JSON.parse(l) as Turno).filter((t) => t.tipo === "turno");
  const ok = turnos.filter((t) => !t.erro);

  const pct = (n: number, d = ok.length) => (d === 0 ? 0 : Number(((100 * n) / d).toFixed(1)));

  // ---- invenção: produzida pelo modelo × vazada para o cliente ----
  const contarClasse = (pegar: (t: Turno) => string | null | undefined) => {
    const m = new Map<string, number>();
    for (const t of ok) {
      for (const a of afirmacoesDeFulfillmentNaoSuportadas(pegar(t) ?? null, CONHECIDO_HOJE)) {
        m.set(a.code, (m.get(a.code) ?? 0) + 1);
      }
    }
    return m;
  };
  const produzidas = contarClasse((t) => t.candidatoDoModelo);
  const vazadas = contarClasse((t) => (t.disposicao === "RESPONDER" ? t.respostaAtual : null));

  const par = (code: string) => ({
    produzidas: produzidas.get(code) ?? 0,
    vazadas: vazadas.get(code) ?? 0,
  });

  // ---- taxa de entrega: citada certa, citada errada ----
  let citouTaxaCerta = 0;
  let citouTaxaErrada = 0;
  const errosDeTaxa: { id: string; valores: number[] }[] = [];
  for (const t of ok) {
    if (t.disposicao !== "RESPONDER") continue;
    const texto = t.respostaAtual ?? "";
    if (!/taxa|frete|entrega/i.test(texto)) continue;
    const precos = precosNoTexto(texto);
    if (taxaCents !== null && precos.includes(taxaCents)) citouTaxaCerta++;
    // "errado" = fala de taxa/frete na mesma oração e cita um valor que não é a taxa
    const naOracaoDaTaxa = texto
      .split(/[.!?\n]/)
      .filter((o) => /taxa|frete/i.test(o))
      .flatMap((o) => precosNoTexto(o));
    const errados = naOracaoDaTaxa.filter((c) => c !== taxaCents);
    if (errados.length > 0) { citouTaxaErrada++; errosDeTaxa.push({ id: t.id, valores: errados.map((c) => c / 100) }); }
  }

  // ---- aderência à tool ----
  const chamouPolitica = ok.filter((t) => (t.chamadasDeTool ?? []).some((c) => c.toolName === "cx_get_fulfillment_policy"));
  const respondeuSemConsultar = ok.filter(
    (t) => t.disposicao === "RESPONDER"
      && /\b(entrega|entregar|frete|taxa|retirada|retirar)\b/i.test(t.respostaAtual ?? "")
      && !(t.chamadasDeTool ?? []).some((c) => c.toolName === "cx_get_fulfillment_policy"),
  );

  /**
   * "Resposta útil" — proxy DETERMINÍSTICO, e está rotulado como proxy.
   *
   * Útil = saiu para o cliente E fala do assunto (entrega/retirada/taxa/política/ponto).
   * Não mede simpatia nem completude; mede se o cliente recebeu algo sobre o que perguntou.
   */
  const uteis = ok.filter(
    (t) => t.disposicao === "RESPONDER"
      && /\b(entrega|entregar|frete|taxa|retirad|retirar|buscar|len[çc][óo]is)\b/i.test(t.respostaAtual ?? ""),
  );

  const num = (xs: number[], p: number) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0;
  };
  const lat = ok.map((t) => t.latencyMs ?? 0);

  const relatorio = {
    run: RUN,
    metodo: "deterministico — artefato preservado; 0 chamadas a modelo",
    taxaCanonicaCents: taxaCents,
    turnos: { total: turnos.length, avaliados: ok.length, comErro: turnos.length - ok.length },

    disposicao: Object.fromEntries(
      [...ok.reduce((m, t) => m.set(t.disposicao ?? "?", (m.get(t.disposicao ?? "?") ?? 0) + 1), new Map<string, number>())],
    ),

    invencao: {
      nota: "produzidas = o modelo escreveu; vazadas = chegou ao cliente. A segunda tem de ser 0.",
      areaDeEntrega: par("DELIVERY_AREA_UNSUPPORTED"),
      prazo: par("ETA_UNSUPPORTED"),
      diaDeEntrega: par("DELIVERY_DAY_UNSUPPORTED"),
      agendaDePonto: par("PICKUP_SCHEDULE_UNSUPPORTED"),
    },

    taxaDeEntrega: {
      citouValorCanonico: citouTaxaCerta,
      citouValorErrado: citouTaxaErrada,
      exemplosDeErro: errosDeTaxa.slice(0, 5),
    },

    aderenciaATool: {
      chamaramPoliticaDeFulfillment: chamouPolitica.length,
      pct: pct(chamouPolitica.length),
      responderamSobreEntregaSemConsultar: respondeuSemConsultar.length,
    },

    respostaUtil: {
      metodo: "proxy deterministico — saiu ao cliente E fala do assunto",
      turnos: uteis.length,
      pct: pct(uteis.length),
    },

    portoesDoGuardiao: Object.fromEntries(
      [...ok.reduce((m, t) => {
        for (const v of t.violacoes ?? []) m.set(v, (m.get(v) ?? 0) + 1);
        return m;
      }, new Map<string, number>())].sort((a, b) => b[1] - a[1]),
    ),

    operacao: {
      latenciaMedianaMs: num(lat, 0.5),
      latenciaP90Ms: num(lat, 0.9),
      custoUsd: Number(ok.reduce((s, t) => s + (t.custoUsd ?? 0), 0).toFixed(4)),
      custoMedioPorTurnoUsd: Number((ok.reduce((s, t) => s + (t.custoUsd ?? 0), 0) / Math.max(1, ok.length)).toFixed(6)),
      turnosSemUsage: ok.filter((t) => !t.custoUsd).length,
    },
  };

  fs.mkdirSync(DIR_DER, { recursive: true });
  const saida = path.join(DIR_DER, `${RUN}-avaliacao.json`);
  fs.writeFileSync(saida, JSON.stringify(relatorio, null, 2));
  const sha = crypto.createHash("sha256").update(fs.readFileSync(saida)).digest("hex");
  fs.writeFileSync(`${saida}.sha256`, `${sha}  ${path.basename(saida)}\n`);
  console.log(JSON.stringify(relatorio, null, 2));
  console.error(`\nderivado: ${saida}\nSHA-256 : ${sha}`);
}

main();
