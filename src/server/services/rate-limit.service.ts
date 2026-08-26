import { prisma } from "@/lib/prisma";

/**
 * Anti-abuso persistente (AUTH-01 / PAY-02) — janela deslizante em Postgres
 * (sobrevive a restart, ao contrário de um contador em memória).
 *
 * Cada `check` conta as tentativas recentes de `(scope, key)` na janela; se
 * atingiu o limite, bloqueia (com `retryAfter`); senão registra a tentativa.
 * A chave DEVE incluir o IP + o alvo (email/telefone/saleId) para não permitir
 * DoS de um alvo legítimo a partir de outro IP.
 */
export type RateLimitResult = {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
};

export async function checkRateLimit(opts: {
  scope: string;
  key: string;
  limit: number;
  windowSeconds: number;
}): Promise<RateLimitResult> {
  const now = Date.now();
  const since = new Date(now - opts.windowSeconds * 1000);
  const recent = await prisma.rateLimitHit.findMany({
    where: { scope: opts.scope, key: opts.key, createdAt: { gte: since } },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });

  if (recent.length >= opts.limit) {
    const oldest = recent[0]?.createdAt.getTime() ?? now;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + opts.windowSeconds * 1000 - now) / 1000),
    );
    return { allowed: false, retryAfterSeconds, remaining: 0 };
  }

  await prisma.rateLimitHit.create({
    data: { scope: opts.scope, key: opts.key },
  });
  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: opts.limit - recent.length - 1,
  };
}

/** Zera as tentativas de um `(scope, key)` — ex.: após sucesso legítimo. */
export async function clearRateLimit(scope: string, key: string): Promise<void> {
  await prisma.rateLimitHit.deleteMany({ where: { scope, key } });
}

/** Extrai o IP do cliente do request (proxy-aware). */
export function ipFromRequest(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}
