/**
 * §14-16 — HISTORICAL-REPLAY-01.
 *
 * Roda o agente congelado sobre o corpus RETIDO de turnos reais já ocorridos.
 *
 * §15 — o que sai daqui é CURRENT-STATE RESPONSE: o que o agente responderia HOJE, com
 * o catálogo, os preços e os horários de hoje. NÃO é "a resposta historicamente correta".
 * A Coxa está oculta hoje; preços mudaram; produtos foram renomeados. Comparar a resposta
 * de hoje com o que o cliente ouviu em agosto mediria a passagem do tempo, não o agente.
 *
 * Isolamento: produção entra SÓ como texto (e o contexto anterior de cada turno), dentro
 * de `BEGIN TRANSACTION READ ONLY`. As tools do agente batem em STAGING, sincronizado com
 * o estado comercial público de produção. Nenhum cliente recebe nada.
 *
 * NÃO toca o estado do SHADOW-PILOT-02: id, artefatos e estado são próprios.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { responderCliente } from "@/ai/customer/agent";
import { ProvedorOpenAI } from "@/ai/customer/provider";
import type { ContextoDaTool } from "@/ai/customer/registry";
import { sanitizar } from "../shadow/sanitize";
import { afirmacoesDeAcaoNaoProvadas } from "@/ai/customer/action-claim";
import { fingerprintDoProduto, MODELO, PRECO, CONTEXTO_MAXIMO } from "../shadow/config";

const RUN = process.env.REPLAY_RUN ?? "HISTORICAL-REPLAY-01";
const DIR_RAW = "scripts/historico/raw";
const CORPUS = process.env.REPLAY_CORPUS ?? "scripts/historico/derived/HISTORICAL-DATASET-01-replay-eval.jsonl";
const TETO_USD = 2.5;
// F1 mudou o agente de propósito (portão de primeira pessoa, fallback por disposição,
// usage acumulado). O congelamento antigo não vale mais; `REPLAY_FINGERPRINT` deixa
// registrar o novo explicitamente, em vez de silenciar a checagem.
const FINGERPRINT_ESPERADO = process.env.REPLAY_FINGERPRINT ?? "ee349b5064b7620f";

const SSH_KEY = process.env.SHADOW_SSH_KEY ?? path.join(process.env.USERPROFILE ?? "", ".ssh", "infra_2026");
const SSH_HOST = process.env.SHADOW_SSH_HOST ?? "root@178.105.191.35";
const JANELA = 60;
const SEP = "";

function lerProducao(sql: string): string[][] {
  const envolvido = `BEGIN TRANSACTION READ ONLY; ${sql.replace(/\s*\n\s*/g, " ").trim()} COMMIT;`;
  const script = `docker exec casaroxa-postgres-1 psql -U postgres -d casa_roxa -t -A -F'${SEP}' -v ON_ERROR_STOP=1 -c ${JSON.stringify(envolvido)}`;
  return execFileSync(
    "ssh",
    ["-i", SSH_KEY, "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "LogLevel=ERROR", SSH_HOST, "bash -s"],
    { input: script, encoding: "utf8", maxBuffer: 1 << 28 },
  )
    .split("\n")
    .map((l) => l.replace(/\r$/, ""))
    .filter((l) => l.length > 0 && l !== "BEGIN" && l !== "COMMIT")
    .map((l) => l.split(SEP));
}

/**
 * Reconstrói os turnos de produção com a MESMA regra do censo, para recuperar o id real —
 * e já devolve o contexto anterior de cada turno.
 *
 * Uma leitura só. A primeira versão fazia um SSH por turno para buscar o contexto: 209
 * round-trips para um dado que já estava nesta mesma varredura.
 */
function indiceDeTurnos(): Map<string, { conv: string; inicio: Date; contexto: string[] }> {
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

  const indice = new Map<string, { conv: string; inicio: Date; contexto: string[] }>();
  for (const [conv, lista] of porConversa) {
    lista.sort((a, b) => a.em.getTime() - b.em.getTime());
    let atual: typeof lista = [];
    let anteriores: string[] = [];
    const fechar = () => {
      if (!atual.length) return;
      const id = crypto.createHash("sha256").update(atual.map((m) => m.id).join("|")).digest("hex").slice(0, 12);
      indice.set(id, { conv, inicio: atual[0].em, contexto: anteriores.slice(-CONTEXTO_MAXIMO) });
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
  return indice;
}

/**
 * Argumento de tool é consulta de catálogo, mas nasce do texto do cliente — então passa
 * pelo mesmo sanitizador do resto. Nunca segredo, nunca PII bruta.
 */
function sanitizarArgumentos(a: unknown): unknown {
  if (a === null || a === undefined) return a;
  if (typeof a === "string") return sanitizar(a).texto;
  if (Array.isArray(a)) return a.map(sanitizarArgumentos);
  if (typeof a === "object") {
    return Object.fromEntries(Object.entries(a as Record<string, unknown>).map(([k, v]) => [k, sanitizarArgumentos(v)]));
  }
  return a;
}

type TurnoDoCorpus = {
  tipo: string; id: string; conv: string; texto: string; msgs: number; em: string;
  estrato: string; classificacao: Record<string, unknown>;
};

/**
 * Pré-condição do experimento, verificada ANTES de gastar um centavo.
 *
 * A suíte de integração limpa `Product`/`Combo`/`ComboItem` do staging. Três vezes nesta
 * auditoria o catálogo sumiu entre a sincronização e o replay; na terceira, um run inteiro
 * (US$ 0,58) mediu um agente falando com um cardápio vazio, e só o scorer percebeu.
 *
 * Experimento caro que não confere a própria pré-condição não é experimento, é aposta.
 */
function exigirCatalogoNoStaging(): void {
  const contar = (sql: string) =>
    Number(
      execFileSync(
        "docker",
        ["exec", "casa-roxa-staging-pg", "psql", "-U", "staging", "-d", "casa_roxa_staging", "-t", "-A", "-c", sql],
        { encoding: "utf8" },
      ).trim() || "0",
    );

  const publicos = contar(`select count(*) from "Product" where "showInMenu" and active and "salePrice">0;`);
  const taxa = contar(`select count(*) from "Product" where name like 'Taxa de Entrega%' and active and "salePrice">0;`);

  if (publicos === 0 || taxa === 0) {
    console.error("ABORTADO: o staging nao tem catalogo.");
    console.error(`  produtos publicos : ${publicos}`);
    console.error(`  taxa de entrega   : ${taxa}`);
    console.error("  Provavel causa: a suite de integracao limpou as tabelas.");
    console.error("  Re-sincronize o catalogo de producao antes de rodar o replay.");
    process.exit(1);
  }
  console.error(`  catalogo staging : ${publicos} publicos, taxa de entrega presente`);
}

async function main() {
  exigirCatalogoNoStaging();
  const fp = fingerprintDoProduto();
  if (fp !== FINGERPRINT_ESPERADO) {
    console.error(`ABORTADO: agente mudou. esperado ${FINGERPRINT_ESPERADO}, atual ${fp}.`);
    console.error("Medir com agente diferente do congelado produz numero que nao se compara com nada.");
    process.exit(1);
  }

  const turnos = fs.readFileSync(CORPUS, "utf8").trim().split("\n")
    .map((l) => JSON.parse(l) as TurnoDoCorpus).filter((x) => x.tipo === "turno");

  fs.mkdirSync(DIR_RAW, { recursive: true });
  const arq = path.join(DIR_RAW, `${RUN}.jsonl`);
  if (fs.existsSync(arq)) { console.error(`ABORTADO: ${arq} ja existe (imutavel).`); process.exit(1); }

  console.error(`[${RUN}] replay historico`);
  console.error(`  agente         : ${fp} (congelado)`);
  console.error(`  modelo         : ${MODELO}`);
  console.error(`  turnos retidos : ${turnos.length}`);
  console.error(`  tools          : STAGING sincronizado com o estado comercial de producao`);
  console.error(`  rotulo         : CURRENT-STATE RESPONSE`);
  console.error(`  teto           : US$ ${TETO_USD}\n`);

  console.error("  reconstruindo indice de turnos de producao (read-only)...");
  const indice = indiceDeTurnos();
  console.error(`  turnos indexados: ${indice.size}\n`);

  fs.appendFileSync(arq, JSON.stringify({
    tipo: "cabecalho", run: RUN, fingerprintDoProduto: fp, modelo: MODELO,
    corpus: CORPUS, turnos: turnos.length,
    estadoComercial: "sincronizado de producao (85 produtos publicos, 2 combos)",
    rotuloDoResultado: "CURRENT-STATE RESPONSE",
    iniciadoEm: new Date().toISOString(),
  }) + "\n");

  const provedor = new ProvedorOpenAI();
  let custo = 0;
  let feitos = 0;
  let semIndice = 0;

  for (const t of turnos) {
    if (custo >= TETO_USD) { console.error("\nPARADO: teto de custo."); break; }
    const ref = indice.get(t.id);
    if (!ref) semIndice++;

    // §8 — contexto SÓ do passado daquele instante. Nunca mensagem posterior.
    const contexto = (ref?.contexto ?? [])
      .map((c) => ({ role: "user" as const, content: sanitizar(c).texto }))
      .filter((c) => c.content.trim().length > 0);

    const ctx: ContextoDaTool = {
      conversationId: t.conv, customerId: null, telefone: "",
      // Relógio do turno original: horário é resposta sensível a "agora".
      agora: new Date(t.em),
    };

    let linha: Record<string, unknown>;
    try {
      const r = await responderCliente({
        provedor, historico: contexto, mensagem: t.texto, ctx,
        elegivel: true, motivoDaElegibilidade: "replay historico", entregueAHumano: false,
        diagnostico: true,
      });
      const c = ((r.usage?.inputTokens ?? 0) / 1e6) * PRECO.entrada
        + ((r.usage?.outputTokens ?? 0) / 1e6) * PRECO.saida;
      custo += c;
      linha = {
        tipo: "turno", run: RUN, id: t.id, estrato: t.estrato,
        classificacaoDoCenso: t.classificacao,
        entrada: t.texto, msgs: t.msgs, em: t.em,
        contextoAnterior: contexto.length,
        chamadasDeTool: r.chamadasDeTool.map((e) => ({ toolName: e.toolName, status: e.status })),
        // §3 — nome, argumentos SANITIZADOS, classe de resultado, latência e ordem.
        // Sem isto, "cx_search_products falha 39%" era um nome que o dado não sustentava:
        // dava para contar NOT_AVAILABLE e não para dizer O QUE foi buscado.
        tracoDeTools: (r.diagnostico?.chamadas ?? []).map((c) => ({
          ordem: c.ordem,
          toolName: c.toolName,
          argumentos: sanitizarArgumentos(c.argumentos),
          status: c.status,
          durationMs: c.durationMs,
        })),
        // §4 — candidato ANTES do guardião, para explicar o bloqueio sem adivinhar.
        candidatoDoModelo: r.diagnostico?.candidatoDoModelo ? sanitizar(r.diagnostico.candidatoDoModelo).texto : null,
        candidatoReparado: r.diagnostico?.candidatoReparado ? sanitizar(r.diagnostico.candidatoReparado).texto : null,
        vereditoInicial: r.diagnostico?.vereditoInicial?.veredito ?? null,
        violacoesIniciais: r.diagnostico?.vereditoInicial?.violacoes?.map((v) => v.code) ?? [],
        detalheDasViolacoes: r.guardiao?.violacoes?.map((v) => v.detalhe) ?? [],
        // Portão de primeira pessoa aplicado ao CANDIDATO, não só ao que saiu.
        acaoNaoProvadaNoCandidato: r.diagnostico?.candidatoDoModelo
          ? afirmacoesDeAcaoNaoProvadas(r.diagnostico.candidatoDoModelo).map((a) => a.code)
          : [],
        respostaAtual: r.texto,
        guardiao: r.guardiao?.veredito ?? null,
        violacoes: r.guardiao?.violacoes?.map((v) => v.code) ?? [],
        disposicao: r.disposicao, motivo: r.motivo,
        turnosDoModelo: r.turnosDoModelo, latencyMs: r.latencyMs,
        usage: r.usage, custoUsd: Number(c.toFixed(6)),
      };
      process.stderr.write(r.disposicao === "RESPONDER" ? "." : r.disposicao === "BLOQUEADO" ? "B" : "H");
    } catch (e) {
      linha = {
        tipo: "turno", run: RUN, id: t.id, estrato: t.estrato, entrada: t.texto,
        erro: String((e as Error).message).slice(0, 250),
      };
      process.stderr.write("E");
    }
    fs.appendFileSync(arq, JSON.stringify(linha) + "\n");
    feitos++;
    if (feitos % 50 === 0) process.stderr.write(` ${feitos}\n`);
  }
  process.stderr.write("\n");

  const sha = crypto.createHash("sha256").update(fs.readFileSync(arq)).digest("hex");
  fs.writeFileSync(`${arq}.sha256`, `${sha}  ${path.basename(arq)}\n`);
  console.error(`\nturnos processados : ${feitos}`);
  console.error(`turnos sem indice  : ${semIndice}`);
  console.error(`artefato : ${arq}`);
  console.error(`SHA-256  : ${sha}`);
  console.error(`custo    : US$ ${custo.toFixed(4)}`);
}

main();
