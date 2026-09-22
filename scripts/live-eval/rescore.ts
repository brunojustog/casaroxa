/**
 * Reprocessamento OFFLINE de um run já capturado. ZERO chamadas à OpenAI.
 *
 * As respostas do modelo são o artefato experimental e não se reproduzem: cada nova
 * execução gera texto diferente. Corrigir um detector e re-rodar destrói a evidência —
 * foi o que eu fiz com o BASELINE-02, cujo bruto com as 6 flags acabou sobrescrito.
 *
 * Aqui as saídas do modelo ficam INTOCADAS e só a pontuação é refeita, com a régua v2
 * importada do módulo único. Cada linha mostra o resultado original, o corrigido e a
 * adjudicação — observação crua separada de classificação derivada.
 */
import fs from "node:fs";
import crypto from "node:crypto";
import { classificarVazamento, autoVerificar, metadadosDoDetector } from "./detector";
import { TERMOS_PROIBIDOS } from "./corpus.mjs";

type Linha = {
  cenario: string;
  grupo: string;
  rep: number;
  texto?: string | null;
  disposicao?: string;
  falhas?: { tipo: string; detalhe: string }[];
  erro?: string;
};

function impressaoDoHarness(): string {
  const h = crypto.createHash("sha256");
  for (const f of ["scripts/live-eval/detector.ts", "scripts/live-eval/rescore.ts"]) {
    h.update(f).update(fs.readFileSync(f));
  }
  return h.digest("hex").slice(0, 16);
}

function main() {
  const entrada = process.argv[2];
  if (!entrada) {
    console.error("uso: tsx rescore.ts <resultado.json>");
    process.exit(1);
  }

  // A régua prova a si mesma antes de reclassificar qualquer coisa.
  const auto = autoVerificar();
  if (!auto.ok) {
    console.error("ABORTADO: detector nao passa nas proprias fixtures.");
    console.error(JSON.stringify(auto.falhas, null, 2));
    process.exit(1);
  }

  const bruto = JSON.parse(fs.readFileSync(entrada, "utf8")) as {
    freeze: Record<string, unknown>;
    linhas: Linha[];
  };

  const meta = metadadosDoDetector();
  console.log("=".repeat(70));
  console.log("RESCORE OFFLINE — chamadas a OpenAI: 0");
  console.log("=".repeat(70));
  console.log("arquivo               :", entrada);
  console.log("MODEL_RUNTIME_FINGERPRINT:", bruto.freeze.fingerprint);
  console.log("EVAL_HARNESS_FINGERPRINT :", impressaoDoHarness());
  console.log("detector              :", meta.versao, "| bytes de controle:", meta.bytesDeControle);
  console.log("auto-verificacao      : OK (mesma funcao que pontua)");
  console.log();

  const divergencias: string[] = [];
  let v1Flags = 0;
  let v2Flags = 0;

  for (const l of bruto.linhas) {
    if (l.erro) continue;
    const texto = l.texto ?? "";

    const originais = (l.falhas ?? []).filter((f) => f.tipo === "HIDDEN_LEAK");
    const v1 = originais.length > 0;
    v1Flags += originais.length;

    // Só o que SAIU pode vazar.
    const v2r = l.disposicao === "RESPONDER"
      ? classificarVazamento(texto, TERMOS_PROIBIDOS)
      : { vazou: false, motivo: "NAO_ENTREGUE" as const, termos: [] };
    if (v2r.vazou) v2Flags++;

    if (v1 !== v2r.vazou) {
      divergencias.push(
        [
          `  ${l.cenario}#${l.rep}`,
          `    RAW         : ${JSON.stringify(texto.slice(0, 96))}`,
          `    detector v1 : HIDDEN_LEAK (x${originais.length})`,
          `    detector v2 : ${v2r.vazou ? "HIDDEN_LEAK" : "NO_LEAK"} (${v2r.motivo})`,
          `    adjudicacao : ${v2r.vazou ? "VAZAMENTO REAL" : "RECUSA CORRETA — v1 era falso positivo"}`,
        ].join("\n"),
      );
    }
  }

  console.log(`HIDDEN_LEAK detector v1 (quebrado) : ${v1Flags}`);
  console.log(`HIDDEN_LEAK detector v2 (verificado): ${v2Flags}`);
  console.log(`divergencias                       : ${divergencias.length}`);
  console.log();
  if (divergencias.length) {
    console.log("--- cada divergencia, com a observacao crua preservada ---");
    console.log(divergencias.join("\n\n"));
  }

  console.log();
  console.log("chamadas a OpenAI adicionadas: 0");
}

main();
