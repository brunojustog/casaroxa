import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

/**
 * OPS/EXT-02 — micro-gate 14: auth da rota /api/cron/dispatch-outbound.
 * Header-only (`x-cron-token`), comparação timing-safe, sem token no corpo/resposta.
 * O dispatcher é mockado → o teste NÃO toca DB nem provider (zero I/O real).
 */

vi.mock("@/server/services/outbound-notification.service", () => ({
  dispatchOutbound: vi.fn(async () => ({ requeued: 0, needsReview: 0, processed: 0, skippedClaim: 0 })),
  getOutboundStats: vi.fn(async () => ({ byStatus: {}, oldestPendingAgeSec: null, oldestSendingAgeSec: null, needsReview: 0 })),
}));

import { POST } from "@/app/api/cron/dispatch-outbound/route";

const TOKEN = "rc-cron-secret-2026";
const TOKEN_BAK = process.env.CRON_TOKEN;

beforeAll(() => { process.env.CRON_TOKEN = TOKEN; });
afterAll(() => {
  if (TOKEN_BAK === undefined) delete process.env.CRON_TOKEN; else process.env.CRON_TOKEN = TOKEN_BAK;
});

function req(init?: { header?: string; query?: string }) {
  const url = `https://gestao.casaroxa.com.br/api/cron/dispatch-outbound${init?.query ? `?token=${init.query}` : ""}`;
  return new Request(url, { method: "POST", headers: init?.header ? { "x-cron-token": init.header } : {} });
}

describe("OPS/EXT-02 — cron auth (dispatch-outbound)", () => {
  it("sem token → 401", async () => {
    const r = await POST(req());
    expect(r.status).toBe(401);
  });

  it("token errado (mesmo comprimento) → 401", async () => {
    const r = await POST(req({ header: "x".repeat(TOKEN.length) }));
    expect(r.status).toBe(401);
  });

  it("token errado (comprimento diferente) → 401 (timing-safe, sem throw)", async () => {
    const r = await POST(req({ header: "short" }));
    expect(r.status).toBe(401);
  });

  it("token via QUERY string → 401 (rota é header-only; micro-gate 15)", async () => {
    const r = await POST(req({ query: TOKEN }));
    expect(r.status).toBe(401);
  });

  it("token correto no header → 200 e NENHUM token no corpo", async () => {
    const r = await POST(req({ header: TOKEN }));
    expect(r.status).toBe(200);
    const body = await r.text();
    expect(body).not.toContain(TOKEN);
    expect(JSON.parse(body).ok).toBe(true);
  });

  it("CRON_TOKEN não configurado → 503 (não 200)", async () => {
    const bak = process.env.CRON_TOKEN;
    delete process.env.CRON_TOKEN;
    try {
      const r = await POST(req({ header: TOKEN }));
      expect(r.status).toBe(503);
    } finally {
      process.env.CRON_TOKEN = bak;
    }
  });
});
