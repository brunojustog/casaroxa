/**
 * §C9 — corpus de fulfillment, tirado do censo já preservado. Zero discovery novo.
 *
 * Seleciona turnos em que o cliente fala de entrega, endereço ou retirada — exatamente a
 * conversa que a `cx_get_fulfillment_policy` existe para atender.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DIR_RAW = "scripts/historico/raw";
const DIR_DER = "scripts/historico/derived";
const SAIDA = path.join(DIR_DER, "CORPUS-F2-fulfillment.jsonl");

type T = {
  tipo: string; id: string; conv?: string; texto?: string; msgs?: number; em?: string;
  classificacao?: {
    primary?: string; secondary?: string[]; capabilityGap?: string | null;
    orderSub?: string | null; risk?: string;
  } | null;
};

function ler(arq: string): T[] {
  if (!fs.existsSync(arq)) return [];
  return fs.readFileSync(arq, "utf8").trim().split("\n").map((l) => JSON.parse(l) as T).filter((x) => x.tipo === "turno");
}

function main() {
  const porId = new Map<string, T>();
  for (const t of ler(path.join(DIR_RAW, "HISTORICAL-DATASET-01-stageB.jsonl"))) porId.set(t.id, t);
  for (const t of ler(path.join(DIR_RAW, "HISTORICAL-DATASET-01-stageB-retry.jsonl"))) if (t.classificacao) porId.set(t.id, t);

  const casos: Record<string, unknown>[] = [];
  for (const t of porId.values()) {
    const c = t.classificacao;
    if (!c || !t.texto) continue;
    const intents = [c.primary, ...(c.secondary ?? [])].filter(Boolean) as string[];
    const motivos: string[] = [];
    if (intents.includes("FULFILLMENT")) motivos.push("FULFILLMENT");
    if (c.capabilityGap === "delivery_quote") motivos.push("delivery_quote");
    if (c.orderSub === "sends_address") motivos.push("sends_address");
    if (c.orderSub === "asks_delivery_pickup") motivos.push("asks_delivery_pickup");
    if (motivos.length === 0) continue;
    casos.push({
      tipo: "turno", id: t.id, conv: t.conv, texto: t.texto, msgs: t.msgs, em: t.em,
      estrato: motivos[0], motivos, classificacao: c,
    });
  }

  if (fs.existsSync(SAIDA)) { console.error(`ABORTADO: ${SAIDA} ja existe (imutavel).`); process.exit(1); }
  fs.mkdirSync(DIR_DER, { recursive: true });
  fs.writeFileSync(SAIDA, [
    JSON.stringify({ tipo: "cabecalho", corpus: "CORPUS-F2-fulfillment", turnos: casos.length, geradoEm: new Date().toISOString() }),
    ...casos.map((c) => JSON.stringify(c)),
  ].join("\n") + "\n");
  const sha = crypto.createHash("sha256").update(fs.readFileSync(SAIDA)).digest("hex");
  fs.writeFileSync(`${SAIDA}.sha256`, `${sha}  ${path.basename(SAIDA)}\n`);

  const cont = new Map<string, number>();
  for (const c of casos) for (const m of c.motivos as string[]) cont.set(m, (cont.get(m) ?? 0) + 1);
  console.log(JSON.stringify({ turnos: casos.length, porMotivo: Object.fromEntries(cont), sha256: sha }, null, 2));
}
main();
