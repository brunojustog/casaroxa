/**
 * AI-03 — Webhook WhatsApp: replay/spoof + custo Anthropic (REPRODUÇÃO).
 *
 * Superfície:
 *   - src/app/api/public/whatsapp-webhook/route.ts (POST)
 *       auth: WA_WEBHOOK_TOKEN via `?token=` OU header `x-webhook-token`;
 *       `token !== secret` (NÃO timing-safe); fail-closed (503 sem secret);
 *       NENHUM messageId extraído (parseWuzapiPayload não lê Info.Id) → sem
 *       chave de idempotência.
 *   - src/server/ai/attendant.service.ts::handleIncomingWaMessage
 *       sem dedup: cada chamada grava WaMessage(USER), chama a Anthropic
 *       (custo) e envia resposta por WhatsApp. Replay reprocessa tudo.
 *
 * Estratégia: `handleIncomingWaMessage` é exercitado DIRETO (o import da rota
 * puxa `next/server`/next-auth, que não resolvem no vitest). O gate de auth da
 * rota é replicado FIELMENTE aqui (mesmas linhas 146-155) para os testes de
 * token. Anthropic e WhatsApp são MOCKADOS (conta chamadas, custo zero).
 * Banco = staging isolado (5544). NUNCA produção.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ createMock: vi.fn(), sendMock: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: h.createMock };
  },
}));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: h.sendMock }));
// Corta a cadeia next-auth (services → auth-helpers → auth → next-auth).
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
});

import { prisma } from "@/lib/prisma";
import { handleIncomingWaMessage, type IncomingWaMessage } from "@/server/ai/attendant.service";

const TOKEN = "wa-secret-teste-ai03";
const PFX = "551490";

// ── Réplica FIEL do gate de auth da rota (whatsapp-webhook/route.ts:146-155) ──
function checkWebhookAuth(req: { url: string; header?: string | null }): number {
  const secret = process.env.WA_WEBHOOK_TOKEN;
  if (!secret) return 503; // fail-closed
  const token = new URL(req.url).searchParams.get("token") ?? req.header ?? null;
  if (token !== secret) return 401; // ⚠️ compara com !== (NÃO timing-safe)
  return 200;
}

function msg(phone: string, text: string, extra: Partial<IncomingWaMessage> = {}): IncomingWaMessage {
  return { phone, text, displayName: "Teste AI03", isGroup: false, fromMe: false, referral: null, ...extra };
}

let phoneSeq = 0;
const nextPhone = () => `${PFX}${String(100000 + ++phoneSeq).slice(0, 6)}`; // 12 dígitos numéricos

async function cleanupPhone(phone: string) {
  const convs = await prisma.waConversation.findMany({ where: { phone }, select: { id: true } });
  for (const c of convs) {
    await prisma.waMessage.deleteMany({ where: { conversationId: c.id } });
    await prisma.aiUsageLog.deleteMany({ where: { conversationId: `wa:${c.id}` } });
  }
  await prisma.waConversation.deleteMany({ where: { phone } });
}

beforeAll(async () => {
  process.env.WA_WEBHOOK_TOKEN = TOKEN;
  process.env.ANTHROPIC_API_KEY = "sk-ant-teste-fake";
  await prisma.settings.upsert({
    where: { id: 1 },
    create: { id: 1, aiAttendantEnabled: true, aiAttendantTestPhones: "" },
    update: { aiAttendantEnabled: true, aiAttendantTestPhones: "" },
  });
});

beforeEach(() => {
  h.createMock.mockReset();
  h.createMock.mockResolvedValue({
    content: [{ type: "text", text: "Oi! Sim, funcionamos. 😊" }],
    usage: { input_tokens: 20, output_tokens: 8, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  });
  h.sendMock.mockReset();
  h.sendMock.mockResolvedValue({ status: "SENT", logId: "log-x" });
});

afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await prisma.$disconnect();
});

describe("AI-03 — autenticação do webhook (controle: já funciona)", () => {
  it("sem secret → 503 (fail-closed)", () => {
    const saved = process.env.WA_WEBHOOK_TOKEN;
    delete process.env.WA_WEBHOOK_TOKEN;
    expect(checkWebhookAuth({ url: `http://x/wh?token=${TOKEN}` })).toBe(503);
    process.env.WA_WEBHOOK_TOKEN = saved;
  });
  it("token ausente → 401", () => {
    expect(checkWebhookAuth({ url: "http://x/wh" })).toBe(401);
  });
  it("token incorreto → 401", () => {
    expect(checkWebhookAuth({ url: "http://x/wh?token=errado" })).toBe(401);
  });
  it("token válido por query OU header → 200 (migração p/ header não quebra)", () => {
    expect(checkWebhookAuth({ url: `http://x/wh?token=${TOKEN}` })).toBe(200);
    expect(checkWebhookAuth({ url: "http://x/wh", header: TOKEN })).toBe(200);
  });
  it("comparação NÃO é timing-safe (usa !==) — risco documentado", async () => {
    const src = await import("node:fs").then((fs) =>
      fs.readFileSync("src/app/api/public/whatsapp-webhook/route.ts", "utf8"),
    );
    // DESEJADO: crypto.timingSafeEqual como no PAY-01. Red: usa !==.
    expect(src.includes("timingSafeEqual"), "webhook deveria usar timingSafeEqual").toBe(true);
  });
});

describe("AI-03 — replay / idempotência (reprodução do furo)", () => {
  it("replay SEQUENCIAL: mesma msg 2× → 2 Anthropic + 2 envios + 2 WaMessage USER", async () => {
    const phone = nextPhone();
    await cleanupPhone(phone);

    await handleIncomingWaMessage(msg(phone, "vcs abrem domingo?"));
    await handleIncomingWaMessage(msg(phone, "vcs abrem domingo?")); // replay idêntico

    const conv = await prisma.waConversation.findUnique({ where: { phone }, select: { id: true } });
    const userMsgs = await prisma.waMessage.count({ where: { conversationId: conv!.id, role: "USER" } });

    // DESEJADO (idempotência): a 2ª seria no-op. Red: tudo duplica.
    expect(h.createMock.mock.calls.length, "chamadas Anthropic (deveria ser 1)").toBe(1);
    expect(h.sendMock.mock.calls.length, "envios WhatsApp (deveria ser 1)").toBe(1);
    expect(userMsgs, "WaMessage USER (deveria ser 1)").toBe(1);
    await cleanupPhone(phone);
  });

  it("replay CONCORRENTE: 2 idênticos simultâneos → efeito duplicado", async () => {
    const phone = nextPhone();
    await cleanupPhone(phone);
    await Promise.all([
      handleIncomingWaMessage(msg(phone, "qual o valor do frango?")),
      handleIncomingWaMessage(msg(phone, "qual o valor do frango?")),
    ]);
    // DESEJADO: exatamente 1 chamada. Red: 2 (sem lock/idempotência).
    expect(h.createMock.mock.calls.length, "Anthropic sob concorrência (deveria ser 1)").toBe(1);
    await cleanupPhone(phone);
  });

  it("custo Anthropic: N replays → N chamadas (sem teto de idempotência)", async () => {
    const phone = nextPhone();
    await cleanupPhone(phone);
    for (let i = 0; i < 3; i++) await handleIncomingWaMessage(msg(phone, "tem entrega?"));
    // DESEJADO: 1. Red: 3.
    expect(h.createMock.mock.calls.length, "N replays deveriam custar 1, não N").toBe(1);
    await cleanupPhone(phone);
  });

  it("spoof: payload forjado {phone: vítima} é processado e responde à vítima", async () => {
    const victim = nextPhone();
    await cleanupPhone(victim);
    await handleIncomingWaMessage(msg(victim, "mensagem forjada pelo atacante"));
    // DESEJADO: sem verificação de origem, não deveria acionar resposta. Red: envia.
    expect(h.sendMock, "não deveria enviar WhatsApp a partir de payload forjado").not.toHaveBeenCalled();
    await cleanupPhone(victim);
  });
});

describe("AI-03 — guardas (controle)", () => {
  it("texto > 2000 chars → ignorado (sem Anthropic)", async () => {
    const phone = nextPhone();
    await cleanupPhone(phone);
    const r = await handleIncomingWaMessage(msg(phone, "x".repeat(2500)));
    expect(r.action).toBe("ignored_too_long");
    expect(h.createMock).not.toHaveBeenCalled();
    await cleanupPhone(phone);
  });
  it("fromMe / grupo → ignorados (sem Anthropic)", async () => {
    expect((await handleIncomingWaMessage(msg(nextPhone(), "oi", { fromMe: true }))).action).toBe("ignored_from_me");
    expect((await handleIncomingWaMessage(msg(nextPhone(), "oi", { isGroup: true }))).action).toBe("ignored_group");
    expect(h.createMock).not.toHaveBeenCalled();
  });
});
