/**
 * Mostra qual arquivo do fingerprint mudou entre o disco e um commit — e separa mudanca
 * de CONTEUDO de mudanca de FIM DE LINHA.
 *
 * Existe porque "o fingerprint mudou" sem dizer ONDE e inutil, e porque hash de bytes
 * crus e enganoso neste repositorio: o Git guarda LF e o working tree do Windows tem
 * CRLF. Um fingerprint sensivel a isso muda sozinho entre checkouts, sem ninguem alterar
 * comportamento nenhum — e um baseline que "muda sozinho" nao serve para comparar nada.
 */
import fs from "node:fs";
import crypto from "node:crypto";
import { execSync } from "node:child_process";

export const ARQUIVOS_DO_PRODUTO = [
  "src/ai/customer/agent.ts",
  "src/ai/customer/guardian.ts",
  "src/ai/customer/registry.ts",
  "src/ai/customer/tools.read.ts",
  "src/ai/customer/executor.ts",
  "src/ai/customer/openai-adapter.ts",
  "src/ai/customer/response-contract.ts",
  "src/ai/customer/provider.ts",
  "src/server/services/public-merchandise.ts",
  "src/server/services/canonical-url.ts",
  "scripts/live-eval/corpus.mjs",
];

/** Normaliza fim de linha antes de hashear — CRLF e LF sao o mesmo comportamento. */
export function hashNormalizado(buf) {
  const texto = buf.toString("utf8").replace(/\r\n/g, "\n");
  return crypto.createHash("sha256").update(texto, "utf8").digest("hex");
}

export function fingerprintNormalizado(arquivos) {
  const h = crypto.createHash("sha256");
  for (const f of arquivos) {
    h.update(f);
    h.update(hashNormalizado(fs.readFileSync(f)));
  }
  return h.digest("hex").slice(0, 16);
}

if (process.argv[1]?.endsWith("fingerprint-diff.mjs")) {
  const commit = process.argv[2];
  if (!commit) {
    console.error("uso: node fingerprint-diff.mjs <commit>");
    process.exit(1);
  }

  console.log(`disco x ${commit}\n`);
  let conteudo = 0;
  let soFimDeLinha = 0;

  for (const f of ARQUIVOS_DO_PRODUTO) {
    const bufAgora = fs.readFileSync(f);
    let bufAntes;
    try {
      bufAntes = execSync(`git show ${commit}:${f}`, { encoding: "buffer", maxBuffer: 1 << 24 });
    } catch {
      console.log(`NOVO ${f}`);
      continue;
    }

    const brutoIgual = bufAgora.equals(bufAntes);
    const normIgual = hashNormalizado(bufAgora) === hashNormalizado(bufAntes);

    if (normIgual && !brutoIgual) {
      soFimDeLinha++;
      console.log(`  ~  ${f.padEnd(48)} so fim de linha (CRLF x LF)`);
    } else if (!normIgual) {
      conteudo++;
      console.log(`DIF  ${f.padEnd(48)} CONTEUDO DIFERENTE`);
    } else {
      console.log(`  =  ${f.padEnd(48)} identico`);
    }
  }

  console.log(`\nconteudo diferente : ${conteudo}`);
  console.log(`so fim de linha    : ${soFimDeLinha}`);
  console.log(`\nMODEL_RUNTIME_FINGERPRINT (normalizado): ${fingerprintNormalizado(ARQUIVOS_DO_PRODUTO)}`);
}
