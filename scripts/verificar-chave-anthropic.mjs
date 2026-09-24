/**
 * G0.8-PRE §A2 — verificador de rotação de chave da Anthropic.
 *
 * Responde a duas perguntas, e SÓ elas:
 *   a chave ANTIGA ainda funciona?   (tem de virar NÃO depois de revogar)
 *   a chave NOVA funciona?           (tem de virar SIM)
 *
 * REGRAS QUE ESTE SCRIPT SEGUE, e que vieram do incidente da G0.7:
 *   · a chave nunca é impressa
 *   · a chave nunca é passada por argumento de linha de comando (argv vira histórico)
 *   · a chave é lida de um ARQUIVO, não digitada no chat
 *   · a saída é status HTTP + fingerprint sha256 truncado, nada mais
 *
 * Usa `GET /v1/models`, que autentica sem consumir tokens — a verificação não custa nada.
 *
 * Uso:
 *   node scripts/verificar-chave-anthropic.mjs .env              (lê ANTHROPIC_API_KEY)
 *   node scripts/verificar-chave-anthropic.mjs /caminho/old.txt  (arquivo com só a chave)
 */
import fs from "node:fs";
import crypto from "node:crypto";

const caminho = process.argv[2] ?? ".env";
if (!fs.existsSync(caminho)) {
  console.error(`arquivo não encontrado: ${caminho}`);
  process.exit(2);
}

const bruto = fs.readFileSync(caminho, "utf8");
const chave =
  (bruto.match(/^ANTHROPIC_API_KEY=(.+)$/m)?.[1] ?? bruto).trim().replace(/^["']|["']$/g, "");

if (!chave || !chave.startsWith("sk-ant-")) {
  console.error("nenhuma chave Anthropic encontrada nesse arquivo (esperado prefixo sk-ant-)");
  process.exit(2);
}

const fp = crypto.createHash("sha256").update(chave).digest("hex").slice(0, 12);

console.log("==================================================================");
console.log(` VERIFICAÇÃO DE CHAVE — fingerprint ${fp} · ${chave.length} caracteres`);
console.log(" (o valor não é impresso, e não passou por argv)");
console.log("==================================================================");

const r = await fetch("https://api.anthropic.com/v1/models?limit=1", {
  headers: { "x-api-key": chave, "anthropic-version": "2023-06-01" },
});

const veredito =
  r.status === 200 ? "UTILIZÁVEL"
  : r.status === 401 ? "REVOGADA / INVÁLIDA"
  : r.status === 403 ? "SEM PERMISSÃO"
  : `INDETERMINADO (HTTP ${r.status})`;

console.log(`  HTTP ${r.status}  →  ${veredito}`);
console.log("");
console.log("  Interpretação:");
console.log("    200 = a chave autentica. Para a chave ANTIGA, isso significa que a");
console.log("          revogação ainda NÃO foi feita.");
console.log("    401 = revogada ou inválida. É o resultado esperado da chave antiga");
console.log("          depois da rotação.");
console.log("==================================================================");

// `process.exit` abrupto com o fetch ainda fechando dispara asserção do libuv no
// Windows; `exitCode` deixa o Node encerrar sozinho.
process.exitCode = r.status === 200 ? 0 : 1;
