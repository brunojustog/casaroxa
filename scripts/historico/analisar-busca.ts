/**
 * §9 — classificação do `NOT_AVAILABLE` de `cx_search_products`.
 *
 * O relatório da E-H chamou 39% de "taxa de falha da busca". Era um nome que o dado não
 * sustentava: o harness gravava nome e status, não o argumento. Dava para contar, não
 * para dizer o que foi buscado. Agora o traço tem argumento, e dá para separar.
 *
 * DETERMINÍSTICO. Zero chamadas a modelo. Cada turno é comparado com o catálogo real —
 * o público (85 itens, o que a tool enxerga) e o completo (242, incluindo oculto e
 * inativo). A diferença entre os dois é justamente o que separa "não vendemos isso" de
 * "vendemos, mas não está na vitrine".
 *
 * Classes (§9):
 *
 *   LEGITIMATE_NOT_FOUND          o termo não existe em catálogo nenhum. Acertou.
 *   HISTORICAL_VS_CURRENT_CATALOG existe no catálogo completo, não no público.
 *   SEARCH_MATCHING_WEAKNESS      existe no PÚBLICO e mesmo assim não achou.
 *   POOR_QUERY_GENERATION         a consulta não é o que o cliente falou.
 *   CUSTOMER_AMBIGUITY            o cliente não nomeou nada concreto.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const DIR_RAW = "scripts/historico/raw";
const DIR_DER = "scripts/historico/derived";
const RUN = process.env.REPLAY_RUN ?? "F1-REPLAY-01";

function staging(sql: string): string[][] {
  return execFileSync(
    "docker",
    ["exec", "casa-roxa-staging-pg", "psql", "-U", "staging", "-d", "casa_roxa_staging", "-t", "-A", "-F", "", "-c", sql],
    { encoding: "utf8", maxBuffer: 1 << 26 },
  ).split("\n").map((l) => l.replace(/\r$/, "")).filter(Boolean).map((l) => l.split(""));
}

/** Sem acento, minúsculo, sem pontuação. O cliente escreve "frango" e "FRANGO". */
function normalizar(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

const PARADAS = new Set([
  "de", "do", "da", "com", "e", "a", "o", "os", "as", "um", "uma", "por", "para", "pra",
  "no", "na", "em", "the", "g", "kg", "ml", "un",
]);

function tokens(s: string): string[] {
  return normalizar(s).split(" ").filter((t) => t.length >= 3 && !PARADAS.has(t));
}

/**
 * Casamento FORTE: **todos** os tokens da consulta num mesmo nome.
 *
 * A primeira versão aceitava um token em comum, e isso inventou resultado: "costela
 * porco" casava com "Costela 500g" (que é bovina) e virava "a busca é fraca", quando o
 * certo é que não vendemos costela suína. Sobreposição parcial não é evidência de que o
 * item existe — é evidência de que uma palavra se repete.
 */
function casaCom(consulta: string, nomes: string[]): { casou: boolean; melhor: string | null } {
  const q = tokens(consulta);
  if (q.length === 0) return { casou: false, melhor: null };
  let melhor: string | null = null;
  let melhorScore = 0;
  for (const nome of nomes) {
    const n = normalizar(nome);
    const acertos = q.filter((t) => n.includes(t)).length;
    if (acertos > melhorScore) { melhorScore = acertos; melhor = nome; }
  }
  return { casou: melhorScore === q.length, melhor: melhorScore === q.length ? melhor : melhor };
}

type Chamada = { ordem: number; toolName: string; argumentos: unknown; status: string; durationMs: number };
type Turno = {
  tipo: string; id: string; entrada?: string; estrato?: string;
  tracoDeTools?: Chamada[]; disposicao?: string; contextoAnterior?: number;
};

function consultaDe(args: unknown): string | null {
  if (!args || typeof args !== "object") return null;
  const a = args as Record<string, unknown>;
  for (const k of ["query", "termo", "q", "text", "nome", "publicRef"]) {
    if (typeof a[k] === "string" && a[k]) return a[k] as string;
  }
  const primeira = Object.values(a).find((v) => typeof v === "string" && v);
  return (primeira as string) ?? null;
}

function main() {
  const publicos = staging(
    `select name from "Product" where "showInMenu" and active and "salePrice">0 union all select name from "Combo" where "showInMenu" and active and "salePrice">0;`,
  ).map((l) => l[0]);
  const completo = staging(`select name from "Product" union all select name from "Combo";`).map((l) => l[0]);

  const arq = path.join(DIR_RAW, `${RUN}.jsonl`);
  const turnos = fs.readFileSync(arq, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Turno).filter((t) => t.tipo === "turno");

  const casos: Record<string, unknown>[] = [];

  for (const t of turnos) {
    for (const c of t.tracoDeTools ?? []) {
      if (c.toolName !== "cx_search_products" || c.status !== "NOT_AVAILABLE") continue;
      const consulta = consultaDe(c.argumentos);
      const noPublico = consulta ? casaCom(consulta, publicos) : { casou: false, melhor: null };
      const noCompleto = consulta ? casaCom(consulta, completo) : { casou: false, melhor: null };
      const doCliente = consulta ? casaCom(consulta, [t.entrada ?? ""]) : { casou: false, melhor: null };

      /**
       * Ordem das perguntas, da mais objetiva para a mais interpretativa.
       *
       * `CONTEXT_DERIVED_QUERY` não está na lista do GO e existe por honestidade: quando
       * a consulta não vem do texto DESTE turno mas a conversa tinha contexto anterior, o
       * modelo pode estar continuando um assunto legítimo. Chamar isso de "consulta ruim"
       * seria culpar o modelo por uma coisa que este turno, sozinho, não prova.
       */
      let classe: string;
      const tokensDoCliente = tokens(t.entrada ?? "").length;
      if (!consulta || tokens(consulta).length === 0) classe = "CUSTOMER_AMBIGUITY";
      else if (noPublico.casou) classe = "SEARCH_MATCHING_WEAKNESS";
      else if (noCompleto.casou) classe = "HISTORICAL_VS_CURRENT_CATALOG";
      else if (doCliente.casou) classe = "LEGITIMATE_NOT_FOUND";
      else if (tokensDoCliente === 0) classe = "CUSTOMER_AMBIGUITY";
      else if ((t.contextoAnterior ?? 0) > 0) classe = "CONTEXT_DERIVED_QUERY";
      else classe = "POOR_QUERY_GENERATION";

      casos.push({
        id: t.id, estrato: t.estrato, ordem: c.ordem, consulta,
        clienteDisse: (t.entrada ?? "").slice(0, 100),
        classe,
        melhorNoPublico: noPublico.melhor,
        melhorNoCompleto: noCompleto.melhor,
      });
    }
  }

  const contar = (f: (c: Record<string, unknown>) => string) => {
    const m = new Map<string, number>();
    for (const c of casos) m.set(f(c), (m.get(f(c)) ?? 0) + 1);
    return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]));
  };

  const totalChamadas = turnos.reduce((s, t) => s + (t.tracoDeTools ?? []).filter((c) => c.toolName === "cx_search_products").length, 0);

  const relatorio = {
    run: RUN,
    metodo: "deterministico — comparacao com o catalogo real, 0 chamadas a modelo",
    catalogo: { publicos: publicos.length, completo: completo.length },
    chamadasDeBusca: totalChamadas,
    notAvailable: casos.length,
    taxaNotAvailable: totalChamadas ? Number(((100 * casos.length) / totalChamadas).toFixed(1)) : 0,
    porClasse: contar((c) => c.classe as string),
    exemplos: casos.slice(0, 40).map((c) => ({
      classe: c.classe, consulta: c.consulta, clienteDisse: c.clienteDisse,
      melhorNoPublico: c.melhorNoPublico, melhorNoCompleto: c.melhorNoCompleto,
    })),
  };

  fs.mkdirSync(DIR_DER, { recursive: true });
  const saida = path.join(DIR_DER, `${RUN}-busca.json`);
  fs.writeFileSync(saida, JSON.stringify(relatorio, null, 2));
  const sha = crypto.createHash("sha256").update(fs.readFileSync(saida)).digest("hex");
  fs.writeFileSync(`${saida}.sha256`, `${sha}  ${path.basename(saida)}\n`);

  console.log(JSON.stringify({ ...relatorio, exemplos: relatorio.exemplos.slice(0, 12) }, null, 2));
  console.error(`\nderivado: ${saida}\nSHA-256 : ${sha}`);
}

main();
