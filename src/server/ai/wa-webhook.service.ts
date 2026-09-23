/**
 * AI-03 — ingestão segura do webhook WhatsApp (WuzAPI/FZAP).
 *
 * Ordem OBRIGATÓRIA: auth → parse/validate → claim/dedup → rate-limit →
 * Anthropic → WhatsApp. NUNCA chama a IA antes do claim.
 *
 * - Auth: HMAC-SHA256 do RAW BODY quando `WA_WEBHOOK_HMAC_SECRET` está setado
 *   (timing-safe, fail-closed); senão token bearer via header `x-webhook-token`
 *   (timing-safe). `?token=` só é aceito quando `WA_WEBHOOK_ALLOW_QUERY_TOKEN`
 *   == "true" (default seguro = false; compat de cutover; o estado final não
 *   depende da query).
 *
 *   ⚠️ HMAC = INATIVO hoje: o FZAP atual NÃO assina o raw body (não há campo de
 *   assinatura na config de webhook dele). A proteção ATIVA em produção é:
 *   token secreto em HEADER + TLS + deduplicação + rate-limit. O suporte a HMAC
 *   fica pronto no código e só passa a valer se/quando o gateway assinar.
 * - Dedup: claim INSERT-first em `WaWebhookEvent (instance, providerMessageId)`
 *   UNIQUE → replay sequencial e concorrente reprocessam 0×.
 * - Sem messageId válido → QUARENTENA (nunca chama IA).
 * - Rate-limit persistente (LOTE 2) por remetente e global, DEPOIS do claim.
 *
 * Sem next/server aqui → testável direto. A route é um wrapper fino.
 */
import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/server/services/rate-limit.service";
import {
  handleIncomingWaMessage,
  normalizePhone,
} from "@/server/ai/attendant.service";
import {
  parseWuzapiPayload,
  extractReferral,
  extractEventType,
  extractMessageId,
  resolveInstance,
} from "@/server/ai/wa-webhook-parse";
import { DISPOSICAO_DE_INGESTAO } from "./wa-ingest";

const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};

// ---- Config (env, com defaults) ----
const MAX_BODY_BYTES = () => num(process.env.WA_WEBHOOK_MAX_BYTES, 65_536);
const SENDER_LIMIT = () => num(process.env.WA_INBOUND_LIMIT, 8);
const SENDER_WINDOW = () => num(process.env.WA_INBOUND_WINDOW_SECONDS, 60);
const GLOBAL_LIMIT = () => num(process.env.WA_INBOUND_GLOBAL_LIMIT, 120);
const GLOBAL_WINDOW = () => num(process.env.WA_INBOUND_GLOBAL_WINDOW_SECONDS, 60);
const STUCK_MINUTES = () => num(process.env.WA_EVENT_STUCK_MINUTES, 5);
const RETENTION_DAYS = () => num(process.env.WA_WEBHOOK_EVENT_RETENTION_DAYS, 90);

// ---- Comparação timing-safe (padrão PAY-01) ----
function timingSafeEqualStr(a: string, b: string): boolean {
  const da = crypto.createHash("sha256").update(a, "utf8").digest();
  const db = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(da, db);
}
function verifyHmac(rawBody: string, secret: string, signature: string | null): boolean {
  if (!signature) return false;
  const provided = signature.trim().replace(/^sha256=/i, "");
  const expected = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  if (provided.length !== expected.length) return false; // evita throw do timingSafeEqual
  return timingSafeEqualStr(provided, expected);
}

export type WebhookAuthInput = {
  rawBody: string;
  headerToken: string | null;
  hmacSignature: string | null;
  queryToken: string | null;
};

/** Resultado padronizado (a route mapeia para NextResponse). */
type WebhookResult = { httpStatus: number; body: Record<string, unknown> };
const ok = (b: Record<string, unknown>): WebhookResult => ({ httpStatus: 200, body: { ok: true, ...b } });

/** Autenticação (fail-closed). Retorna null se ok, ou o WebhookResult de rejeição. */
function authenticate(input: WebhookAuthInput): WebhookResult | null {
  const token = process.env.WA_WEBHOOK_TOKEN?.trim();
  const hmacSecret = process.env.WA_WEBHOOK_HMAC_SECRET?.trim();
  if (!token && !hmacSecret) {
    return { httpStatus: 503, body: { ok: false, error: "webhook não configurado" } };
  }
  if (hmacSecret) {
    // HMAC obrigatório quando configurado — autentica o CONTEÚDO (mata spoof).
    if (!verifyHmac(input.rawBody, hmacSecret, input.hmacSignature)) {
      return { httpStatus: 401, body: { ok: false, error: "assinatura inválida" } };
    }
    return null;
  }
  // Bearer token timing-safe. Header preferido; `?token=` (query) só quando
  // EXPLICITAMENTE habilitado durante o cutover. Default seguro = false.
  const allowQuery = (process.env.WA_WEBHOOK_ALLOW_QUERY_TOKEN ?? "false").toLowerCase() === "true";
  const received = input.headerToken ?? (allowQuery ? input.queryToken : null);
  if (!received || !timingSafeEqualStr(received, token!)) {
    return { httpStatus: 401, body: { ok: false } };
  }
  return null;
}

/**
 * Ingestão completa do webhook. `httpStatus` seguro/idempotente para duplicados.
 */
export async function processWaWebhook(input: WebhookAuthInput): Promise<WebhookResult> {
  // 1) AUTH
  const authFail = authenticate(input);
  if (authFail) return authFail;

  // 2) PARSE / VALIDATE (tamanho, JSON, tipo, filtros do atendente — antes do claim)
  if (Buffer.byteLength(input.rawBody, "utf8") > MAX_BODY_BYTES()) {
    return { httpStatus: 413, body: { ok: false, error: "payload grande demais" } };
  }
  let body: unknown;
  try {
    body = JSON.parse(input.rawBody);
  } catch {
    return ok({ action: "ignored_not_json" });
  }
  const eventType = extractEventType(body);
  if (eventType && !eventType.includes("message")) {
    return ok({ action: `ignored_type_${eventType}` });
  }
  const parsed = parseWuzapiPayload(body);
  if (parsed.fromMe) return ok({ action: "ignored_from_me" });
  if (parsed.isGroup) return ok({ action: "ignored_group" });
  const text = (parsed.text ?? "").trim();
  if (!parsed.phone || !text) {
    // Observabilidade de mídia. Antes daqui a mensagem sumia sem deixar rastro em lugar
    // nenhum — nem `WaMessage`, nem `WaWebhookEvent` (criado só mais abaixo). Era isso que
    // tornava "quantos clientes dependem de mídia" impossível de responder.
    //
    // `providerMessageId: null` de propósito: a chave de idempotência é
    // `(instance, providerMessageId)`, e gravar o id aqui REIVINDICARIA a chave. Um reenvio
    // legítimo depois cairia em `duplicate_ignored` e o cliente ficaria sem resposta.
    // Trade-off aceito: reenvio de mídia ignorada gera linha de observação duplicada.
    // Linha repetida é ruído; mensagem de cliente engolida é falha.
    //
    // NÃO grava: url, mediaKey, miniatura, binário, conteúdo da legenda, transcrição.
    try {
      await prisma.waWebhookEvent.create({
        data: {
          instance: resolveInstance(),
          providerMessageId: null,
          eventType,
          phone: parsed.phone ? normalizePhone(parsed.phone) : null,
          status: "QUARANTINED",
          messageType: parsed.tipoDeMensagem,
          hasCaption: parsed.temLegenda,
          ingestDisposition: DISPOSICAO_DE_INGESTAO.IGNORED_NO_TEXT,
        },
      });
    } catch (e) {
      // Observar não pode quebrar o webhook: o pior caso é voltar ao comportamento
      // anterior (descartar). Mas falhar CALADO derrota o propósito — observabilidade que
      // some sem avisar é pior que não ter, porque o zero parece resposta.
      console.error("[wa-webhook] falha ao gravar observacao de midia:", (e as Error)?.message);
    }
    return ok({ action: "ignored_unparsed" });
  }
  if (text.length > 2000) return ok({ action: "ignored_too_long" });

  const instance = resolveInstance(); // server-side (não vem do payload — evita bypass de dedup)
  const phone = normalizePhone(parsed.phone);

  // 3) CLAIM / DEDUP (INSERT-first). Sem messageId → QUARENTENA (nunca chama IA).
  const messageId = extractMessageId(body);
  if (!messageId) {
    await prisma.waWebhookEvent.create({
      data: { instance, providerMessageId: null, eventType, phone, status: "QUARANTINED", failureMessage: "sem providerMessageId" },
    });
    return ok({ action: "quarantined_no_message_id" });
  }
  let eventId: string;
  try {
    const created = await prisma.waWebhookEvent.create({
      data: {
        instance, providerMessageId: messageId, eventType, phone, status: "PROCESSING",
        messageType: parsed.tipoDeMensagem,
        hasCaption: parsed.temLegenda,
        ingestDisposition: DISPOSICAO_DE_INGESTAO.PROCESSED,
      },
      select: { id: true },
    });
    eventId = created.id;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      // Replay (sequencial OU concorrente): já reivindicado → no-op idempotente.
      return ok({ action: "duplicate_ignored" });
    }
    throw e;
  }

  // 4) RATE-LIMIT (depois do claim, antes da IA). Reusa o limiter atômico do LOTE 2.
  const sender = await checkRateLimit({ scope: "wa-inbound", key: phone, limit: SENDER_LIMIT(), windowSeconds: SENDER_WINDOW() });
  const global = sender.allowed
    ? await checkRateLimit({ scope: "wa-inbound-global", key: instance, limit: GLOBAL_LIMIT(), windowSeconds: GLOBAL_WINDOW() })
    : { allowed: true, retryAfterSeconds: 0, remaining: 0 };
  if (!sender.allowed || !global.allowed) {
    // Estado TERMINAL próprio (não PROCESSED, não NEEDS_REVIEW): o evento foi
    // reivindicado mas barrado — 0 IA, 0 envio. Não fica preso em PROCESSING e a
    // varredura de travados não o toca. Replay do mesmo id continua no-op (dedup).
    await prisma.waWebhookEvent.update({
      where: { id: eventId },
      data: { status: "RATE_LIMITED", processedAt: new Date(), failureMessage: "rate-limited (sem resposta)" },
    });
    return ok({ action: "rate_limited", retryAfterSeconds: Math.max(sender.retryAfterSeconds, global.retryAfterSeconds) });
  }

  // 5+6) ANTHROPIC + WHATSAPP (dentro do atendente) — só o vencedor do claim chega aqui.
  const referral = extractReferral(body);
  let action = "error";
  try {
    const result = await handleIncomingWaMessage({
      phone: parsed.phone,
      text: parsed.text!,
      displayName: parsed.displayName,
      isGroup: parsed.isGroup,
      fromMe: parsed.fromMe,
      referral,
    });
    action = result.action;
  } catch (e) {
    action = "error";
    console.error("[wa-ingest] erro no atendente:", e instanceof Error ? e.message : e);
  }

  // Estado final: "error" = incerto (pode ter enviado) → NEEDS_REVIEW; senão PROCESSED.
  await prisma.waWebhookEvent.update({
    where: { id: eventId },
    data:
      action === "error"
        ? { status: "NEEDS_REVIEW", failedAt: new Date(), failureMessage: "erro no atendente (resultado incerto)" }
        : { status: "PROCESSED", processedAt: new Date() },
  });

  return ok({ action });
}

/**
 * AI-03 — varredura de eventos TRAVADOS em PROCESSING (processo caiu pós-claim).
 * Move para NEEDS_REVIEW; NUNCA reprocessa automaticamente. Roda no cron.
 */
export async function sweepStuckWaEvents(stuckMinutes = STUCK_MINUTES()): Promise<{ flagged: number }> {
  const cutoff = new Date(Date.now() - stuckMinutes * 60 * 1000);
  const r = await prisma.waWebhookEvent.updateMany({
    where: { status: "PROCESSING", receivedAt: { lt: cutoff } },
    data: { status: "NEEDS_REVIEW", failedAt: new Date(), failureMessage: "processo interrompido durante o processamento" },
  });
  return { flagged: r.count };
}

/**
 * AI-03 3B.1 — retenção: remove eventos TERMINAIS SEGUROS além da janela.
 * Preserva PROCESSING (em voo) e NEEDS_REVIEW (precisa de humano) e FAILED
 * (auditável) — nunca apaga esses. Idempotente. Roda no cron de manutenção.
 */
export async function cleanupWaWebhookEvents(
  retentionDays = RETENTION_DAYS(),
): Promise<{ deleted: number }> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const r = await prisma.waWebhookEvent.deleteMany({
    where: {
      status: { in: ["PROCESSED", "RATE_LIMITED", "QUARANTINED"] },
      receivedAt: { lt: cutoff },
    },
  });
  return { deleted: r.count };
}
