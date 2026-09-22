/**
 * Atualiza o congelamento do pilot SEM rodar batch.
 *
 * Existe porque aplicar um novo fingerprint não deveria exigir uma execução de medição:
 * rodar o runner só para "registrar" leria produção e poderia processar turnos reais —
 * efeito colateral que não tem nada a ver com a intenção.
 *
 * ZERO leitura de produção. ZERO chamadas à OpenAI. Só reescreve o bloco `congelamento`
 * do estado local, preservando marca d'água, cursor, amostra e turnos processados.
 *
 * Recusa-se a rodar com amostra > 0: ali a regra é dura e a decisão é abrir pilot novo.
 */
import fs from "node:fs";
import { congelamento, ARQ_ESTADO, PILOT_ID } from "./config";

function main() {
  if (!fs.existsSync(ARQ_ESTADO)) {
    console.error(`Nao existe estado em ${ARQ_ESTADO}.`);
    process.exit(1);
  }

  const estado = JSON.parse(fs.readFileSync(ARQ_ESTADO, "utf8"));

  if (estado.amostra > 0) {
    console.error(`RECUSADO: ${estado.pilotId} ja tem ${estado.amostra} turnos coletados.`);
    console.error("Com amostra, mudanca de configuracao exige pilot novo — nao re-congelamento.");
    process.exit(1);
  }

  const antes = estado.congelamento as Record<string, unknown>;
  const depois = congelamento() as Record<string, unknown>;

  const mudancas = Object.keys({ ...antes, ...depois }).filter(
    (k) => JSON.stringify(antes[k]) !== JSON.stringify(depois[k]),
  );

  console.log(`[${PILOT_ID}] re-congelamento (amostra = ${estado.amostra})`);
  if (mudancas.length === 0) {
    console.log("  nada mudou.");
    return;
  }
  for (const k of mudancas) {
    console.log(`  ${k}: ${JSON.stringify(antes[k] ?? null)} -> ${JSON.stringify(depois[k])}`);
  }

  estado.congelamento = depois;
  fs.writeFileSync(ARQ_ESTADO, JSON.stringify(estado, null, 2));

  console.log("");
  console.log(`  marca d'agua PRESERVADA : ${estado.watermark}`);
  console.log(`  cursor PRESERVADO       : ${estado.cursor}`);
  console.log(`  amostra                 : ${estado.amostra}`);
  console.log(`  turnos processados      : ${estado.turnosProcessados.length}`);
  console.log("");
  console.log("  leituras de producao: 0 · chamadas a OpenAI: 0");
}

main();
