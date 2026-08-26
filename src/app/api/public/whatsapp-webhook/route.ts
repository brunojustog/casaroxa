/**
 * POST /api/public/whatsapp-webhook
 *
 * Wrapper fino: lê o RAW BODY (necessário para o HMAC), repassa headers/token e
 * delega toda a lógica para `processWaWebhook` (auth → parse → claim/dedup →
 * rate-limit → Anthropic → WhatsApp). Ver AI-03 (`25`/`26`-LOTE3B).
 */
import { NextResponse } from "next/server";
import { processWaWebhook } from "@/server/ai/wa-webhook.service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  const rawBody = await request.text();
  const url = new URL(request.url);
  const hmacHeader = (process.env.WA_WEBHOOK_HMAC_HEADER ?? "x-hmac-signature").toLowerCase();

  const result = await processWaWebhook({
    rawBody,
    headerToken: request.headers.get("x-webhook-token"),
    hmacSignature: request.headers.get(hmacHeader),
    queryToken: url.searchParams.get("token"),
  });

  return NextResponse.json(result.body, { status: result.httpStatus });
}
