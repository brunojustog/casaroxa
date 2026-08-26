/**
 * LOTE 2.1 · item 1 — IP real / trust proxy (adversarial).
 *
 * A app roda atrás do Traefik (rede `edge`) e SÓ é alcançável por ele. O Traefik
 * ANEXA o IP que viu (cliente real) ao final do X-Forwarded-For. Logo o IP real
 * é a `TRUSTED_PROXY_HOPS`-ésima entrada a partir da DIREITA (default 1). Um
 * cliente externo pode forjar entradas à ESQUERDA (ou X-Real-Ip), mas isso NÃO
 * altera o IP derivado → não escapa do rate-limit.
 *
 * Auditoria documentada em docs/audit-2026/17-LOTE2.1-HARDENING.md.
 */
import { describe, it, expect } from "vitest";
import { ipFromRequest } from "@/server/services/rate-limit.service";

function reqWith(xff?: string, xreal?: string): Request {
  const h = new Headers();
  if (xff !== undefined) h.set("x-forwarded-for", xff);
  if (xreal !== undefined) h.set("x-real-ip", xreal);
  return new Request("http://localhost/x", { headers: h });
}

describe("IP spoofing / trust proxy", () => {
  it("usa a entrada ANEXADA pelo proxy (direita), ignorando o XFF forjado à esquerda", () => {
    // Traefik anexa 203.0.113.5 (real); cliente forjou 6.6.6.6 à esquerda.
    expect(ipFromRequest(reqWith("6.6.6.6, 203.0.113.5"))).toBe("203.0.113.5");
  });

  it("mudar SÓ o prefixo forjado NÃO muda o IP derivado (não escapa do rate-limit)", () => {
    const a = ipFromRequest(reqWith("1.1.1.1, 203.0.113.5"));
    const b = ipFromRequest(reqWith("2.2.2.2, 203.0.113.5"));
    const c = ipFromRequest(reqWith("9.9.9.9, 8.8.8.8, 203.0.113.5"));
    expect(a).toBe("203.0.113.5");
    expect(b).toBe("203.0.113.5");
    expect(c).toBe("203.0.113.5");
    expect(new Set([a, b, c]).size).toBe(1); // mesma chave sempre
  });

  it("X-Real-Ip forjado é ignorado quando há XFF do proxy", () => {
    expect(ipFromRequest(reqWith("203.0.113.5", "6.6.6.6"))).toBe("203.0.113.5");
  });

  it("cliente sem XFF: o proxy anexa 1 entrada e ela é usada", () => {
    expect(ipFromRequest(reqWith("203.0.113.5"))).toBe("203.0.113.5");
  });

  it("respeita TRUSTED_PROXY_HOPS para cadeia de proxies", () => {
    const old = process.env.TRUSTED_PROXY_HOPS;
    process.env.TRUSTED_PROXY_HOPS = "2";
    // forjado, cliente-real, proxy-interno → com 2 hops confiáveis, real = penúltimo.
    expect(ipFromRequest(reqWith("6.6.6.6, 203.0.113.5, 10.0.0.9"))).toBe(
      "203.0.113.5",
    );
    if (old === undefined) delete process.env.TRUSTED_PROXY_HOPS;
    else process.env.TRUSTED_PROXY_HOPS = old;
  });
});
