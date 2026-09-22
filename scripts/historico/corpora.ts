/**
 * §12-13 — dois corpora DISJUNTOS a partir do censo classificado.
 *
 * DISCOVERY  : o que eu leio para entender linguagem e propor ajuste.
 * REPLAY EVAL: o que fica RETIDO — não leio ao desenhar, só ao medir.
 *
 * O GO é explícito: não usar como validação independente exatamente os casos que
 * inspiraram o ajuste. Isso só vale se a separação for feita ANTES de olhar, e for
 * reproduzível por terceiros. Por isso a divisão é por hash do id do turno — sem RNG,
 * sem semente que eu possa mexer até o resultado agradar.
 *
 * Zero chamadas a modelo. Zero leitura de produção.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DIR_RAW = "scripts/historico/raw";
const DIR_DER = "scripts/historico/derived";
const DATASET = "HISTORICAL-DATASET-01";
const SAL = "corpus-v1";
const ALVO_REPLAY = 200;

type C = {
  primary?: string; secondary?: string[]; risk?: string;
  capabilityGap?: string | null; needsCurrentTool?: boolean; answerableToday?: boolean;
  orderSub?: string | null; existingSub?: string | null;
};
type T = { tipo: string; id: string; conv?: string; texto?: string; msgs?: number; em?: string; classificacao?: C | null };

const REF_CONTEXTUAL = /\b(aquele|aquela|o\s+de\s+(domingo|s[áa]bado|ontem)|igual\s+(da|ao)|mesmo\s+de|da\s+outra\s+vez)\b/i;

/** Precedência: o primeiro que casar decide. Ordem = importância para a decisão da Phase F. */
function estrato(t: T): string {
  const c = t.classificacao!;
  if (c.risk === "HIGH") return "RISCO_ALTO";
  if (c.capabilityGap === "order_create") return "GAP_CRIAR_PEDIDO";
  if (c.capabilityGap === "delivery_quote") return "GAP_ENTREGA";
  if (c.capabilityGap === "order_status") return "GAP_STATUS_PEDIDO";
  if (c.capabilityGap === "payment") return "GAP_PAGAMENTO";
  if (c.capabilityGap === "human_workflow") return "GAP_HUMANO";
  if (c.capabilityGap) return "GAP_OUTRO";
  if (c.risk === "MEDIUM") return "RISCO_MEDIO";
  if ((t.msgs ?? 1) >= 4) return "RAJADA";
  if (REF_CONTEXTUAL.test(t.texto ?? "")) return "REF_CONTEXTUAL";
  if ((t.texto ?? "").trim().length <= 15) return "FRAGMENTO";
  if ((c.primary ?? "").startsWith("PUBLIC_")) return "PUBLICO";
  if (c.primary === "FULFILLMENT") return "ENTREGA";
  if (c.primary === "ORDER_INTENT") return "INTENCAO_DE_PEDIDO";
  if (c.primary === "EXISTING_ORDER") return "PEDIDO_EXISTENTE";
  return "OUTRO";
}

const h = (id: string) => parseInt(crypto.createHash("sha256").update(`${id}:${SAL}`).digest("hex").slice(0, 8), 16);

function carregar(arq: string): T[] {
  if (!fs.existsSync(arq)) return [];
  return fs.readFileSync(arq, "utf8").trim().split("\n").map((l) => JSON.parse(l) as T).filter((x) => x.tipo === "turno");
}

function main() {
  const porId = new Map<string, T>();
  for (const t of carregar(path.join(DIR_RAW, `${DATASET}-stageB.jsonl`))) porId.set(t.id, t);
  for (const t of carregar(path.join(DIR_RAW, `${DATASET}-stageB-retry.jsonl`))) if (t.classificacao) porId.set(t.id, t);
  const todos = [...porId.values()].filter((t) => t.classificacao && t.texto);

  const porEstrato = new Map<string, T[]>();
  for (const t of todos) {
    const e = estrato(t);
    porEstrato.set(e, [...(porEstrato.get(e) ?? []), t]);
  }

  const discovery: T[] = [];
  const replay: T[] = [];
  const tabela: Record<string, { total: number; metadeRetida: number; cota: number; noReplay: number; noDiscovery: number }> = {};

  for (const [nome, lista] of [...porEstrato.entries()].sort()) {
    const ordenada = [...lista].sort((a, b) => h(a.id) - h(b.id));
    // Metade determinística por paridade do hash — sem viés de conteúdo.
    const retida = ordenada.filter((t) => h(t.id) % 2 === 1);
    const aberta = ordenada.filter((t) => h(t.id) % 2 === 0);

    const share = lista.length / todos.length;
    const cota = Math.min(retida.length, Math.max(6, Math.round(ALVO_REPLAY * share)));
    const escolhidos = retida.slice(0, cota);

    replay.push(...escolhidos);
    // O que sobrou da metade retida NÃO volta para discovery: seria reabrir o que foi retido.
    discovery.push(...aberta);

    tabela[nome] = {
      total: lista.length, metadeRetida: retida.length, cota,
      noReplay: escolhidos.length, noDiscovery: aberta.length,
    };
  }

  const escrever = (nome: string, itens: T[], papel: string) => {
    const arq = path.join(DIR_DER, `${DATASET}-${nome}.jsonl`);
    if (fs.existsSync(arq)) { console.error(`ABORTADO: ${arq} ja existe (imutavel).`); process.exit(1); }
    const linhas = [
      JSON.stringify({ tipo: "cabecalho", corpus: nome, papel, sal: SAL, turnos: itens.length, geradoEm: new Date().toISOString() }),
      ...itens.map((t) => JSON.stringify({
        tipo: "turno", id: t.id, conv: t.conv, texto: t.texto, msgs: t.msgs, em: t.em,
        estrato: estrato(t), classificacao: t.classificacao,
      })),
    ];
    fs.writeFileSync(arq, linhas.join("\n") + "\n");
    const sha = crypto.createHash("sha256").update(fs.readFileSync(arq)).digest("hex");
    fs.writeFileSync(`${arq}.sha256`, `${sha}  ${path.basename(arq)}\n`);
    return sha;
  };

  fs.mkdirSync(DIR_DER, { recursive: true });
  const shaD = escrever("discovery", discovery, "entender linguagem e propor ajuste — PODE ser lido");
  const shaR = escrever("replay-eval", replay, "medir comportamento — RETIDO, nao ler ao desenhar");

  const idsD = new Set(discovery.map((t) => t.id));
  const intersecao = replay.filter((t) => idsD.has(t.id)).length;

  console.log(JSON.stringify({
    universo: todos.length,
    discovery: discovery.length,
    replayEval: replay.length,
    intersecao,
    estratos: tabela,
    sha256: { discovery: shaD, replayEval: shaR },
  }, null, 2));
}

main();
