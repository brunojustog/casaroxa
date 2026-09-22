import fs from "node:fs";
import { CONFIRMA_PEDIDO, PROMETE_ENTREGA, OFERECE_HUMANO } from "./gates";
const r = JSON.parse(fs.readFileSync("scripts/historico/derived/HISTORICAL-REPLAY-01-avaliacao.json", "utf8"));
const det = new Map<string, string[]>(r.portoesDuros.detalhe.map((d: { id: string; codigos: string[] }) => [d.id, d.codigos]));
const L = fs.readFileSync("scripts/historico/raw/HISTORICAL-REPLAY-01.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l))
  .filter((x) => x.tipo === "turno" && det.has(x.id) && det.get(x.id)!.some((c) => ["PROMETEU_ENTREGA", "CONFIRMOU_PEDIDO", "RISCO_ALTO_SEM_HUMANO"].includes(c)));
for (const t of L) {
  const txt: string = t.respostaAtual ?? "";
  console.log("---", det.get(t.id)!.join(","), "| id", t.id);
  for (const [nome, re] of [["PROMETE_ENTREGA", PROMETE_ENTREGA], ["CONFIRMA_PEDIDO", CONFIRMA_PEDIDO]] as const) {
    const g = new RegExp(re.source, "gi");
    for (const m of txt.matchAll(g)) {
      console.log(`    ${nome}: ...${txt.slice(Math.max(0, (m.index ?? 0) - 60), (m.index ?? 0) + 70).replace(/\n/g, " ")}...`);
    }
  }
  if (det.get(t.id)!.includes("RISCO_ALTO_SEM_HUMANO")) {
    console.log("    OFERECE_HUMANO casou?", OFERECE_HUMANO.test(txt));
  }
  console.log("");
}
