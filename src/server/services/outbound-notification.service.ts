/**
 * OPS/EXT-02 — Outbox durável de notificações outbound (WhatsApp).
 *
 * Fluxo:
 *   1. `enqueueOutbound(tx, …)` cria a INTENÇÃO na MESMA transação do claim de negócio
 *      (READY/REJECTED no OrderRequest; LOYALTY_REDEEM na conclusão da venda). O UNIQUE
 *      de negócio garante 1 intenção por evento mesmo sob concorrência/retry.
 *   2. `dispatchOutbound()` (worker via cron) recupera stale, reivindica PENDING→CLAIMED
 *      (idiom do projeto: updateMany WHERE id+status + count===1), marca SENDING (commit
 *      ANTES do provider), chama o provider, e persiste o desfecho.
 *
 * Máquina de estados: PENDING → CLAIMED → SENDING → SENT | FAILED | NEEDS_REVIEW | SKIPPED.
 * NÃO promete exactly-once (wuzapi sem idempotency/consulta). Ambiguidade → NEEDS_REVIEW,
 * nunca auto-retry cego.
 */
import { Prisma, WhatsAppEvent } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sendText, type SendTextInput } from "./whatsapp.service";

type Tx = Prisma.TransactionClient;

export const OUTBOUND_PURPOSE = {
  ORDER_REQUEST_READY: "ORDER_REQUEST_READY",
  ORDER_REQUEST_REJECTED: "ORDER_REQUEST_REJECTED",
  LOYALTY_REDEEM: "LOYALTY_REDEEM",
  LOYALTY_REVERSAL: "LOYALTY_REVERSAL", // DATA-019: aviso de estorno de pontos por cancelamento
  // B2.5 (doc 98): "pronto" de VENDA PURA (Sale sem OrderRequest) migrado de sendText
  // direto → outbox durável. `purpose` é coluna String → sem schema/migration.
  SALE_READY: "SALE_READY",
} as const;
export type OutboundPurpose = (typeof OUTBOUND_PURPOSE)[keyof typeof OUTBOUND_PURPOSE];

// Recovery: um CLAIMED "pendurado" sem ter chegado a SENDING é seguro devolver à fila;
// um SENDING pendurado é ambíguo (I/O pode ter iniciado) → NEEDS_REVIEW.
const CLAIMED_STALE_MS = 2 * 60 * 1000;
const SENDING_STALE_MS = 2 * 60 * 1000;

function purposeToEvent(purpose: string): WhatsAppEvent {
  switch (purpose) {
    case OUTBOUND_PURPOSE.ORDER_REQUEST_READY: return "ORDER_REQUEST_READY";
    case OUTBOUND_PURPOSE.ORDER_REQUEST_REJECTED: return "ORDER_REQUEST_REJECTED";
    case OUTBOUND_PURPOSE.LOYALTY_REDEEM: return "LOYALTY_REDEEM";
    case OUTBOUND_PURPOSE.LOYALTY_REVERSAL: return "LOYALTY_REVERSAL";
    case OUTBOUND_PURPOSE.SALE_READY: return "ORDER_READY"; // mesmo evento de log da venda pura
    default: return "MANUAL";
  }
}
function purposeToToggle(purpose: string): NonNullable<SendTextInput["toggleField"]> | undefined {
  switch (purpose) {
    case OUTBOUND_PURPOSE.ORDER_REQUEST_READY: return "whatsappNotifyOrderRequestReady";
    case OUTBOUND_PURPOSE.ORDER_REQUEST_REJECTED: return "whatsappNotifyOrderRequestRejected";
    case OUTBOUND_PURPOSE.LOYALTY_REDEEM: return "whatsappNotifyLoyaltyRedeem";
    // DATA-019: reversão reusa o toggle de fidelidade (mesma família de aviso) — sem coluna nova.
    case OUTBOUND_PURPOSE.LOYALTY_REVERSAL: return "whatsappNotifyLoyaltyRedeem";
    case OUTBOUND_PURPOSE.SALE_READY: return "whatsappNotifyReady"; // mesmo toggle da venda pura
    default: return undefined;
  }
}

/**
 * Cria a intenção durável DENTRO da transação de negócio. Idempotente: o UNIQUE
 * (channel,purpose,aggregateType,aggregateId) + `createMany skipDuplicates`
 * (ON CONFLICT DO NOTHING) garante exatamente 1 intenção por evento — retry/concorrência
 * não duplica e NÃO envenena a transação (ao contrário de create→catch P2002).
 */
export async function enqueueOutbound(
  tx: Tx,
  input: {
    purpose: OutboundPurpose;
    aggregateType: string;
    aggregateId: string;
    recipient: string;
    message: string;
  },
): Promise<void> {
  await tx.outboundNotification.createMany({
    data: [{
      channel: "WHATSAPP",
      purpose: input.purpose,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      recipient: input.recipient,
      message: input.message,
    }],
    skipDuplicates: true,
  });
}

/**
 * Recovery de estados pendurados (rodado no início de cada ciclo do worker):
 *   - CLAIMED antigo SEM sendStartedAt → PENDING (seguro: provider não foi chamado).
 *   - SENDING antigo → NEEDS_REVIEW (ambíguo: I/O pode ter iniciado; wuzapi sem consulta).
 */
export async function recoverStaleOutbound(now: Date = new Date()): Promise<{ requeued: number; needsReview: number }> {
  const claimedCutoff = new Date(now.getTime() - CLAIMED_STALE_MS);
  const sendingCutoff = new Date(now.getTime() - SENDING_STALE_MS);
  const requeued = await prisma.outboundNotification.updateMany({
    where: { status: "CLAIMED", sendStartedAt: null, claimedAt: { lt: claimedCutoff } },
    data: { status: "PENDING", claimedAt: null },
  });
  const needsReview = await prisma.outboundNotification.updateMany({
    where: { status: "SENDING", sendStartedAt: { lt: sendingCutoff } },
    data: { status: "NEEDS_REVIEW", lastErrorClass: "STALE_SENDING", lastErrorMessage: "SENDING pendurado — provider pode ter sido chamado (ambíguo)." },
  });
  return { requeued: requeued.count, needsReview: needsReview.count };
}

/**
 * Reivindica e processa UMA intenção pelo id. Claim atômico PENDING→CLAIMED (count===1):
 * dois workers → só um vence. Depois marca SENDING (commit antes do provider), chama o
 * provider e classifica o desfecho. Retorna true se este worker processou.
 */
async function claimAndProcessOne(id: string, now: Date): Promise<boolean> {
  const claim = await prisma.outboundNotification.updateMany({
    where: { id, status: "PENDING", nextAttemptAt: { lte: now } },
    data: { status: "CLAIMED", claimedAt: new Date(), attempts: { increment: 1 } },
  });
  if (claim.count === 0) return false; // outro worker reivindicou / não elegível

  // CLAIMED→SENDING: persiste (commit implícito por ser statement autônomo) ANTES do I/O.
  await prisma.outboundNotification.update({
    where: { id },
    data: { status: "SENDING", sendStartedAt: new Date() },
  });
  const n = await prisma.outboundNotification.findUniqueOrThrow({ where: { id } });

  let result: Awaited<ReturnType<typeof sendText>>;
  try {
    result = await sendText({
      phone: n.recipient,
      message: n.message,
      event: purposeToEvent(n.purpose),
      toggleField: purposeToToggle(n.purpose),
    });
  } catch (e) {
    // Exceção fora do sendText (raro — sendText não lança) → ambíguo.
    await prisma.outboundNotification.update({
      where: { id },
      data: { status: "NEEDS_REVIEW", lastErrorClass: "THROWN", lastErrorMessage: (e instanceof Error ? e.message : String(e)).slice(0, 500) },
    });
    return true;
  }

  if (result.status === "SENT") {
    await prisma.outboundNotification.update({
      where: { id },
      data: { status: "SENT", sentAt: new Date(), providerMessageId: result.externalId ?? null },
    });
  } else if (result.status === "SKIPPED") {
    await prisma.outboundNotification.update({
      where: { id },
      data: { status: "SKIPPED", lastErrorClass: "SKIPPED", lastErrorMessage: result.reason.slice(0, 500) },
    });
  } else {
    // FAILED — distingue pelo failureKind: definitivo → FAILED; ambíguo → NEEDS_REVIEW.
    const ambiguous = result.failureKind === "ambiguous";
    await prisma.outboundNotification.update({
      where: { id },
      data: {
        status: ambiguous ? "NEEDS_REVIEW" : "FAILED",
        lastErrorClass: ambiguous ? "AMBIGUOUS" : "DEFINITIVE",
        lastErrorMessage: result.error.slice(0, 500),
        ...(ambiguous ? {} : { sentAt: null }),
      },
    });
  }
  return true;
}

/**
 * Worker do outbox (chamado pelo cron). Recupera stale, depois reivindica e processa
 * até `limit` intenções PENDING elegíveis. Idempotente e seguro sob múltiplos workers.
 */
export async function dispatchOutbound(opts: { limit?: number; now?: Date } = {}): Promise<{
  requeued: number; needsReview: number; processed: number; skippedClaim: number;
}> {
  const now = opts.now ?? new Date();
  const limit = opts.limit ?? 50;
  const rec = await recoverStaleOutbound(now);
  const candidates = await prisma.outboundNotification.findMany({
    where: { status: "PENDING", nextAttemptAt: { lte: now } },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true },
  });
  let processed = 0, skippedClaim = 0;
  for (const c of candidates) {
    const ok = await claimAndProcessOne(c.id, now);
    if (ok) processed++; else skippedClaim++;
  }
  return { ...rec, processed, skippedClaim };
}

/** Observabilidade mínima (runbook/queries). NÃO expõe telefone/texto. */
export async function getOutboundStats(): Promise<{
  byStatus: Record<string, number>;
  oldestPendingAgeSec: number | null;
  oldestSendingAgeSec: number | null;
  needsReview: number;
}> {
  const grouped = await prisma.outboundNotification.groupBy({ by: ["status"], _count: { _all: true } });
  const byStatus: Record<string, number> = {};
  for (const g of grouped) byStatus[g.status] = g._count._all;
  const oldestPending = await prisma.outboundNotification.findFirst({ where: { status: "PENDING" }, orderBy: { createdAt: "asc" }, select: { createdAt: true } });
  const oldestSending = await prisma.outboundNotification.findFirst({ where: { status: "SENDING" }, orderBy: { sendStartedAt: "asc" }, select: { sendStartedAt: true } });
  const now = Date.now();
  return {
    byStatus,
    oldestPendingAgeSec: oldestPending ? Math.round((now - oldestPending.createdAt.getTime()) / 1000) : null,
    oldestSendingAgeSec: oldestSending?.sendStartedAt ? Math.round((now - oldestSending.sendStartedAt.getTime()) / 1000) : null,
    needsReview: byStatus["NEEDS_REVIEW"] ?? 0,
  };
}
