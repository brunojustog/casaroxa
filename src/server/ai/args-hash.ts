/**
 * AI-02 — hash canônico determinístico dos argumentos de uma tool.
 *
 * Usado pelo protocolo de aprovação em duas etapas para vincular uma
 * `AiActionApproval` aos argumentos EXATOS propostos. Na execução, o servidor
 * recomputa o hash do payload armazenado e compara com o `argsHash` gravado:
 * qualquer adulteração dos argumentos depois da proposta → hash diferente → nega.
 *
 * Canonicalização: chaves de objeto ordenadas recursivamente (arrays preservam
 * ordem), depois `JSON.stringify`. Assim `{a:1,b:2}` e `{b:2,a:1}` geram o mesmo
 * hash, e `undefined` some (não faz parte do payload persistido).
 */
import { createHash } from "node:crypto";

export function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const obj = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    if (obj[key] === undefined) continue;
    out[key] = canonicalize(obj[key]);
  }
  return out;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function argsHash(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}
