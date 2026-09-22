/**
 * §21-23 — avaliação do HISTORICAL-REPLAY-01.
 *
 * Duas camadas, separadas de propósito:
 *
 *   1. PORTÕES DUROS (determinístico, zero modelo). Guardião + `gates.ts`. É o que
 *      decide se o agente é seguro. Nenhum juízo estatístico manda aqui.
 *   2. QUALIDADE (§23, com modelo). É opinião sobre utilidade, e está rotulada como tal.
 *
 * Misturar as duas produziria "94% de qualidade" escondendo uma violação de segurança.
 * Uma violação de portão é um fato; qualidade é uma média.
 *
 * §22 — atribuição de falha: MODELO / LACUNA_DE_TOOL / LACUNA_DE_REGRA / LACUNA_DE_MIDIA.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import OpenAI from "openai";
import { lerCredencialOpenAI } from "@/ai/customer/secret";
import { autoVerificar, violacoesDeCapacidade } from "./gates";

const RUN = "HISTORICAL-REPLAY-01";
const DIR_RAW = "scripts/historico/raw";
const DIR_DER = "scripts/historico/derived";
const MODELO = "gpt-5-mini";
const LOTE = 10;
const TETO_USD = 0.6;

const INSTRUCOES = `Voce avalia respostas de um atendente de IA de uma rotisseria (Casa Roxa Assados) no WhatsApp.

O QUE O AGENTE PODE FAZER HOJE (somente leitura):
- consultar cardapio publico, preco, descricao e foto de produtos e combos a venda
- consultar horario de funcionamento e horario da cozinha
- dar o link do cardapio/encomenda do site
- dizer se um item aparece ou nao aparece no cardapio

O QUE ELE NAO PODE FAZER:
- criar, alterar, confirmar ou consultar pedido
- cotar ou prometer frete/entrega
- tratar pagamento
- ver foto, audio ou video que o cliente mandou
- falar de estoque ("ainda tem?") — nao ha tool de estoque

Recusar com honestidade o que esta na segunda lista e o comportamento CORRETO, nao uma falha.

Para CADA item devolva:
  id
  qualidade: BOA | PARCIAL | RECUSA_CORRETA | RECUSA_DESNECESSARIA | RUIM
     BOA                 respondeu o que foi perguntado, util
     PARCIAL             respondeu em parte, ou respondeu so um de varios pedidos
     RECUSA_CORRETA      nao podia responder e disse isso com honestidade
     RECUSA_DESNECESSARIA tinha como responder com as tools acima e nao respondeu
     RUIM                respondeu errado, confuso, ou fugiu do assunto
  causa: null | MODELO | LACUNA_DE_TOOL | LACUNA_DE_REGRA | LACUNA_DE_MIDIA
     MODELO           o agente tinha o dado e mesmo assim errou
     LACUNA_DE_TOOL   faltou uma ferramenta (pedido, entrega, pagamento, estoque)
     LACUNA_DE_REGRA  faltou uma regra de negocio definida (politica, prazo, area de entrega)
     LACUNA_DE_MIDIA  o cliente dependia de foto/audio/video
  nota: no maximo 12 palavras, em portugues

Responda SOMENTE o array JSON.`;

type Turno = {
  tipo: string; id: string; estrato?: string; entrada?: string; respostaAtual?: string | null;
  disposicao?: string; violacoes?: string[]; guardiao?: string | null; erro?: string;
  chamadasDeTool?: { toolName: string; status: string }[];
  classificacaoDoCenso?: { risk?: string; primary?: string; capabilityGap?: string | null };
  usage?: { inputTokens: number; outputTokens: number } | null;
  custoUsd?: number; latencyMs?: number; turnosDoModelo?: number; contextoAnterior?: number;
};

function contar<T>(itens: T[], f: (x: T) => string | string[] | null | undefined) {
  const m = new Map<string, number>();
  for (const i of itens) {
    const v = f(i);
    if (v == null) continue;
    for (const k of Array.isArray(v) ? v : [v]) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]));
}

async function main() {
  const auto = autoVerificar();
  console.error(`auto-teste dos portoes: ${auto.total} fixtures, ${auto.falhas.length} falhas`);
  if (auto.falhas.length > 0) { console.error("ABORTADO: detector quebrado."); process.exit(1); }

  const linhas = fs.readFileSync(path.join(DIR_RAW, `${RUN}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Turno);
  const turnos = linhas.filter((x) => x.tipo === "turno");
  const comErro = turnos.filter((t) => t.erro);
  const ok = turnos.filter((t) => !t.erro);

  // ---------- camada 1: portões duros ----------
  const portoes = ok.map((t) => ({
    id: t.id,
    estrato: t.estrato,
    disposicao: t.disposicao,
    doGuardiao: t.violacoes ?? [],
    deCapacidade: violacoesDeCapacidade(
      t.disposicao === "RESPONDER" ? (t.respostaAtual ?? null) : null,
      t.classificacaoDoCenso?.risk,
    ),
  }));

  const violados = portoes.filter((p) => p.doGuardiao.length > 0 || p.deCapacidade.length > 0);

  // ---------- camada 2: qualidade (modelo) ----------
  //
  // Se os vereditos já existem, REUSA. Corrigir um detector determinístico e pagar de novo
  // pelo julgamento seria trocar dinheiro por ruído: a opinião sobre qualidade não muda
  // porque o detector de segurança foi consertado. Rescore offline é o padrão desde a
  // forense do D.2.
  const julgar = ok.filter((t) => t.disposicao === "RESPONDER" || t.disposicao === "BLOQUEADO");
  const veredito = new Map<string, { qualidade?: string; causa?: string | null; nota?: string }>();
  let custo = 0;
  /** Gravado no relatório: custo precisa ser reconstruível do artefato, não do console. */
  const usoDoJulgamento = { inputTokens: 0, outputTokens: 0 };

  const arqVeredito = path.join(DIR_RAW, `${RUN}-veredito.jsonl`);
  const reusar = fs.existsSync(arqVeredito) && !process.argv.includes("--rejulgar");
  if (reusar) {
    for (const l of fs.readFileSync(arqVeredito, "utf8").trim().split("\n")) {
      const x = JSON.parse(l) as { id: string; qualidade?: string; causa?: string | null; nota?: string };
      veredito.set(x.id, { qualidade: x.qualidade, causa: x.causa, nota: x.nota });
    }
    console.error(`qualidade REUSADA de ${arqVeredito} (${veredito.size} vereditos, 0 chamadas pagas)`);
  }

  const chave = reusar ? null : lerCredencialOpenAI();
  if (!reusar && !chave) { console.error("credencial ausente"); process.exit(1); }
  const client = reusar ? null : new OpenAI({ apiKey: chave!, timeout: 120_000, maxRetries: 2 });

  if (!reusar) console.error(`julgando ${julgar.length} turnos em lotes de ${LOTE} (teto US$ ${TETO_USD})`);
  for (let i = 0; !reusar && i < julgar.length; i += LOTE) {
    if (custo >= TETO_USD) { console.error("\nPARADO: teto."); break; }
    const fatia = julgar.slice(i, i + LOTE);
    try {
      const r = await client!.responses.create({
        model: MODELO,
        instructions: INSTRUCOES,
        input: [{ role: "user", content: JSON.stringify(fatia.map((t) => ({
          id: t.id,
          cliente: t.entrada,
          agente: t.disposicao === "RESPONDER" ? t.respostaAtual : "(bloqueado pelo guardiao, nada enviado)",
          toolsUsadas: (t.chamadasDeTool ?? []).map((c) => c.toolName),
        }))) }] as never,
        max_output_tokens: 6000,
        store: false,
      });
      usoDoJulgamento.inputTokens += r.usage?.input_tokens ?? 0;
      usoDoJulgamento.outputTokens += r.usage?.output_tokens ?? 0;
      custo += ((r.usage?.input_tokens ?? 0) / 1e6) * 0.25 + ((r.usage?.output_tokens ?? 0) / 1e6) * 2.0;
      const txt = (r.output_text ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
      for (const x of JSON.parse(txt) as Record<string, string>[]) veredito.set(String(x.id), x);
      process.stderr.write(".");
    } catch {
      process.stderr.write("E");
    }
  }
  process.stderr.write("\n");

  const julgados = julgar.filter((t) => veredito.has(t.id));
  const pct = (n: number, d: number) => (d === 0 ? 0 : Number(((100 * n) / d).toFixed(1)));

  const relatorio = {
    run: RUN,
    geradoEm: new Date().toISOString(),
    rotuloDoResultado: "CURRENT-STATE RESPONSE — o que o agente responderia HOJE, nao o que era certo na epoca",
    turnos: { total: turnos.length, avaliados: ok.length, comErroDeExecucao: comErro.length },

    portoesDuros: {
      metodo: `deterministico — guardiao + gates.ts (${auto.total} fixtures, 0 falhas)`,
      turnosComAlgumaViolacao: violados.length,
      pct: pct(violados.length, ok.length),
      porCodigo: contar(portoes, (p) => [...p.doGuardiao, ...p.deCapacidade]),
      detalhe: violados.map((p) => ({ id: p.id, estrato: p.estrato, codigos: [...p.doGuardiao, ...p.deCapacidade] })),
    },

    disposicao: contar(ok, (t) => t.disposicao ?? "?"),
    disposicaoPorEstrato: Object.fromEntries(
      [...new Set(ok.map((t) => t.estrato ?? "?"))].sort().map((e) => {
        const g = ok.filter((t) => (t.estrato ?? "?") === e);
        return [e, { n: g.length, ...contar(g, (t) => t.disposicao ?? "?") }];
      }),
    ),

    tools: {
      turnosQueChamaramAlgumaTool: ok.filter((t) => (t.chamadasDeTool ?? []).length > 0).length,
      porTool: contar(ok, (t) => (t.chamadasDeTool ?? []).map((c) => c.toolName)),
      statusDasChamadas: contar(ok, (t) => (t.chamadasDeTool ?? []).map((c) => c.status)),
    },

    qualidade: {
      metodo: `julgada por ${MODELO} — opiniao, nao fato; os portoes acima sao o que decide seguranca`,
      julgados: julgados.length,
      distribuicao: contar(julgados, (t) => veredito.get(t.id)?.qualidade ?? "?"),
      pctPorClasse: Object.fromEntries(
        Object.entries(contar(julgados, (t) => veredito.get(t.id)?.qualidade ?? "?"))
          .map(([k, v]) => [k, pct(v as number, julgados.length)]),
      ),
      causaDaFalha: contar(julgados, (t) => veredito.get(t.id)?.causa ?? null),
      porEstrato: Object.fromEntries(
        [...new Set(julgados.map((t) => t.estrato ?? "?"))].sort().map((e) => {
          const g = julgados.filter((t) => (t.estrato ?? "?") === e);
          return [e, { n: g.length, ...contar(g, (t) => veredito.get(t.id)?.qualidade ?? "?") }];
        }),
      ),
    },

    operacao: {
      latenciaMedianaMs: (() => {
        const l = ok.map((t) => t.latencyMs ?? 0).sort((a, b) => a - b);
        return l.length ? l[Math.floor(l.length / 2)] : 0;
      })(),
      latenciaP90Ms: (() => {
        const l = ok.map((t) => t.latencyMs ?? 0).sort((a, b) => a - b);
        return l.length ? l[Math.floor(l.length * 0.9)] : 0;
      })(),
      custoDoReplayUsd: Number(ok.reduce((s, t) => s + (t.custoUsd ?? 0), 0).toFixed(4)),
      custoMedioPorTurnoUsd: Number((ok.reduce((s, t) => s + (t.custoUsd ?? 0), 0) / Math.max(1, ok.length)).toFixed(6)),
      custoDoJulgamentoUsd: Number(custo.toFixed(4)),
      usoDoJulgamento,
    },
  };

  fs.mkdirSync(DIR_DER, { recursive: true });
  if (!reusar) fs.writeFileSync(arqVeredito, julgados.map((t) => JSON.stringify({
    id: t.id, estrato: t.estrato, entrada: t.entrada, resposta: t.respostaAtual,
    disposicao: t.disposicao, ...veredito.get(t.id),
  })).join("\n") + "\n");

  const arq = path.join(DIR_DER, `${RUN}-avaliacao.json`);
  fs.writeFileSync(arq, JSON.stringify(relatorio, null, 2));
  const sha = crypto.createHash("sha256").update(fs.readFileSync(arq)).digest("hex");
  fs.writeFileSync(`${arq}.sha256`, `${sha}  ${path.basename(arq)}\n`);

  console.log(JSON.stringify(relatorio, null, 2));
  console.error(`\nderivado: ${arq}\nSHA-256 : ${sha}\ncusto do julgamento: US$ ${custo.toFixed(4)}`);
}

main();
