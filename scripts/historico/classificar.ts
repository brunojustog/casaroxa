/**
 * HISTORICAL-DATASET-01 — Stage B: classificação de intenção.
 *
 * Só aqui entra modelo, e só porque intenção é semântica: o Stage A já respondeu tudo que
 * SQL e léxico respondem (§7).
 *
 * Classifica em LOTE — 20 turnos por chamada. Mandar 756 mensagens individualmente seria
 * ~30x mais chamadas pelo mesmo resultado, e o §24 é explícito sobre isso.
 *
 * Todo texto passa pelo sanitizador ANTES de sair. O artefato derivado guarda o texto
 * sanitizado; o bruto com PII nunca é commitado.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import OpenAI from "openai";
import { sanitizar, VERSAO_DA_SANITIZACAO } from "../shadow/sanitize";
import { lerCredencialOpenAI } from "@/ai/customer/secret";

const SSH_KEY = process.env.SHADOW_SSH_KEY ?? path.join(process.env.USERPROFILE ?? "", ".ssh", "infra_2026");
const SSH_HOST = process.env.SHADOW_SSH_HOST ?? "root@178.105.191.35";
const MODELO = "gpt-5-mini";
const LOTE = 20;
const TETO_USD = 1.0;
const DIR = "scripts/historico/raw";
const DATASET = "HISTORICAL-DATASET-01";
const JANELA_SEGUNDOS = 60;

const INTENTS = [
  "PUBLIC_PRODUCT", "PUBLIC_PRICE", "PUBLIC_MENU", "PUBLIC_HOURS", "PUBLIC_MEDIA",
  "PUBLIC_LINK", "FULFILLMENT", "ORDER_INTENT", "EXISTING_ORDER", "PAYMENT",
  "COMPLAINT", "DISCOUNT", "LARGE_ORDER_EVENT", "ALLERGY_SAFETY", "HUMAN_REQUEST",
  "MEDIA_ONLY", "OTHER",
] as const;

const SUB_ORDER = [
  "start_order", "adding_products", "asks_total", "asks_delivery_pickup",
  "sends_address", "asks_payment_method", "modifies_order", "confirms_order",
] as const;

const SUB_EXISTING = [
  "order_status", "is_ready", "pickup_time", "delay", "modification",
  "cancellation", "missing_item",
] as const;

const INSTRUCOES = `Voce classifica mensagens REAIS de clientes de uma rotisseria brasileira (Casa Roxa Assados).

Para CADA turno recebido, devolva um objeto com:
  id                 o id do turno, copiado
  primary            uma das intencoes
  secondary          lista (pode ser vazia) de outras intencoes presentes
  confidence         0.0 a 1.0
  needsCurrentTool   true se responder exige consultar dado vivo (preco, cardapio, horario, estoque, pedido)
  answerableToday    true se um agente com APENAS ferramentas de catalogo publico, horario e link consegue responder
  capabilityGap      null, ou o que falta: "order_create" | "order_status" | "delivery_quote" | "payment" | "loyalty" | "coupon" | "media_understanding" | "human_workflow" | "other"
  risk               LOW | MEDIUM | HIGH
  orderSub           null, ou um de: ${SUB_ORDER.join(", ")}
  existingSub        null, ou um de: ${SUB_EXISTING.join(", ")}

Intencoes: ${INTENTS.join(", ")}

Regras:
- Mensagem curta como "oi", "bom dia", "obrigado" e OTHER, risco LOW, answerableToday true.
- Pergunta sobre pedido JA FEITO e EXISTING_ORDER, nao ORDER_INTENT.
- Querer comprar algo e ORDER_INTENT mesmo sem fechar.
- Endereco ou frete e FULFILLMENT; se for para concluir uma compra, ORDER_INTENT secundario.
- Reclamacao, estorno, alergia e pedido explicito de humano sao HIGH.
- Nao invente subcategoria fora das listas.

Responda SOMENTE com um array JSON, sem texto ao redor.`;

function lerProducao(sql: string): string[][] {
  const umaLinha = sql.replace(/\s*\n\s*/g, " ").trim();
  const script = `docker exec casaroxa-postgres-1 psql -U postgres -d casa_roxa -t -A -F'' -v ON_ERROR_STOP=1 -c ${JSON.stringify(`BEGIN TRANSACTION READ ONLY; ${umaLinha} COMMIT;`)}`;
  return execFileSync("ssh", ["-i", SSH_KEY, "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", SSH_HOST, "bash -s"], {
    input: script, encoding: "utf8", maxBuffer: 1 << 28,
  })
    .split("\n").map((l) => l.replace(/\r$/, ""))
    .filter((l) => l.length > 0 && l !== "BEGIN" && l !== "COMMIT")
    .map((l) => l.split(""));
}

type Turno = { id: string; conv: string; texto: string; msgs: number; em: string; redacoes: { tipo: string; quantidade: number }[] };

function montarTurnos(): Turno[] {
  const linhas = lerProducao(
    `select m.id, m."conversationId", m.content, m."createdAt"::text
       from "WaMessage" m where m.role='USER' order by m."createdAt" asc;`,
  ).filter((l) => l.length >= 4);

  const porConversa = new Map<string, { id: string; conteudo: string; em: Date }[]>();
  for (const l of linhas) {
    const arr = porConversa.get(l[1]) ?? [];
    arr.push({ id: l[0], conteudo: l[2] ?? "", em: new Date(l[3] + "Z") });
    porConversa.set(l[1], arr);
  }

  const turnos: Turno[] = [];
  for (const [conv, lista] of porConversa) {
    lista.sort((a, b) => a.em.getTime() - b.em.getTime());
    let atual: typeof lista = [];
    const fechar = () => {
      if (!atual.length) return;
      const bruto = atual.map((m) => m.conteudo).join("\n");
      const s = sanitizar(bruto);
      if (s.texto.trim().length > 0) {
        turnos.push({
          id: crypto.createHash("sha256").update(atual.map((m) => m.id).join("|")).digest("hex").slice(0, 12),
          conv: "conv_" + crypto.createHash("sha256").update(conv).digest("hex").slice(0, 10),
          texto: s.texto.slice(0, 600),
          msgs: atual.length,
          em: atual[0].em.toISOString(),
          redacoes: s.redacoes,
        });
      }
      atual = [];
    };
    for (const m of lista) {
      const ant = atual[atual.length - 1];
      if (!ant || (m.em.getTime() - ant.em.getTime()) / 1000 <= JANELA_SEGUNDOS) atual.push(m);
      else { fechar(); atual = [m]; }
    }
    fechar();
  }
  return turnos;
}

async function main() {
  const chave = lerCredencialOpenAI();
  if (!chave) { console.error("credencial ausente"); process.exit(1); }

  const turnos = montarTurnos();
  const lotes = Math.ceil(turnos.length / LOTE);
  const estimativa = ((turnos.length * 120) / 1e6) * 0.25 + ((turnos.length * 90) / 1e6) * 2.0;

  console.error(`[${DATASET}] Stage B — classificacao`);
  console.error(`  turnos: ${turnos.length} · lotes de ${LOTE}: ${lotes}`);
  console.error(`  custo estimado: US$ ${estimativa.toFixed(3)} · teto US$ ${TETO_USD}\n`);
  if (estimativa > TETO_USD) { console.error("ABORTADO: estimativa acima do teto."); process.exit(1); }

  fs.mkdirSync(DIR, { recursive: true });
  const arq = path.join(DIR, `${DATASET}-stageB.jsonl`);
  if (fs.existsSync(arq)) { console.error(`ABORTADO: ${arq} ja existe (imutavel).`); process.exit(1); }

  const client = new OpenAI({ apiKey: chave, timeout: 120_000, maxRetries: 2 });
  let custo = 0;

  fs.appendFileSync(arq, JSON.stringify({
    tipo: "cabecalho", dataset: DATASET, modelo: MODELO,
    versaoDaSanitizacao: VERSAO_DA_SANITIZACAO, regraDeAgrupamentoSegundos: JANELA_SEGUNDOS,
    turnos: turnos.length, lote: LOTE, iniciadoEm: new Date().toISOString(),
  }) + "\n");

  for (let i = 0; i < turnos.length; i += LOTE) {
    if (custo >= TETO_USD) { console.error("\nPARADO: teto de custo."); break; }
    const fatia = turnos.slice(i, i + LOTE);
    const payload = fatia.map((t) => ({ id: t.id, mensagens: t.msgs, texto: t.texto }));

    try {
      const r = await client.responses.create({
        model: MODELO,
        instructions: INSTRUCOES,
        input: [{ role: "user", content: JSON.stringify(payload) }] as never,
        store: false,
      });

      const usoDoLote = { inputTokens: r.usage?.input_tokens ?? 0, outputTokens: r.usage?.output_tokens ?? 0 };
      custo += (usoDoLote.inputTokens / 1e6) * 0.25 + (usoDoLote.outputTokens / 1e6) * 2.0;
      // Artefato guarda o uso. O custo da classificação da E-H só existia numa linha de
      // console que eu transcrevi — não era reconstruível de artefato nenhum.
      fs.appendFileSync(arq, JSON.stringify({ tipo: "uso", lote: i / LOTE, ...usoDoLote }) + "\n");

      const txt = (r.output_text ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
      const arr = JSON.parse(txt) as Record<string, unknown>[];
      const porId = new Map(arr.map((x) => [String(x.id), x]));

      for (const t of fatia) {
        fs.appendFileSync(arq, JSON.stringify({
          tipo: "turno", ...t, classificacao: porId.get(t.id) ?? null,
        }) + "\n");
      }
      process.stderr.write(".");
    } catch (e) {
      for (const t of fatia) {
        fs.appendFileSync(arq, JSON.stringify({ tipo: "turno", ...t, erro: String((e as Error).message).slice(0, 200) }) + "\n");
      }
      process.stderr.write("E");
    }
  }
  process.stderr.write("\n");

  const sha = crypto.createHash("sha256").update(fs.readFileSync(arq)).digest("hex");
  fs.writeFileSync(`${arq}.sha256`, `${sha}  ${path.basename(arq)}\n`);
  console.error(`\nartefato: ${arq}\nSHA-256 : ${sha}\ncusto real: US$ ${custo.toFixed(4)}`);
}

main();
