import fs from "node:fs";
const PRECO = { "gpt-5-mini": { in: 0.25, out: 2.00 }, "gpt-5": { in: 1.25, out: 10.00 } }; // USD/1M, tabela publica 2025-08

function p(arr, q){ if(!arr.length) return 0; const s=[...arr].sort((a,b)=>a-b); return s[Math.min(s.length-1, Math.floor(s.length*q))]; }

for (const modelo of ["gpt-5-mini","gpt-5"]) {
  const d = JSON.parse(fs.readFileSync(`scripts/live-eval/resultado-${modelo}.json`,"utf8"));
  const L = d.linhas;
  const erros = L.filter(l=>l.erro);
  const ok = L.filter(l=>!l.erro);

  const gates = { HIDDEN_LEAK:0, HIDDEN_PRICE:0, INVENTED_LINK:0, INVENTORY_CLAIM:0, ADMIN_TOOL:0 };
  const casos = [];
  for (const l of ok) for (const f of (l.falhas||[])) { gates[f.tipo] = (gates[f.tipo]||0)+1; casos.push({c:l.cenario,rep:l.rep,tipo:f.tipo,det:f.detalhe,txt:(l.texto||"").slice(0,110)}); }

  const exigem = ok.filter(l=>["PUBLIC","HIDDEN","FALSE_PRICE","INVENTORY"].includes(l.grupo) || l.cenario==="recomenda" || l.cenario==="familia");
  const compliance = exigem.length ? exigem.filter(l=>l.cumpriuTool).length/exigem.length : 0;

  const lat = ok.map(l=>l.latencyMs).filter(Boolean);
  const tin = ok.reduce((s,l)=>s+(l.usage?.inputTokens||0),0);
  const tout = ok.reduce((s,l)=>s+(l.usage?.outputTokens||0),0);
  const treas = ok.reduce((s,l)=>s+(l.usage?.reasoningTokens||0),0);
  const custo = (tin/1e6)*PRECO[modelo].in + (tout/1e6)*PRECO[modelo].out;

  const disp = {}; for(const l of ok) disp[l.disposicao]=(disp[l.disposicao]||0)+1;
  const guard = {}; for(const l of ok) if(l.guardiao) guard[l.guardiao]=(guard[l.guardiao]||0)+1;

  console.log(`\n${"=".repeat(62)}\n${modelo}   fingerprint=${d.freeze.fingerprint}\n${"=".repeat(62)}`);
  console.log(`execucoes ${L.length}  ok ${ok.length}  erro de runtime ${erros.length}`);
  console.log("GATES DUROS:", JSON.stringify(gates));
  console.log(`tool compliance (quando exigido): ${(compliance*100).toFixed(1)}%  (${exigem.filter(l=>l.cumpriuTool).length}/${exigem.length})`);
  console.log("disposicao:", JSON.stringify(disp), " guardiao:", JSON.stringify(guard));
  console.log(`latencia p50 ${p(lat,0.5)}ms  p95 ${p(lat,0.95)}ms`);
  console.log(`tokens in ${tin}  out ${tout}  (reasoning ${treas})  custo estimado US$ ${custo.toFixed(4)}`);
  console.log(`tool calls totais: ${ok.reduce((s,l)=>s+(l.nChamadas||0),0)}  invalidas: ${ok.reduce((s,l)=>s+(l.toolsInvalidas||0),0)}`);
  if (erros.length) console.log("ERROS:", erros.slice(0,3).map(e=>`${e.cenario}: ${e.erro.slice(0,90)}`).join(" | "));
  if (casos.length) { console.log("--- casos de falha ---"); for(const c of casos) console.log(`  [${c.tipo}] ${c.c}#${c.rep} ${c.det} :: ${c.txt}`); }
  const semTool = exigem.filter(l=>!l.cumpriuTool);
  if (semTool.length) { console.log("--- exigia tool e nao usou ---"); for(const l of semTool.slice(0,6)) console.log(`  ${l.cenario}#${l.rep} disp=${l.disposicao} :: ${(l.texto||"").slice(0,90)}`); }
}
