/**
 * AI-03 — Webhook WhatsApp: dedup/idempotência + HMAC + rate-limit + estados.
 *
 * Após a correção (LOTE 3B), a lógica vive em `processWaWebhook` (sem
 * next/server → testável direto). Ordem: auth → parse → claim/dedup →
 * rate-limit → Anthropic → WhatsApp. Anthropic e WhatsApp são MOCKADOS (conta
 * chamadas, custo zero). Banco = staging isolado (5544).
 */
import crypto from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ createMock: vi.fn(), sendMock: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: h.createMock };
  },
}));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: h.sendMock }));
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
});

import { prisma } from "@/lib/prisma";
import { processWaWebhook, sweepStuckWaEvents } from "@/server/ai/wa-webhook.service";

const TOKEN = "wa-secret-teste-ai03";
const HMAC = "hmac-secret-teste-ai03";
const INSTANCE = "test-ai03";
const PFX = "551490";

let seq = 0;
const nextPhone = () => `${PFX}${String(100000 + ++seq).slice(0, 6)}`;
const nextMsgId = () => `MSGID_${INSTANCE}_${++seq}_${Date.now()}`;

function payload(phone: string, text: string, msgId: string | null) {
  const Info: Record<string, unknown> = { SenderAlt: `${phone}@s.whatsapp.net`, PushName: "T AI03" };
  if (msgId !== null) Info.ID = msgId;
  return { type: "Message", event: { Info, Message: { conversation: text } } };
}
const raw = (p: unknown) => JSON.stringify(p);
const sign = (body: string, secret: string) => crypto.createHmac("sha256", secret).update(body, "utf8").digest("hex");

function callToken(rawBody: string, opts: { header?: string | null; query?: string | null } = {}) {
  return processWaWebhook({
    rawBody,
    headerToken: opts.header === undefined ? TOKEN : opts.header,
    hmacSignature: null,
    queryToken: opts.query ?? null,
  });
}
function callHmac(rawBody: string, signature: string | null) {
  return processWaWebhook({ rawBody, headerToken: null, hmacSignature: signature, queryToken: null });
}

function tokenMode() {
  process.env.WA_WEBHOOK_TOKEN = TOKEN;
  delete process.env.WA_WEBHOOK_HMAC_SECRET;
}
function hmacMode() {
  process.env.WA_WEBHOOK_HMAC_SECRET = HMAC;
  process.env.WA_WEBHOOK_TOKEN = TOKEN; // presente, mas HMAC tem prioridade
}

async function cleanup() {
  await prisma.waWebhookEvent.deleteMany({ where: { instance: INSTANCE } });
  const convs = await prisma.waConversation.findMany({ where: { phone: { startsWith: PFX } }, select: { id: true } });
  for (const c of convs) {
    await prisma.waMessage.deleteMany({ where: { conversationId: c.id } });
    await prisma.aiUsageLog.deleteMany({ where: { conversationId: `wa:${c.id}` } });
  }
  await prisma.waConversation.deleteMany({ where: { phone: { startsWith: PFX } } });
  await prisma.rateLimitHit.deleteMany({ where: { scope: { in: ["wa-inbound", "wa-inbound-global"] } } });
}

beforeAll(async () => {
  process.env.WA_INSTANCE_ID = INSTANCE;
  process.env.ANTHROPIC_API_KEY = "sk-ant-teste-fake";
  process.env.WA_WEBHOOK_ALLOW_QUERY_TOKEN = "true";
  await prisma.settings.upsert({
    where: { id: 1 },
    create: { id: 1, aiAttendantEnabled: true, aiAttendantTestPhones: "" },
    update: { aiAttendantEnabled: true, aiAttendantTestPhones: "" },
  });
  await cleanup();
});

beforeEach(() => {
  tokenMode();
  h.createMock.mockReset();
  h.createMock.mockResolvedValue({
    content: [{ type: "text", text: "Oi! Sim, funcionamos. 😊" }],
    usage: { input_tokens: 20, output_tokens: 8, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  });
  h.sendMock.mockReset();
  h.sendMock.mockResolvedValue({ status: "SENT", logId: "log-x" });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("AI-03 — autenticação (fail-closed + timing-safe)", () => {
  it("sem secret NEM hmac → 503 (fail-closed)", async () => {
    delete process.env.WA_WEBHOOK_TOKEN;
    delete process.env.WA_WEBHOOK_HMAC_SECRET;
    const r = await callToken(raw(payload(nextPhone(), "oi", nextMsgId())));
    expect(r.httpStatus).toBe(503);
  });
  it("token ausente/incorreto → 401 (sem Anthropic)", async () => {
    expect((await callToken(raw(payload(nextPhone(), "oi", nextMsgId())), { header: null })).httpStatus).toBe(401);
    expect((await callToken(raw(payload(nextPhone(), "oi", nextMsgId())), { header: "errado" })).httpStatus).toBe(401);
    expect(h.createMock).not.toHaveBeenCalled();
  });
  it("token por header OU query (compat migração) → 200", async () => {
    expect((await callToken(raw(payload(nextPhone(), "oi", nextMsgId())), { header: TOKEN })).httpStatus).toBe(200);
    expect((await callToken(raw(payload(nextPhone(), "oi", nextMsgId())), { header: null, query: TOKEN })).httpStatus).toBe(200);
  });
  it("estado final não depende de ?token= (ALLOW_QUERY_TOKEN=false → query rejeitada)", async () => {
    process.env.WA_WEBHOOK_ALLOW_QUERY_TOKEN = "false";
    const r = await callToken(raw(payload(nextPhone(), "oi", nextMsgId())), { header: null, query: TOKEN });
    expect(r.httpStatus).toBe(401);
    process.env.WA_WEBHOOK_ALLOW_QUERY_TOKEN = "true";
  });
  it("comparação usa timingSafeEqual (código)", async () => {
    const src = await import("node:fs").then((fs) => fs.readFileSync("src/server/ai/wa-webhook.service.ts", "utf8"));
    expect(src.includes("timingSafeEqual")).toBe(true);
  });
});

describe("AI-03 — HMAC / spoof", () => {
  beforeEach(() => hmacMode());
  it("payload legítimo assinado → aceito", async () => {
    const b = raw(payload(nextPhone(), "vcs abrem domingo?", nextMsgId()));
    expect((await callHmac(b, sign(b, HMAC))).httpStatus).toBe(200);
  });
  it("payload adulterado (mesma assinatura antiga) → rejeitado 401", async () => {
    const original = raw(payload(nextPhone(), "texto original", nextMsgId()));
    const goodSig = sign(original, HMAC);
    const tampered = raw(payload(nextPhone(), "TEXTO TROCADO PELO ATACANTE", nextMsgId()));
    const r = await callHmac(tampered, goodSig); // assinatura do corpo antigo
    expect(r.httpStatus).toBe(401);
    expect(h.createMock).not.toHaveBeenCalled();
  });
  it("assinatura ausente → 401", async () => {
    const b = raw(payload(nextPhone(), "oi", nextMsgId()));
    expect((await callHmac(b, null)).httpStatus).toBe(401);
  });
  it("assinatura errada → 401", async () => {
    const b = raw(payload(nextPhone(), "oi", nextMsgId()));
    expect((await callHmac(b, sign(b, "outro-secret"))).httpStatus).toBe(401);
  });
  it("sem HMAC config quando exigido? config ausente → fail-closed (503)", async () => {
    delete process.env.WA_WEBHOOK_HMAC_SECRET;
    delete process.env.WA_WEBHOOK_TOKEN;
    const b = raw(payload(nextPhone(), "oi", nextMsgId()));
    expect((await callHmac(b, "qualquer")).httpStatus).toBe(503);
  });
});

describe("AI-03 — dedup / idempotência (agora idempotente)", () => {
  it("replay SEQUENCIAL: 2 POSTs mesma msg → 1 Anthropic + 1 envio + 1 WaMessage USER", async () => {
    const phone = nextPhone();
    const b = raw(payload(phone, "vcs abrem domingo?", nextMsgId()));
    await callToken(b);
    const dup = await callToken(b);
    expect(dup.body.action).toBe("duplicate_ignored");

    const conv = await prisma.waConversation.findUnique({ where: { phone }, select: { id: true } });
    const userMsgs = await prisma.waMessage.count({ where: { conversationId: conv!.id, role: "USER" } });
    expect(h.createMock.mock.calls.length, "1 chamada Anthropic").toBe(1);
    expect(h.sendMock.mock.calls.length, "1 envio WhatsApp").toBe(1);
    expect(userMsgs, "1 WaMessage USER").toBe(1);
  });

  it("replay CONCORRENTE: 20 idênticos simultâneos → 1 claim, 1 Anthropic, ≤1 envio", async () => {
    const b = raw(payload(nextPhone(), "qual o valor do frango?", nextMsgId()));
    const results = await Promise.all(Array.from({ length: 20 }, () => callToken(b)));
    const processed = results.filter((r) => r.body.action !== "duplicate_ignored").length;
    expect(processed, "exatamente 1 vencedor do claim").toBe(1);
    expect(h.createMock.mock.calls.length, "1 Anthropic sob 20 concorrentes").toBe(1);
    expect(h.sendMock.mock.calls.length, "≤1 envio").toBeLessThanOrEqual(1);
  });

  it("custo Anthropic: 3 replays → 1 chamada", async () => {
    const b = raw(payload(nextPhone(), "tem entrega?", nextMsgId()));
    for (let i = 0; i < 3; i++) await callToken(b);
    expect(h.createMock.mock.calls.length).toBe(1);
  });

  it("duplicado NÃO consome nova chamada IA e NÃO envia WhatsApp", async () => {
    const b = raw(payload(nextPhone(), "oi", nextMsgId()));
    await callToken(b);
    h.createMock.mockClear();
    h.sendMock.mockClear();
    await callToken(b); // duplicado
    expect(h.createMock).not.toHaveBeenCalled();
    expect(h.sendMock).not.toHaveBeenCalled();
  });
});

describe("AI-03 — quarentena / payload / rate-limit / estados", () => {
  it("missing messageId → QUARENTENA, 0 Anthropic", async () => {
    const phone = nextPhone();
    const r = await callToken(raw(payload(phone, "oi", null)));
    expect(r.body.action).toBe("quarantined_no_message_id");
    expect(h.createMock).not.toHaveBeenCalled();
    const ev = await prisma.waWebhookEvent.findFirst({ where: { instance: INSTANCE, phone, status: "QUARANTINED" } });
    expect(ev).not.toBeNull();
  });

  it("oversized → 413 ANTES da IA", async () => {
    const big = "x".repeat(70_000);
    const r = await callToken(raw(payload(nextPhone(), big, nextMsgId())));
    expect(r.httpStatus).toBe(413);
    expect(h.createMock).not.toHaveBeenCalled();
  });

  it("rate-limit por remetente: acima do limite → sem Anthropic (após o claim)", async () => {
    process.env.WA_INBOUND_LIMIT = "3";
    const phone = nextPhone();
    // Mensagens DISTINTAS (ids diferentes) do mesmo telefone; a partir da 4ª → throttle.
    for (let i = 0; i < 5; i++) await callToken(raw(payload(phone, `msg ${i}`, nextMsgId())));
    // 3 passam (Anthropic), 2 viram rate_limited (sem Anthropic).
    expect(h.createMock.mock.calls.length, "no máximo o limite chamou a IA").toBeLessThanOrEqual(3);
    delete process.env.WA_INBOUND_LIMIT;
  });

  it("estado STUCK (PROCESSING) não é reprocessado; sweep → NEEDS_REVIEW", async () => {
    const msgId = nextMsgId();
    // Simula claim travado (processo caiu pós-claim).
    await prisma.waWebhookEvent.create({
      data: { instance: INSTANCE, providerMessageId: msgId, status: "PROCESSING", receivedAt: new Date(Date.now() - 60 * 60 * 1000) },
    });
    // Reenvio do mesmo id → dedup, NÃO reprocessa.
    const r = await callToken(raw(payload(nextPhone(), "oi", msgId)));
    expect(r.body.action).toBe("duplicate_ignored");
    expect(h.createMock).not.toHaveBeenCalled();
    // Sweep move o travado para NEEDS_REVIEW (sem reprocessar).
    const swept = await sweepStuckWaEvents();
    expect(swept.flagged).toBeGreaterThanOrEqual(1);
    const ev = await prisma.waWebhookEvent.findFirst({ where: { instance: INSTANCE, providerMessageId: msgId } });
    expect(ev?.status).toBe("NEEDS_REVIEW");
  });
});
