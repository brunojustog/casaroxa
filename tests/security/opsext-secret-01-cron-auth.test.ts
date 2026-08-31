import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

/**
 * OPS/SECRET-01 — auth dos crons endurecidos (cleanup-rate-limit, expire-ai-actions,
 * cleanup-reservations — este último entrou no padrão em DATA-013C).
 * Header-only `x-cron-token`, timing-safe, query rejeitada, sem token no corpo. Serviços
 * downstream mockados → sem DB/efeito colateral.
 */
vi.mock("@/server/services/rate-limit.service", () => ({
  cleanupRateLimitHits: vi.fn(async () => 0),
}));
vi.mock("@/server/services/sales-event.service", () => ({
  cleanupExpiredReservations: vi.fn(async () => 0),
}));
vi.mock("@/server/services/ai-action.service", () => ({
  expirePendingActions: vi.fn(async () => ({ expired: 0 })),
  sweepStuckExecuting: vi.fn(async () => ({ stuck: 0 })),
}));
vi.mock("@/server/ai/wa-webhook.service", () => ({
  sweepStuckWaEvents: vi.fn(async () => ({ flagged: 0 })),
  cleanupWaWebhookEvents: vi.fn(async () => ({ deleted: 0 })),
}));

import { POST as cleanupRL } from "@/app/api/cron/cleanup-rate-limit/route";
import { POST as expireAI } from "@/app/api/cron/expire-ai-actions/route";
import { POST as cleanupRes } from "@/app/api/cron/cleanup-reservations/route";

const TOKEN = "secret-01-test-token";
const BAK = process.env.CRON_TOKEN;
beforeAll(() => { process.env.CRON_TOKEN = TOKEN; });
afterAll(() => { if (BAK === undefined) delete process.env.CRON_TOKEN; else process.env.CRON_TOKEN = BAK; });

function req(o?: { header?: string; query?: string }) {
  const url = `https://gestao.casaroxa.com.br/x${o?.query ? `?token=${o.query}` : ""}`;
  return new Request(url, { method: "POST", headers: o?.header ? { "x-cron-token": o.header } : {} });
}

const routes: [string, (r: Request) => Promise<Response>][] = [
  ["cleanup-rate-limit", cleanupRL],
  ["expire-ai-actions", expireAI],
  ["cleanup-reservations", cleanupRes],
];

for (const [name, handler] of routes) {
  describe(`OPS/SECRET-01 — ${name}`, () => {
    it("sem token → 401", async () => {
      expect((await handler(req())).status).toBe(401);
    });
    it("header errado (mesmo comprimento) → 401", async () => {
      expect((await handler(req({ header: "x".repeat(TOKEN.length) }))).status).toBe(401);
    });
    it("header errado (comprimento diferente) → 401 (timing-safe, sem throw)", async () => {
      expect((await handler(req({ header: "curto" }))).status).toBe(401);
    });
    it("query com token CORRETO → 401 (header-only)", async () => {
      expect((await handler(req({ query: TOKEN }))).status).toBe(401);
    });
    it("query errada → 401", async () => {
      expect((await handler(req({ query: "errado" }))).status).toBe(401);
    });
    it("header CORRETO → 200 e sem token no corpo", async () => {
      const r = await handler(req({ header: TOKEN }));
      expect(r.status).toBe(200);
      const body = await r.text();
      expect(body).not.toContain(TOKEN);
      expect(JSON.parse(body).ok).toBe(true);
    });
    it("CRON_TOKEN ausente → 503 (não 200)", async () => {
      const b = process.env.CRON_TOKEN; delete process.env.CRON_TOKEN;
      try { expect((await handler(req({ header: TOKEN }))).status).toBe(503); }
      finally { process.env.CRON_TOKEN = b; }
    });
  });
}
