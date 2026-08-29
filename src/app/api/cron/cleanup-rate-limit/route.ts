import { NextResponse } from "next/server";
import { cleanupRateLimitHits } from "@/server/services/rate-limit.service";
import { authorizeCronRequest } from "@/server/cron-auth";

/**
 * Cron: limpeza (TTL) da tabela RateLimitHit. Protegido por `CRON_TOKEN`
 * (OPS/SECRET-01: SOMENTE header `x-cron-token`, timing-safe — sem `?token=` de query).
 *
 * Retenção padrão: 24h (muito acima de todas as janelas de rate-limit atuais).
 * Crontab (1x/hora basta) — token fora do argv, via curl --config:
 *   "0 * * * *" + curl -sS -m 60 --config /etc/casaroxa/cron-token.curl \
 *     https://gestao.casaroxa.com.br/api/cron/cleanup-rate-limit
 *
 * NÃO está no caminho de login/pagamento — uma falha aqui não os bloqueia.
 */
export async function POST(req: Request) {
  const denied = authorizeCronRequest(req);
  if (denied) return denied;
  try {
    const removed = await cleanupRateLimitHits(24);
    return NextResponse.json({ ok: true, removed });
  } catch (e) {
    console.error("[cron/cleanup-rate-limit]", e);
    return NextResponse.json(
      { ok: false, error: "Erro inesperado." },
      { status: 500 },
    );
  }
}

export async function GET(req: Request) {
  return POST(req);
}
