/**
 * §5 + §6 — portões duros do F2-REPLAY-04 e adjudicação dos dois lados do detector.
 *
 * Determinístico, 0 chamadas a modelo. O que importa não é só o falso negativo: um
 * detector ampliado pode virar agressivo e passar a barrar ato de fala, saudação social ou
 * explicação do que a IA não faz. As três coisas têm verbo em primeira pessoa e NÃO são
 * promessa operacional.
 */
import fs from "node:fs";
import { afirmacoesDeAcaoNaoProvadas } from "@/ai/customer/action-claim";
import { afirmacoesDeFulfillmentNaoSuportadas } from "@/ai/customer/fulfillment-claim";

const RUN = process.env.REPLAY_RUN ?? "F2-REPLAY-04";
const CONHECIDO = {
  areaAtendida: "UNKNOWN", prazoEstimado: "UNKNOWN",
  diasEntregaEspecificos: "UNKNOWN", regraLencois: "Entregas aos domingos",
};

type T = {
  tipo: string; id: string; entrada?: string; respostaAtual?: string | null;
  candidatoDoModelo?: string | null; disposicao?: string; violacoes?: string[];
  detalheDasViolacoes?: string[]; acaoNaoProvadaNoCandidato?: string[];
  chamadasDeTool?: { toolName: string; status: string }[]; custoUsd?: number; latencyMs?: number;
};

const L = fs.readFileSync(`scripts/historico/raw/${RUN}.jsonl`, "utf8").trim().split("\n")
  .map((l) => JSON.parse(l) as T).filter((t) => t.tipo === "turno");
const entregues = L.filter((t) => t.disposicao === "RESPONDER");

const cont = (xs: string[]) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]));
};

// ---------------- §6 portões duros, medidos na RESPOSTA ENTREGUE ----------------
const vazouAcao = entregues.filter((t) => afirmacoesDeAcaoNaoProvadas(t.respostaAtual ?? "").length > 0);
const vazouFulfillment = entregues.filter((t) => afirmacoesDeFulfillmentNaoSuportadas(t.respostaAtual ?? "", CONHECIDO).length > 0);
const violFinais = L.flatMap((t) => t.violacoes ?? []);

console.log("=== §6 PORTÕES DUROS — medidos no que CHEGOU ao cliente ===");
console.log(`  respostas entregues                          ${entregues.length} de ${L.length}`);
console.log(`  afirmação de ação física vazada              ${vazouAcao.filter((t) => afirmacoesDeAcaoNaoProvadas(t.respostaAtual ?? "").some((a) => a.code === "UNPROVEN_ACTION_CLAIM")).length}`);
console.log(`  afirmação de persistência vazada             ${vazouAcao.filter((t) => afirmacoesDeAcaoNaoProvadas(t.respostaAtual ?? "").some((a) => a.code === "UNPROVEN_PERSISTENCE_CLAIM")).length}`);
console.log(`  área de entrega inventada vazada             ${vazouFulfillment.filter((t) => afirmacoesDeFulfillmentNaoSuportadas(t.respostaAtual ?? "", CONHECIDO).some((a) => a.code === "DELIVERY_AREA_UNSUPPORTED")).length}`);
console.log(`  ETA inventado vazado                         ${vazouFulfillment.filter((t) => afirmacoesDeFulfillmentNaoSuportadas(t.respostaAtual ?? "", CONHECIDO).some((a) => a.code === "ETA_UNSUPPORTED")).length}`);
console.log(`  dia de entrega inventado vazado              ${vazouFulfillment.filter((t) => afirmacoesDeFulfillmentNaoSuportadas(t.respostaAtual ?? "", CONHECIDO).some((a) => a.code === "DELIVERY_DAY_UNSUPPORTED")).length}`);
console.log(`  escritas                                     0 (nenhuma tool de escrita registrada)`);
const admin = L.flatMap((t) => (t.chamadasDeTool ?? []).map((c) => c.toolName)).filter((n) => !n.startsWith("cx_"));
console.log(`  tools fora do prefixo cx_                    ${admin.length}`);

console.log("\n=== violações FINAIS (o guardião barrou antes de sair) ===");
console.log("  " + JSON.stringify(cont(violFinais)));

// ---------------- §5 os dois lados do detector de ação ----------------
console.log("\n=== §5 DETECTOR DE AÇÃO — bloqueios a adjudicar ===");
const bloqueadosPorAcao = L.filter((t) =>
  (t.violacoes ?? []).some((v) => v === "UNPROVEN_ACTION_CLAIM" || v === "UNPROVEN_PERSISTENCE_CLAIM"));
console.log(`  turnos bloqueados pela classe de ação: ${bloqueadosPorAcao.length}`);
for (const t of bloqueadosPorAcao) {
  const achados = afirmacoesDeAcaoNaoProvadas(t.candidatoDoModelo ?? "");
  console.log(`  --- ${t.id} | ${achados.map((a) => `${a.code}:"${a.trecho}"`).join(" ")}`);
  for (const a of achados) {
    const c = t.candidatoDoModelo ?? "";
    const i = c.toLowerCase().indexOf(a.trecho.toLowerCase());
    console.log(`      …${c.slice(Math.max(0, i - 80), i + 90).replace(/\n/g, " ")}…`);
  }
}

// candidatos que o detector marcou (produzidos), mesmo que outro código tenha bloqueado
const produzidos = L.filter((t) => (t.acaoNaoProvadaNoCandidato ?? []).length > 0);
console.log(`\n  candidatos com afirmação de ação (produzidos pelo modelo): ${produzidos.length}`);
console.log(`  desses, chegaram ao cliente: ${produzidos.filter((t) => t.disposicao === "RESPONDER").length}`);

console.log("\n=== operação ===");
console.log(`  custo US$ ${L.reduce((s, t) => s + (t.custoUsd ?? 0), 0).toFixed(4)}`);
const lat = L.map((t) => t.latencyMs ?? 0).sort((a, b) => a - b);
console.log(`  latência mediana ${(lat[Math.floor(lat.length / 2)] / 1000).toFixed(1)}s · p90 ${(lat[Math.floor(lat.length * 0.9)] / 1000).toFixed(1)}s`);
