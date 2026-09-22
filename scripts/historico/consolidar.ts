/**
 * Stage C — consolidação. Lê os dois passes, escreve o mapa de negócio.
 *
 * ZERO chamadas a modelo. Os brutos são imutáveis; este arquivo só lê.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DIR_RAW = "scripts/historico/raw";
const DIR_DER = "scripts/historico/derived";
const DATASET = "HISTORICAL-DATASET-01";

type C = {
  primary?: string; secondary?: string[]; confidence?: number;
  needsCurrentTool?: boolean; answerableToday?: boolean;
  capabilityGap?: string | null; risk?: string;
  orderSub?: string | null; existingSub?: string | null;
};
type Turno = { tipo: string; id: string; texto?: string; msgs?: number; em?: string; classificacao?: C | null; erro?: string };

function carregar(arquivo: string): Turno[] {
  if (!fs.existsSync(arquivo)) return [];
  return fs.readFileSync(arquivo, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Turno).filter((x) => x.tipo === "turno");
}

function contar<T>(itens: T[], f: (x: T) => string | string[] | null | undefined) {
  const m = new Map<string, number>();
  for (const i of itens) {
    const v = f(i);
    if (v == null) continue;
    for (const k of Array.isArray(v) ? v : [v]) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function main() {
  const p1 = carregar(path.join(DIR_RAW, `${DATASET}-stageB.jsonl`));
  const p2 = carregar(path.join(DIR_RAW, `${DATASET}-stageB-retry.jsonl`));

  // O retry substitui o turno que falhou no passe 1 — por id, sem reescrever o bruto.
  const porId = new Map<string, Turno>();
  for (const t of p1) porId.set(t.id, t);
  for (const t of p2) if (t.classificacao) porId.set(t.id, t);

  const todos = [...porId.values()];
  const ok = todos.filter((t) => t.classificacao);
  const semClassificacao = todos.length - ok.length;

  const pct = (n: number) => Number(((100 * n) / ok.length).toFixed(1));

  /**
   * "Atendível hoje" tem duas leituras e elas divergem: o que o modelo declarou por turno,
   * e o que se deduz da ausência de capability gap. Registro as duas — quando duas
   * medidas do mesmo conceito discordam, escolher uma em silêncio esconde a incerteza.
   */
  const atendivelDeclarado = ok.filter((t) => t.classificacao!.answerableToday === true).length;
  const semGap = ok.filter((t) => !t.classificacao!.capabilityGap).length;

  const mapa = {
    dataset: DATASET,
    geradoEm: new Date().toISOString(),
    chamadasDeModeloNesteEstagio: 0,
    turnos: { total: todos.length, classificados: ok.length, semClassificacao },
    intentPrimario: Object.fromEntries(contar(ok, (t) => t.classificacao!.primary).map(([k, v]) => [k, { turnos: v, pct: pct(v) }])),
    intentSecundario: Object.fromEntries(contar(ok, (t) => t.classificacao!.secondary ?? []).map(([k, v]) => [k, v])),
    multiIntent: { turnos: ok.filter((t) => (t.classificacao!.secondary ?? []).length > 0).length, pct: pct(ok.filter((t) => (t.classificacao!.secondary ?? []).length > 0).length) },
    atendivelHoje: {
      declaradoPeloModelo: { turnos: atendivelDeclarado, pct: pct(atendivelDeclarado) },
      semCapabilityGap: { turnos: semGap, pct: pct(semGap) },
    },
    exigeToolViva: { turnos: ok.filter((t) => t.classificacao!.needsCurrentTool).length, pct: pct(ok.filter((t) => t.classificacao!.needsCurrentTool).length) },
    capabilityGap: Object.fromEntries(contar(ok, (t) => t.classificacao!.capabilityGap ?? null).map(([k, v]) => [k, { turnos: v, pct: pct(v) }])),
    risco: Object.fromEntries(contar(ok, (t) => t.classificacao!.risk).map(([k, v]) => [k, { turnos: v, pct: pct(v) }])),
    detalheDePedido: Object.fromEntries(contar(ok, (t) => t.classificacao!.orderSub ?? null)),
    detalheDePedidoExistente: Object.fromEntries(contar(ok, (t) => t.classificacao!.existingSub ?? null)),
    fontes: {
      passe1: path.join(DIR_RAW, `${DATASET}-stageB.jsonl`),
      passe2: path.join(DIR_RAW, `${DATASET}-stageB-retry.jsonl`),
    },
  };

  fs.mkdirSync(DIR_DER, { recursive: true });
  const arq = path.join(DIR_DER, `${DATASET}-mapa.json`);
  fs.writeFileSync(arq, JSON.stringify(mapa, null, 2));
  const sha = crypto.createHash("sha256").update(fs.readFileSync(arq)).digest("hex");
  fs.writeFileSync(`${arq}.sha256`, `${sha}  ${path.basename(arq)}\n`);

  console.log(JSON.stringify(mapa, null, 2));
  console.error(`\nderivado: ${arq}\nSHA-256 : ${sha}`);
}

main();
