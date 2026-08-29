/**
 * OPS/EXT-02 — worker do outbox de notificações outbound.
 * A cada ciclo: recupera estados pendurados (CLAIMED stale→PENDING, SENDING stale→
 * NEEDS_REVIEW) e reivindica/entrega intenções PENDING. Idempotente e seguro sob
 * múltiplos workers (claim atômico). Cadência sugerida: a cada 1 min.
 *
 * NÃO faz auto-retry destrutivo: FAILED (definitivo) e NEEDS_REVIEW (ambíguo) são
 * terminais; só PENDING e CLAIMED-recuperado são reprocessados.
 */
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { dispatchOutbound, getOutboundStats } from "@/server/services/outbound-notification.service";

function tokenOk(received: string | null, expected: string): boolean {
  if (!received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  const expected = process.env.CRON_TOKEN?.trim();
  if (!expected) {
    return NextResponse.json({ ok: false, error: "CRON_TOKEN não configurado." }, { status: 503 });
  }
  // OPS/EXT-02 micro-gate 15: SOMENTE header `x-cron-token`. Rota nova → não herdamos o
  // fallback `?token=` dos crons legados: token em query string vaza em access log/proxy/
  // histórico. A chamada do crontab usa `curl --config` (header em arquivo 600), fora do argv.
  const received = req.headers.get("x-cron-token");
  if (!tokenOk(received, expected)) {
    return NextResponse.json({ ok: false, error: "Unauthorized." }, { status: 401 });
  }
  try {
    const result = await dispatchOutbound({ limit: 100 });
    const stats = await getOutboundStats();
    // Sinaliza NEEDS_REVIEW no log (runbook: investigar sem auto-retry).
    if (stats.needsReview > 0) {
      console.warn(`[cron/dispatch-outbound] NEEDS_REVIEW=${stats.needsReview} — revisar manualmente (sem auto-retry).`);
    }
    return NextResponse.json({ ok: true, ...result, stats });
  } catch (e) {
    console.error("[cron/dispatch-outbound]", e);
    return NextResponse.json({ ok: false, error: "Erro inesperado." }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return POST(req);
}
