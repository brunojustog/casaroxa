/**
 * PAY-09 (Opção A) — validação de `returnTo` para o fluxo de login OTP de
 * recuperação de link legado. Aceita SOMENTE path interno permitido; qualquer
 * coisa que possa virar redirect externo/scheme perigoso cai no fallback.
 *
 * Bloqueia: URLs absolutas (`https://evil.com`), protocol-relative (`//evil.com`,
 * `/\evil.com`), schemes (`javascript:`, `data:`), encoding malicioso
 * (`%2F%2Fevil.com`), backslashes e caracteres de controle. Usa allowlist de
 * prefixos internos conhecidos (defesa positiva, não só negativa).
 */
const ALLOWED_PREFIXES = ["/pedido/", "/encomenda/", "/meus-pedidos", "/cardapio", "/checkout/"];

function hasControlChar(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

export function safeReturnTo(raw: string | null | undefined, fallback = "/meus-pedidos"): string {
  if (!raw || typeof raw !== "string") return fallback;
  let v = raw.trim();
  // Um passo de decode pega %2F%2Fevil.com → //evil.com (duplo-encode sobra "%", rejeitado).
  try {
    v = decodeURIComponent(v);
  } catch {
    return fallback;
  }
  if (hasControlChar(v)) return fallback;
  if (v.includes("\\")) return fallback; // backslash (\/\/evil.com, /\evil.com)
  if (!v.startsWith("/")) return fallback; // precisa ser path absoluto interno
  if (v.startsWith("//")) return fallback; // protocol-relative
  if (/^\/\s*[a-z][a-z0-9+.-]*:/i.test(v)) return fallback; // scheme logo após a barra
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return fallback; // scheme (defensivo)
  // allowlist positiva de destinos internos conhecidos
  if (!ALLOWED_PREFIXES.some((p) => v === p || v.startsWith(p))) return fallback;
  return v;
}
