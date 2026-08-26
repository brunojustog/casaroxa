/**
 * Cron da fila de aprovações IA:
 *  - marca PENDING vencidas (TTL curto) como EXPIRED;
 *  - marca EXECUTING travadas (processo caiu pós-claim) como NEEDS_REVIEW
 *    (sem reexecução automática — AI-02 3.1).
 * Rodar com frequência (ex.: a cada 1-5 min, dado o TTL de 10 min).
 */
import { NextResponse } from "next/server";
import {
  expirePendingActions,
  sweepStuckExecuting,
} from "@/server/services/ai-action.service";
import { sweepStuckWaEvents, cleanupWaWebhookEvents } from "@/server/ai/wa-webhook.service";

export async function POST(req: Request) {
  const expected = process.env.CRON_TOKEN?.trim();
  if (!expected) {
    return NextResponse.json(
      { ok: false, error: "CRON_TOKEN não configurado." },
      { status: 503 },
    );
  }
  const url = new URL(req.url);
  const received =
    req.headers.get("x-cron-token") ?? url.searchParams.get("token");
  if (received !== expected) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized." },
      { status: 401 },
    );
  }
  try {
    const expired = await expirePendingActions();
    const stuck = await sweepStuckExecuting();
    const waStuck = await sweepStuckWaEvents();
    const waCleanup = await cleanupWaWebhookEvents();
    return NextResponse.json({
      ok: true,
      ...expired,
      ...stuck,
      waStuckFlagged: waStuck.flagged,
      waEventsDeleted: waCleanup.deleted,
    });
  } catch (e) {
    console.error("[cron/expire-ai-actions]", e);
    return NextResponse.json(
      { ok: false, error: "Erro inesperado." },
      { status: 500 },
    );
  }
}

export async function GET(req: Request) {
  return POST(req);
}
