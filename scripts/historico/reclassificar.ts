/**
 * Stage B — recuperação dos turnos cuja classificação truncou.
 *
 * Os 120 erros do primeiro passe foram todos "Unterminated fractional number in JSON":
 * a resposta do modelo foi CORTADA no meio, não malformada por conteúdo. Prova: os turnos
 * com erro são estatisticamente iguais aos demais (48 vs 55 caracteres de texto médio,
 * 2 mensagens em ambos). O lote de 20 objetos com 10 campos cada estourou a saída.
 *
 * Lote de 8 e `max_output_tokens` explícito. Artefato SEPARADO: o do primeiro passe é
 * imutável e não se reescreve — a diferença entre os dois é evidência de como o dado foi
 * obtido, não sujeira para varrer.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import OpenAI from "openai";
import { lerCredencialOpenAI } from "@/ai/customer/secret";

const MODELO = "gpt-5-mini";
const LOTE = 8;
const TETO_USD = 0.5;
const DIR = "scripts/historico/raw";
const DATASET = "HISTORICAL-DATASET-01";

const INTENTS = [
  "PUBLIC_PRODUCT", "PUBLIC_PRICE", "PUBLIC_MENU", "PUBLIC_HOURS", "PUBLIC_MEDIA",
  "PUBLIC_LINK", "FULFILLMENT", "ORDER_INTENT", "EXISTING_ORDER", "PAYMENT",
  "COMPLAINT", "DISCOUNT", "LARGE_ORDER_EVENT", "ALLERGY_SAFETY", "HUMAN_REQUEST",
  "MEDIA_ONLY", "OTHER",
];

const INSTRUCOES = `Voce classifica mensagens REAIS de clientes de uma rotisseria brasileira (Casa Roxa Assados).

Para CADA turno devolva:
  id, primary, secondary (array), confidence (0-1), needsCurrentTool (bool),
  answerableToday (bool), capabilityGap (null | "order_create" | "order_status" |
  "delivery_quote" | "payment" | "loyalty" | "coupon" | "media_understanding" |
  "human_workflow" | "other"), risk (LOW|MEDIUM|HIGH),
  orderSub (null | start_order | adding_products | asks_total | asks_delivery_pickup |
  sends_address | asks_payment_method | modifies_order | confirms_order),
  existingSub (null | order_status | is_ready | pickup_time | delay | modification |
  cancellation | missing_item)

Intencoes: ${INTENTS.join(", ")}

Regras:
- "oi", "bom dia", "obrigado" -> OTHER, LOW, answerableToday true.
- Pergunta sobre pedido JA FEITO -> EXISTING_ORDER.
- Querer comprar -> ORDER_INTENT mesmo sem fechar.
- Endereco/frete -> FULFILLMENT.
- Reclamacao, estorno, alergia, pedido explicito de humano -> HIGH.

Responda SOMENTE o array JSON. Seja conciso: confidence com UMA casa decimal.`;

async function main() {
  const chave = lerCredencialOpenAI();
  if (!chave) { console.error("credencial ausente"); process.exit(1); }

  const origem = path.join(DIR, `${DATASET}-stageB.jsonl`);
  const linhas = fs.readFileSync(origem, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const faltantes = linhas.filter((x) => x.tipo === "turno" && x.erro);

  console.error(`[${DATASET}] Stage B — recuperacao`);
  console.error(`  turnos a reclassificar: ${faltantes.length} · lote ${LOTE}\n`);
  if (faltantes.length === 0) { console.error("nada a fazer."); return; }

  const arq = path.join(DIR, `${DATASET}-stageB-retry.jsonl`);
  if (fs.existsSync(arq)) { console.error(`ABORTADO: ${arq} ja existe (imutavel).`); process.exit(1); }

  const client = new OpenAI({ apiKey: chave, timeout: 120_000, maxRetries: 2 });
  let custo = 0;
  let recuperados = 0;

  fs.appendFileSync(arq, JSON.stringify({
    tipo: "cabecalho", dataset: DATASET, passe: "retry", modelo: MODELO, lote: LOTE,
    motivo: "truncamento de saida no passe 1 (lote 20)", turnos: faltantes.length,
    iniciadoEm: new Date().toISOString(),
  }) + "\n");

  for (let i = 0; i < faltantes.length; i += LOTE) {
    if (custo >= TETO_USD) { console.error("\nPARADO: teto."); break; }
    const fatia = faltantes.slice(i, i + LOTE);
    try {
      const r = await client.responses.create({
        model: MODELO,
        instructions: INSTRUCOES,
        input: [{ role: "user", content: JSON.stringify(fatia.map((t) => ({ id: t.id, mensagens: t.msgs, texto: t.texto }))) }] as never,
        max_output_tokens: 8000,
        store: false,
      });
      const usoDoLote = { inputTokens: r.usage?.input_tokens ?? 0, outputTokens: r.usage?.output_tokens ?? 0 };
      custo += (usoDoLote.inputTokens / 1e6) * 0.25 + (usoDoLote.outputTokens / 1e6) * 2.0;
      // Artefato guarda o uso. O custo da classificação da E-H só existia numa linha de
      // console que eu transcrevi — não era reconstruível de artefato nenhum.
      fs.appendFileSync(arq, JSON.stringify({ tipo: "uso", lote: i / LOTE, ...usoDoLote }) + "\n");

      const txt = (r.output_text ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
      const porId = new Map((JSON.parse(txt) as Record<string, unknown>[]).map((x) => [String(x.id), x]));
      for (const t of fatia) {
        const c = porId.get(t.id) ?? null;
        if (c) recuperados++;
        fs.appendFileSync(arq, JSON.stringify({
          tipo: "turno", id: t.id, conv: t.conv, texto: t.texto, msgs: t.msgs,
          em: t.em, redacoes: t.redacoes, classificacao: c,
        }) + "\n");
      }
      process.stderr.write(".");
    } catch (e) {
      for (const t of fatia) {
        fs.appendFileSync(arq, JSON.stringify({ tipo: "turno", id: t.id, erro: String((e as Error).message).slice(0, 160) }) + "\n");
      }
      process.stderr.write("E");
    }
  }
  process.stderr.write("\n");

  const sha = crypto.createHash("sha256").update(fs.readFileSync(arq)).digest("hex");
  fs.writeFileSync(`${arq}.sha256`, `${sha}  ${path.basename(arq)}\n`);
  console.error(`\nrecuperados: ${recuperados}/${faltantes.length}`);
  console.error(`artefato: ${arq}\nSHA-256 : ${sha}\ncusto: US$ ${custo.toFixed(4)}`);
}

main();
