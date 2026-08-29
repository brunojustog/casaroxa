import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { sendText } from "@/server/services/whatsapp.service";

/**
 * OPS/EXT-02 — micro-gate 4: matriz de classificação do provider em `sendText`.
 * Exercita o `sendText` REAL com `fetch` mockado (sem whatsapp.service mockado) e prova
 * a regra conservadora: só 4xx (rejeição de request) é DEFINITIVO; 5xx/demais/rede são
 * AMBÍGUOS. Nenhuma chamada real à wuzapi.
 */

const PHONE = "5591900000123"; // DDI+DDD+num — normalizePhone mantém
const URL_BAK = process.env.WHATSAPP_API_URL;
const TOK_BAK = process.env.WHATSAPP_API_TOKEN;

function mkRes(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

beforeAll(() => {
  process.env.WHATSAPP_API_URL = "https://wuzapi.test.local";
  process.env.WHATSAPP_API_TOKEN = "tkn-test";
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  if (URL_BAK === undefined) delete process.env.WHATSAPP_API_URL; else process.env.WHATSAPP_API_URL = URL_BAK;
  if (TOK_BAK === undefined) delete process.env.WHATSAPP_API_TOKEN; else process.env.WHATSAPP_API_TOKEN = TOK_BAK;
  await prisma.whatsAppMessageLog.deleteMany({ where: { phone: { startsWith: "559190000012" } } }).catch(() => {});
  await prisma.$disconnect();
});

async function call() {
  return sendText({ phone: PHONE, message: "m", event: "MANUAL", bypassToggles: true });
}

describe("OPS/EXT-02 — matriz de classificação do sendText (micro-gate 4)", () => {
  it("2xx com id → SENT + externalId", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(mkRes(200, { id: "prov-abc" }));
    const r = await call();
    expect(r.status).toBe("SENT");
    expect(r.ok).toBe(true);
    if (r.status === "SENT") expect(r.externalId).toBe("prov-abc");
  });

  it("2xx com corpo não-JSON → SENT (provider confirmou o status)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true, status: 200, json: async () => { throw new Error("not json"); },
    } as unknown as Response);
    const r = await call();
    expect(r.status).toBe("SENT");
  });

  // ---- 4xx: rejeição do request → DEFINITIVO ----
  for (const status of [400, 401, 403, 404, 422, 429]) {
    it(`HTTP ${status} (4xx) → FAILED definitive (evidência de não-aceitação)`, async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(mkRes(status, { error: `err ${status}` }));
      const r = await call();
      expect(r.status).toBe("FAILED");
      if (r.status === "FAILED") expect(r.failureKind).toBe("definitive");
    });
  }

  // ---- 5xx: servidor falhou, pode ter enfileirado → AMBÍGUO ----
  for (const status of [500, 502, 503, 504]) {
    it(`HTTP ${status} (5xx) → FAILED ambiguous (NÃO afirmar não-entrega)`, async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(mkRes(status, { error: `err ${status}` }));
      const r = await call();
      expect(r.status).toBe("FAILED");
      if (r.status === "FAILED") expect(r.failureKind).toBe("ambiguous");
    });
  }

  // ---- rede/timeout após iniciar o request → AMBÍGUO ----
  it("fetch lança TimeoutError (AbortSignal.timeout) → FAILED ambiguous", async () => {
    const err = new Error("The operation timed out.");
    err.name = "TimeoutError";
    vi.spyOn(globalThis, "fetch").mockRejectedValue(err);
    const r = await call();
    expect(r.status).toBe("FAILED");
    if (r.status === "FAILED") expect(r.failureKind).toBe("ambiguous");
  });

  it("fetch lança ECONNRESET → FAILED ambiguous", async () => {
    const err = new Error("read ECONNRESET");
    (err as NodeJS.ErrnoException).code = "ECONNRESET";
    vi.spyOn(globalThis, "fetch").mockRejectedValue(err);
    const r = await call();
    expect(r.status).toBe("FAILED");
    if (r.status === "FAILED") expect(r.failureKind).toBe("ambiguous");
  });

  // ---- não passa por I/O ----
  it("telefone inválido (curto) → SKIPPED, sem chamar fetch", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const r = await sendText({ phone: "123", message: "m", event: "MANUAL", bypassToggles: true });
    expect(r.status).toBe("SKIPPED");
    expect(spy).not.toHaveBeenCalled();
  });

  it("config ausente + bypassToggles → FAILED definitive (falha local antes do I/O)", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const u = process.env.WHATSAPP_API_URL, t = process.env.WHATSAPP_API_TOKEN;
    delete process.env.WHATSAPP_API_URL; delete process.env.WHATSAPP_API_TOKEN;
    try {
      const r = await call();
      expect(r.status).toBe("FAILED");
      if (r.status === "FAILED") expect(r.failureKind).toBe("definitive");
      expect(spy).not.toHaveBeenCalled();
    } finally {
      process.env.WHATSAPP_API_URL = u; process.env.WHATSAPP_API_TOKEN = t;
    }
  });
});
