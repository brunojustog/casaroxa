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
import { authorizeCronRequest } from "@/server/cron-auth";

// OPS/SECRET-01: auth SOMENTE header `x-cron-token`, timing-safe (sem `?token=` de query).
// Crontab via curl --config (token fora do argv).
export async function POST(req: Request) {
  const denied = authorizeCronRequest(req);
  if (denied) return denied;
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
