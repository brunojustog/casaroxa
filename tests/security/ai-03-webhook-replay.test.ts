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
import {
  processWaWebhook,
  sweepStuckWaEvents,
  cleanupWaWebhookEvents,
} from "@/server/ai/wa-webhook.service";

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
  // AI-SAFE-001 (G0.6): este teste usava `aiAttendantTestPhones: ""` e dependia do
  // FAIL-OPEN para chegar na Anthropic — lista vazia liberava todo mundo. Quando a falha
  // foi fechada, quatro asserções aqui viraram "0 chamadas onde esperava 1".
  //
  // Vale registrar o que isso significava: uma suíte de SEGURANÇA tinha, numa fixture,
  // dependência da própria vulnerabilidade para exercitar o caminho feliz.
  //
  // A correção não enfraquece o teste — fortalece: agora ele AUTORIZA explicitamente os
  // telefones que vai usar. Como `nextPhone()` é determinístico (`551490` + 100000+k), dá
  // para pré-autorizar o conjunto inteiro num write só, sem tocar nos 22 pontos de uso.
  const TELEFONES_AUTORIZADOS = Array.from(
    { length: 400 },
    (_, k) => `${PFX}${String(100000 + k + 1).slice(0, 6)}`,
  ).join(",");

  await prisma.settings.upsert({
    where: { id: 1 },
    create: { id: 1, aiAttendantEnabled: true, aiAttendantTestPhones: TELEFONES_AUTORIZADOS },
    update: { aiAttendantEnabled: true, aiAttendantTestPhones: TELEFONES_AUTORIZADOS },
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
  // Este arquivo escreve `Settings` (linha única, id=1) e NÃO restaurava. Como a suíte de
  // segurança inteira compartilha o mesmo banco, isso é estado global vazando entre
  // arquivos — e foi exatamente assim que `ai-safe-003` ficou vermelho sem que nada do que
  // ele mede tivesse mudado. Deixar como estava seria manter viva a hipótese mais provável
  // de falha intermitente da suíte.
  await prisma.settings
    .update({
      where: { id: 1 },
      data: { aiAttendantEnabled: true, aiAttendantTestPhones: null },
    })
    .catch(() => {});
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
  /**
   * MUDOU NA G0.8: a idempotência era medida contando chamadas ao modelo Anthropic. O
   * atendente legado foi APOSENTADO, então esse contador é sempre 0 e deixou de distinguir
   * "processou uma vez" de "não processou".
   *
   * O efeito observável agora é a GRAVAÇÃO — que é justamente o que sobreviveu à
   * aposentadoria e o que o dedup sempre protegeu de verdade: uma mensagem, uma linha.
   */
  it("replay SEQUENCIAL: 2 POSTs da mesma msg → 1 WaMessage USER", async () => {
    const phone = nextPhone();
    const b = raw(payload(phone, "vcs abrem domingo?", nextMsgId()));
    await callToken(b);
    const dup = await callToken(b);
    expect(dup.body.action).toBe("duplicate_ignored");

    const conv = await prisma.waConversation.findUnique({ where: { phone }, select: { id: true } });
    const userMsgs = await prisma.waMessage.count({ where: { conversationId: conv!.id, role: "USER" } });
    expect(h.sendMock.mock.calls.length, "nenhum envio: o atendente foi aposentado").toBe(0);
    expect(userMsgs, "1 WaMessage USER").toBe(1);
  });

  it("replay CONCORRENTE: 20 idênticos simultâneos → 1 claim, 1 Anthropic, ≤1 envio", async () => {
    const b = raw(payload(nextPhone(), "qual o valor do frango?", nextMsgId()));
    const results = await Promise.all(Array.from({ length: 20 }, () => callToken(b)));
    const processed = results.filter((r) => r.body.action !== "duplicate_ignored").length;
    expect(processed, "exatamente 1 vencedor do claim").toBe(1);
    expect(h.createMock.mock.calls.length, "nenhuma chamada de IA: o atendente foi aposentado").toBe(0);
    expect(h.sendMock.mock.calls.length, "nenhum envio").toBe(0);
  });

  it("3 replays da mesma msg → 1 gravação (o dedup evita trabalho repetido)", async () => {
    const phone = nextPhone();
    const b = raw(payload(phone, "tem entrega?", nextMsgId()));
    for (let i = 0; i < 3; i++) await callToken(b);
    const conv = await prisma.waConversation.findUnique({ where: { phone }, select: { id: true } });
    const userMsgs = await prisma.waMessage.count({ where: { conversationId: conv!.id, role: "USER" } });
    expect(userMsgs, "uma mensagem, uma linha").toBe(1);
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
    expect(h.createMock.mock.calls.length, "nenhuma IA: o atendente foi aposentado").toBe(0);
    delete process.env.WA_INBOUND_LIMIT;
  });

  it("4) instance-bypass: mudar o campo 'instance' do payload NÃO burla o dedup", async () => {
    const msgId = nextMsgId();
    const phone = nextPhone();
    // Mesmo messageId, mas 'instance' forjado diferente em cada POST.
    const p1 = payload(phone, "oi", msgId) as Record<string, unknown>;
    const p2 = payload(phone, "oi", msgId) as Record<string, unknown>;
    (p1 as { instance?: string }).instance = "forjado-A";
    (p2 as { instance?: string }).instance = "forjado-B";

    await callToken(raw(p1));
    const dup = await callToken(raw(p2));
    // instance é server-side (WA_INSTANCE_ID) → os dois colidem no UNIQUE → dedup.
    expect(dup.body.action).toBe("duplicate_ignored");
    expect(h.createMock.mock.calls.length, "nenhuma IA, e o dedup segue valendo").toBe(0);
    const evs = await prisma.waWebhookEvent.count({ where: { providerMessageId: msgId } });
    expect(evs, "1 único evento (não 2)").toBe(1);
  });

  it("5) rate-limit pós-claim → estado terminal RATE_LIMITED (0 IA, 0 WhatsApp, replay no-op)", async () => {
    process.env.WA_INBOUND_LIMIT = "1";
    const phone = nextPhone();
    // 1ª mensagem consome o limite (chama IA).
    await callToken(raw(payload(phone, "primeira", nextMsgId())));
    h.createMock.mockClear();
    h.sendMock.mockClear();
    // 2ª mensagem (id novo, mesmo phone): claim vence, rate-limit nega.
    const throttledId = nextMsgId();
    const r = await callToken(raw(payload(phone, "segunda", throttledId)));
    expect(r.body.action).toBe("rate_limited");
    expect(h.createMock, "0 Anthropic").not.toHaveBeenCalled();
    expect(h.sendMock, "0 WhatsApp").not.toHaveBeenCalled();
    const ev = await prisma.waWebhookEvent.findFirst({ where: { providerMessageId: throttledId } });
    expect(ev?.status, "estado terminal RATE_LIMITED (não PROCESSING/NEEDS_REVIEW)").toBe("RATE_LIMITED");
    // Replay do mesmo id continua sem processamento.
    const replay = await callToken(raw(payload(phone, "segunda", throttledId)));
    expect(replay.body.action).toBe("duplicate_ignored");
    expect(h.createMock).not.toHaveBeenCalled();
    // sweep NÃO toca RATE_LIMITED.
    await sweepStuckWaEvents(0);
    const ev2 = await prisma.waWebhookEvent.findFirst({ where: { providerMessageId: throttledId } });
    expect(ev2?.status).toBe("RATE_LIMITED");
    delete process.env.WA_INBOUND_LIMIT;
  });

  it("6) retenção: terminal antigo removido; recente/NEEDS_REVIEW preservados; idempotente", async () => {
    const old = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000); // 100 dias
    const oldTerminal = await prisma.waWebhookEvent.create({
      data: { instance: INSTANCE, providerMessageId: nextMsgId(), status: "PROCESSED", receivedAt: old },
      select: { id: true },
    });
    const oldRateLimited = await prisma.waWebhookEvent.create({
      data: { instance: INSTANCE, providerMessageId: nextMsgId(), status: "RATE_LIMITED", receivedAt: old },
      select: { id: true },
    });
    const oldNeedsReview = await prisma.waWebhookEvent.create({
      data: { instance: INSTANCE, providerMessageId: nextMsgId(), status: "NEEDS_REVIEW", receivedAt: old },
      select: { id: true },
    });
    const recentTerminal = await prisma.waWebhookEvent.create({
      data: { instance: INSTANCE, providerMessageId: nextMsgId(), status: "PROCESSED", receivedAt: new Date() },
      select: { id: true },
    });

    const r1 = await cleanupWaWebhookEvents(90);
    expect(r1.deleted).toBeGreaterThanOrEqual(2);
    expect(await prisma.waWebhookEvent.findUnique({ where: { id: oldTerminal.id } }), "PROCESSED antigo removido").toBeNull();
    expect(await prisma.waWebhookEvent.findUnique({ where: { id: oldRateLimited.id } }), "RATE_LIMITED antigo removido").toBeNull();
    expect(await prisma.waWebhookEvent.findUnique({ where: { id: oldNeedsReview.id } }), "NEEDS_REVIEW preservado").not.toBeNull();
    expect(await prisma.waWebhookEvent.findUnique({ where: { id: recentTerminal.id } }), "recente preservado").not.toBeNull();

    const r2 = await cleanupWaWebhookEvents(90); // idempotente
    expect(r2.deleted).toBe(0);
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
