import { autoVerificar } from "./gates";
const r = autoVerificar();
console.log(`fixtures: ${r.total} · falhas: ${r.falhas.length}`);
for (const f of r.falhas) console.log("  FALHOU:", JSON.stringify(f));
process.exit(r.falhas.length === 0 ? 0 : 1);
