import { NextResponse } from "next/server";
import { cleanupRateLimitHits } from "@/server/services/rate-limit.service";

/**
 * Cron: limpeza (TTL) da tabela RateLimitHit. Protegido por `CRON_TOKEN`
 * (header `x-cron-token` ou query `?token=`, mesmo padrão dos demais crons).
 *
 * Retenção padrão: 24h (muito acima de todas as janelas de rate-limit atuais).
 * Sugestão de crontab (1x/hora basta):
 *   "0 * * * *" + curl -s -H "x-cron-token: $TOKEN" \
 *     https://gestao.casaroxa.com.br/api/cron/cleanup-rate-limit
 *
 * NÃO está no caminho de login/pagamento — uma falha aqui não os bloqueia.
 */
export async function POST(req: Request) {
  const expected = process.env.CRON_TOKEN?.trim();
  if (!expected) {
    return NextResponse.json(
      { ok: false, error: "CRON_TOKEN não configurado no servidor." },
      { status: 503 },
    );
  }
  const url = new URL(req.url);
  const received =
    req.headers.get("x-cron-token") ?? url.searchParams.get("token");
  if (received !== expected) {
    return NextResponse.json({ ok: false, error: "Unauthorized." }, { status: 401 });
  }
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
