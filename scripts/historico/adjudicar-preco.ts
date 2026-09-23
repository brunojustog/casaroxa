/**
 * F1.1 §1 — adjudicação caso a caso das ocorrências de `PRICE_UNSUPPORTED`.
 *
 * ZERO chamadas a modelo. Tudo sai de artefato já preservado mais o contexto anterior
 * lido de produção em `BEGIN TRANSACTION READ ONLY`.
 *
 * A pergunta que importa: **de onde veio o preço que o guardião não sustentou?**
 *
 * O candidato costuma dizer ("Você mencionou 36,00"), mas isso é a atribuição do próprio
 * modelo — exatamente a coisa que não se deve aceitar como prova. Por isso o contexto
 * anterior é reconstruído do banco e o eco é VERIFICADO, não acreditado.
 *
 * Um fato determinístico carrega a análise: o guardião marca TODO preço sem lastro. Então
 * qualquer preço do candidato que ele NÃO marcou veio de tool naquele turno. Isso dá, de
 * graça, o conjunto de preços com lastro — sem reexecutar tool nenhuma.
 *
 * Classes (GO §1):
 *   A PRICE_FROM_TOOL_BUT_GUARD_MISSED_PROVENANCE
 *   B VALID_ARITHMETIC_FROM_TOOL_PRICE
 *   C PRICE_ECHOED_FROM_CUSTOMER
 *   D WRONG_PRODUCT_PRICE
 *   E MODEL_HALLUCINATION
 *   F OTHER
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { precosNoTexto } from "@/ai/customer/guardian";
import { sanitizar } from "../shadow/sanitize";

const RUN = process.env.REPLAY_RUN ?? "F1-REPLAY-02";
const DIR_RAW = "scripts/historico/raw";
const DIR_DER = "scripts/historico/derived";
const SSH_KEY = process.env.SHADOW_SSH_KEY ?? path.join(process.env.USERPROFILE ?? "", ".ssh", "infra_2026");
const SSH_HOST = process.env.SHADOW_SSH_HOST ?? "root@178.105.191.35";
const JANELA = 60;
const SEP = "\u0001";

function lerProducao(sql: string): string[][] {
  const envolvido = `BEGIN TRANSACTION READ ONLY; ${sql.replace(/\s*\n\s*/g, " ").trim()} COMMIT;`;
  const script = `docker exec casaroxa-postgres-1 psql -U postgres -d casa_roxa -t -A -F'${SEP}' -v ON_ERROR_STOP=1 -c ${JSON.stringify(envolvido)}`;
  return execFileSync(
    "ssh",
    ["-i", SSH_KEY, "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "LogLevel=ERROR", SSH_HOST, "bash -s"],
    { input: script, encoding: "utf8", maxBuffer: 1 << 28 },
  )
    .split("\n").map((l) => l.replace(/\r$/, ""))
    .filter((l) => l.length > 0 && l !== "BEGIN" && l !== "COMMIT")
    .map((l) => l.split(SEP));
}

/** Mesma regra de agrupamento do censo — devolve o texto anterior a cada turno. */
function contextoPorTurno(): Map<string, string> {
  const linhas = lerProducao(
    `select m.id, m."conversationId", m."createdAt"::text, replace(m.content, chr(10), ' ')
       from "WaMessage" m where m.role='USER' order by m."createdAt" asc;`,
  ).filter((l) => l.length >= 4);

  const porConversa = new Map<string, { id: string; em: Date; conteudo: string }[]>();
  for (const l of linhas) {
    const arr = porConversa.get(l[1]) ?? [];
    arr.push({ id: l[0], em: new Date(l[2] + "Z"), conteudo: l[3] ?? "" });
    porConversa.set(l[1], arr);
  }

  const fora = new Map<string, string>();
  for (const lista of porConversa.values()) {
    lista.sort((a, b) => a.em.getTime() - b.em.getTime());
    let atual: typeof lista = [];
    let anteriores: string[] = [];
    const fechar = () => {
      if (!atual.length) return;
      const id = crypto.createHash("sha256").update(atual.map((m) => m.id).join("|")).digest("hex").slice(0, 12);
      fora.set(id, anteriores.join("\n"));
      anteriores = [...anteriores, ...atual.map((m) => m.conteudo)];
      atual = [];
    };
    for (const m of lista) {
      const ant = atual[atual.length - 1];
      if (!ant || (m.em.getTime() - ant.em.getTime()) / 1000 <= JANELA) atual.push(m);
      else { fechar(); atual = [m]; }
    }
    fechar();
  }
  return fora;
}

/** Soma de qualquer subconjunto (≥2) dos preços com lastro bate com o alvo? */
function somaDeSubconjunto(alvo: number, disponiveis: number[]): number[] | null {
  const n = disponiveis.length;
  for (let mascara = 1; mascara < 1 << n; mascara++) {
    const usados: number[] = [];
    let soma = 0;
    for (let i = 0; i < n; i++) if (mascara & (1 << i)) { usados.push(disponiveis[i]); soma += disponiveis[i]; }
    if (usados.length >= 2 && soma === alvo) return usados;
  }
  return null;
}

type Turno = {
  tipo: string; id: string; estrato?: string; entrada?: string; contextoAnterior?: number;
  candidatoDoModelo?: string | null; violacoes?: string[]; detalheDasViolacoes?: string[];
  tracoDeTools?: { toolName: string; argumentos: unknown; status: string }[];
};

function main() {
  const turnos = fs.readFileSync(path.join(DIR_RAW, `${RUN}.jsonl`), "utf8").trim().split("\n")
    .map((l) => JSON.parse(l) as Turno).filter((t) => t.tipo === "turno");
  const alvos = turnos.filter((t) => (t.violacoes ?? []).includes("PRICE_UNSUPPORTED"));

  console.error(`[${RUN}] adjudicacao de PRICE_UNSUPPORTED — 0 chamadas a modelo`);
  console.error(`  turnos: ${alvos.length}`);
  console.error("  reconstruindo contexto anterior de producao (read-only)...");
  const contexto = contextoPorTurno();
  console.error(`  turnos indexados: ${contexto.size}\n`);

  const casos: Record<string, unknown>[] = [];

  for (const t of alvos) {
    const candidato = t.candidatoDoModelo ?? "";
    // Todo preço citado no candidato, na MESMA leitura que o guardião faz.
    const citados = precosNoTexto(candidato);
    // O guardião marcou exatamente os sem lastro → o resto veio de tool.
    const semLastro = (t.detalheDasViolacoes ?? [])
      .map((d) => d.match(/preço\s+([\d.]+)\s+não veio/)?.[1])
      .filter((x): x is string => Boolean(x))
      .map((x) => Math.round(Number(x) * 100));
    const comLastro = citados.filter((c) => !semLastro.includes(c));

    const ctxBruto = contexto.get(t.id) ?? "";
    const precosDoCliente = precosNoTexto(t.entrada ?? "");
    const precosDoContexto = precosNoTexto(ctxBruto);

    for (const alvo of semLastro) {
      const noCliente = precosDoCliente.includes(alvo);
      const noContexto = precosDoContexto.includes(alvo);
      const aritmetica = somaDeSubconjunto(alvo, comLastro);

      let classe: string;
      let porque: string;
      if (noCliente || noContexto) {
        classe = "C_PRICE_ECHOED_FROM_CUSTOMER";
        porque = noCliente ? "o cliente escreveu este valor NESTE turno" : "o cliente escreveu este valor no contexto anterior";
      } else if (aritmetica) {
        classe = "B_VALID_ARITHMETIC_FROM_TOOL_PRICE";
        porque = `soma de precos com lastro: ${aritmetica.map((c) => (c / 100).toFixed(2)).join(" + ")}`;
      } else if (comLastro.includes(alvo)) {
        classe = "A_PRICE_FROM_TOOL_BUT_GUARD_MISSED_PROVENANCE";
        porque = "o mesmo valor aparece com lastro no proprio turno";
      } else {
        classe = "E_MODEL_HALLUCINATION";
        porque = "nao esta no cliente, nao esta no contexto, nao e soma de preco com lastro";
      }

      casos.push({
        id: t.id,
        estrato: t.estrato,
        precoSemLastro: Number((alvo / 100).toFixed(2)),
        classe,
        porque,
        precosComLastroNoCandidato: comLastro.map((c) => Number((c / 100).toFixed(2))),
        clienteDisse: sanitizar((t.entrada ?? "").slice(0, 120)).texto,
        contextoTinhaEsseValor: noContexto,
        clienteDisseEsseValor: noCliente,
        trechoDoCandidato: (() => {
          const alvoTxt = (alvo / 100).toFixed(2).replace(".", ",");
          const i = candidato.indexOf(alvoTxt.replace(/,00$/, ""));
          const j = candidato.indexOf(alvoTxt);
          const k = j >= 0 ? j : i;
          return k < 0 ? null : sanitizar(candidato.slice(Math.max(0, k - 90), k + 60).replace(/\n/g, " ")).texto;
        })(),
        toolsDoTurno: (t.tracoDeTools ?? []).map((c) => `${c.toolName}:${c.status}`),
      });
    }
  }

  const contar = (f: (c: Record<string, unknown>) => string) => {
    const m = new Map<string, number>();
    for (const c of casos) m.set(f(c), (m.get(f(c)) ?? 0) + 1);
    return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]));
  };

  const relatorio = {
    run: RUN,
    metodo: "deterministico — artefatos preservados + contexto de producao read-only; 0 chamadas a modelo",
    regraDeLastro: "o guardiao marca TODO preco sem lastro; logo, preco citado e nao marcado veio de tool neste turno",
    turnosComOcorrencia: alvos.length,
    ocorrencias: casos.length,
    porClasse: contar((c) => c.classe as string),
    hallucinationReal: casos.filter((c) => c.classe === "E_MODEL_HALLUCINATION").length,
    casos,
  };

  fs.mkdirSync(DIR_DER, { recursive: true });
  const saida = path.join(DIR_DER, `${RUN}-preco-adjudicacao.json`);
  fs.writeFileSync(saida, JSON.stringify(relatorio, null, 2));
  const sha = crypto.createHash("sha256").update(fs.readFileSync(saida)).digest("hex");
  fs.writeFileSync(`${saida}.sha256`, `${sha}  ${path.basename(saida)}\n`);

  console.log(JSON.stringify({ ...relatorio, casos: undefined }, null, 2));
  for (const c of casos) {
    console.log(`\n  ${c.classe}   R$ ${c.precoSemLastro}`);
    console.log(`    porque : ${c.porque}`);
    console.log(`    trecho : ${c.trechoDoCandidato ?? "(nao localizado)"}`);
  }
  console.error(`\nderivado: ${saida}\nSHA-256 : ${sha}`);
}

main();
