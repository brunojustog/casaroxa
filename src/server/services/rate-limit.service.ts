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

  // GARANTIA ATÔMICA (item 2 do LOTE 2.1): sob concorrência, um `count` seguido
  // de `insert` sofre corrida (vários leem count<limit e todos inserem). Aqui,
  // um advisory lock transacional POR CHAVE serializa os concorrentes da MESMA
  // (scope,key); chaves distintas não se bloqueiam. Assim, no máximo `limit`
  // passam, mesmo com N requests simultâneos.
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${opts.scope}|${opts.key}`}, 0))`;

    const recent = await tx.rateLimitHit.findMany({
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

    await tx.rateLimitHit.create({
      data: { scope: opts.scope, key: opts.key },
    });
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: opts.limit - recent.length - 1,
    };
  });
}

/** Zera as tentativas de um `(scope, key)` — ex.: após sucesso legítimo. */
export async function clearRateLimit(scope: string, key: string): Promise<void> {
  await prisma.rateLimitHit.deleteMany({ where: { scope, key } });
}

/**
 * TTL/limpeza IDEMPOTENTE da RateLimitHit (item 4 do LOTE 2.1). Remove hits mais
 * antigos que a retenção. Default 24h — bem acima de TODAS as janelas atuais
 * (login 15min, OTP 10min, pay-card 10min), então nunca apaga um hit ainda
 * relevante. Usa o índice `createdAt`. Roda como CRON SEPARADO: NÃO está no
 * caminho de login/pagamento, então uma falha aqui não bloqueia autenticação
 * nem cobrança. Rodar de novo apenas apaga o que restou (idempotente).
 */
export async function cleanupRateLimitHits(retentionHours = 24): Promise<number> {
  const cutoff = new Date(Date.now() - retentionHours * 3600 * 1000);
  const res = await prisma.rateLimitHit.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  return res.count;
}

/**
 * Extrai o IP REAL do cliente de forma resistente a spoofing.
 *
 * A app só é alcançável através do proxy reverso (Traefik) — toda conexão chega
 * do Traefik, que ANEXA o IP que ele viu (o cliente real) ao final do
 * `X-Forwarded-For`. Entradas à ESQUERDA do XFF são controláveis pelo cliente e
 * NÃO podem ser confiadas. Portanto o IP real é a `TRUSTED_PROXY_HOPS`-ésima
 * entrada a partir da DIREITA (default 1 = só o Traefik). Assim, um cliente que
 * forja `X-Forwarded-For: 6.6.6.6` não muda a chave de rate-limit — o Traefik
 * anexa o IP real depois, e é esse que usamos.
 *
 * `X-Real-Ip` (setado pelo proxy) é fallback apenas quando não há XFF.
 */
export function ipFromRequest(req: Request): string {
  const hops = Math.max(1, Number(process.env.TRUSTED_PROXY_HOPS ?? "1") || 1);
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      // Conta `hops` a partir da direita. Se a cadeia for menor que hops
      // (ex.: cliente não mandou XFF e só o proxy anexou 1), pega a 1ª.
      const idx = Math.max(0, parts.length - hops);
      const ip = parts[idx];
      if (ip) return ip;
    }
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}
