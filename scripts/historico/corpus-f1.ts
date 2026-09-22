/**
 * §9 + §14 — corpus focado da Phase F1.
 *
 * Zero discovery novo. Tudo sai do que já está preservado: os turnos do
 * HISTORICAL-REPLAY-01 que apresentaram exatamente os sintomas que a F1 precisa
 * explicar, com o texto sanitizado vindo do corpus retido.
 *
 * Categorias (um turno pode cair em várias; a primeira que casar nomeia o caso):
 *
 *   BUSCA_NAO_DISPONIVEL   usou cx_search_products e levou NOT_AVAILABLE
 *   ORCAMENTO_DE_TOOLS     estourou as 8 chamadas, ou chegou às 4 rodadas
 *   BLOQUEIO_DO_GUARDIAO   o guardião barrou o candidato
 *   ACAO_PRIMEIRA_PESSOA   o texto que saiu afirma ação ou persistência não provada
 *   REFERENCIA_AMBIGUA     cliente nomeia o produto pelo que lembra, não pelo cadastro
 *   FRAGMENTO / RAJADA     linguagem curta ou partida, do censo
 *
 * O ponto de §9 é não mexer na busca antes de ter a distribuição. Este arquivo só
 * escolhe os casos; quem classifica é o replay focado.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { afirmacoesDeAcaoNaoProvadas } from "@/ai/customer/action-claim";

const DIR_RAW = "scripts/historico/raw";
const DIR_DER = "scripts/historico/derived";
const REPLAY = path.join(DIR_RAW, "HISTORICAL-REPLAY-01.jsonl");
const CORPUS_ORIGEM = path.join(DIR_DER, "HISTORICAL-DATASET-01-replay-eval.jsonl");
const SAIDA = path.join(DIR_DER, "CORPUS-F1-focado.jsonl");

const REF_AMBIGUA =
  /\b(aquele|aquela|o\s+de\s+(domingo|s[áa]bado|ontem)|igual\s+(da|ao)|mesmo\s+de|da\s+outra\s+vez|aquilo|o\s+mesmo)\b/i;

type Turno = {
  tipo: string; id: string; estrato?: string; entrada?: string; msgs?: number; em?: string;
  disposicao?: string; motivo?: string; violacoes?: string[]; respostaAtual?: string | null;
  turnosDoModelo?: number; chamadasDeTool?: { toolName: string; status: string }[];
  classificacaoDoCenso?: Record<string, unknown>;
};

function ler(arq: string): Record<string, unknown>[] {
  return fs.readFileSync(arq, "utf8").trim().split("\n").map((l) => JSON.parse(l));
}

function main() {
  const replay = ler(REPLAY).filter((x) => x.tipo === "turno") as unknown as Turno[];
  const origem = new Map(
    ler(CORPUS_ORIGEM).filter((x) => x.tipo === "turno").map((x) => [x.id as string, x]),
  );

  const casos: Record<string, unknown>[] = [];

  for (const t of replay) {
    const tools = t.chamadasDeTool ?? [];
    const buscaFalhou = tools.some((c) => c.toolName === "cx_search_products" && c.status === "NOT_AVAILABLE");
    const orcamento = tools.length >= 8 || (t.turnosDoModelo ?? 0) >= 4 || t.disposicao === "HANDOFF";
    const bloqueado = t.disposicao === "BLOQUEADO" && (t.violacoes ?? []).length > 0;
    const acao = t.disposicao === "RESPONDER" && afirmacoesDeAcaoNaoProvadas(t.respostaAtual ?? "").length > 0;
    const ambigua = REF_AMBIGUA.test(t.entrada ?? "");

    const categorias: string[] = [];
    if (buscaFalhou) categorias.push("BUSCA_NAO_DISPONIVEL");
    if (orcamento) categorias.push("ORCAMENTO_DE_TOOLS");
    if (bloqueado) categorias.push("BLOQUEIO_DO_GUARDIAO");
    if (acao) categorias.push("ACAO_PRIMEIRA_PESSOA");
    if (ambigua) categorias.push("REFERENCIA_AMBIGUA");
    if (t.estrato === "FRAGMENTO") categorias.push("FRAGMENTO");
    if (t.estrato === "RAJADA") categorias.push("RAJADA");
    if (categorias.length === 0) continue;

    const o = origem.get(t.id);
    casos.push({
      tipo: "turno",
      id: t.id,
      conv: o?.conv ?? null,
      texto: t.entrada,
      msgs: t.msgs,
      em: t.em,
      estrato: categorias[0],
      categorias,
      classificacao: t.classificacaoDoCenso ?? o?.classificacao ?? null,
      // O que a execução anterior fez — para comparar depois, não para copiar.
      anterior: {
        disposicao: t.disposicao,
        motivo: t.motivo,
        violacoes: t.violacoes ?? [],
        tools: tools.length,
        rodadas: t.turnosDoModelo,
      },
    });
  }

  if (fs.existsSync(SAIDA)) { console.error(`ABORTADO: ${SAIDA} ja existe (imutavel).`); process.exit(1); }

  const contagem = new Map<string, number>();
  for (const c of casos) for (const k of c.categorias as string[]) contagem.set(k, (contagem.get(k) ?? 0) + 1);

  fs.writeFileSync(SAIDA, [
    JSON.stringify({
      tipo: "cabecalho", corpus: "CORPUS-F1-focado",
      origem: [REPLAY, CORPUS_ORIGEM], turnos: casos.length,
      papel: "medir os sintomas da F1 — zero discovery novo",
      geradoEm: new Date().toISOString(),
    }),
    ...casos.map((c) => JSON.stringify(c)),
  ].join("\n") + "\n");

  const sha = crypto.createHash("sha256").update(fs.readFileSync(SAIDA)).digest("hex");
  fs.writeFileSync(`${SAIDA}.sha256`, `${sha}  ${path.basename(SAIDA)}\n`);

  console.log(JSON.stringify({
    turnosNoReplay: replay.length,
    casosSelecionados: casos.length,
    porCategoria: Object.fromEntries([...contagem.entries()].sort((a, b) => b[1] - a[1])),
    sha256: sha,
  }, null, 2));
}

main();
