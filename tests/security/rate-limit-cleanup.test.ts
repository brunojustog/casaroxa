/**
 * LOTE 2.1 · item 4 — TTL/limpeza da RateLimitHit (idempotente, segura).
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { cleanupRateLimitHits } from "@/server/services/rate-limit.service";

const SCOPE = "ttl-test";

async function clear() {
  await prisma.rateLimitHit.deleteMany({ where: { scope: SCOPE } });
}

describe("RateLimitHit · limpeza/TTL", () => {
  beforeEach(clear);
  afterAll(async () => {
    await clear();
    await prisma.$disconnect();
  });

  it("remove hits > retenção e mantém os recentes; é idempotente", async () => {
    const now = Date.now();
    // 2 antigos (25h) + 3 recentes (agora).
    await prisma.rateLimitHit.createMany({
      data: [
        { scope: SCOPE, key: "old", createdAt: new Date(now - 25 * 3600 * 1000) },
        { scope: SCOPE, key: "old", createdAt: new Date(now - 26 * 3600 * 1000) },
        { scope: SCOPE, key: "fresh" },
        { scope: SCOPE, key: "fresh" },
        { scope: SCOPE, key: "fresh" },
      ],
    });

    const removed = await cleanupRateLimitHits(24);
    expect(removed).toBeGreaterThanOrEqual(2); // pelo menos os 2 antigos deste teste

    const remaining = await prisma.rateLimitHit.count({ where: { scope: SCOPE } });
    expect(remaining).toBe(3); // só os recentes

    const oldLeft = await prisma.rateLimitHit.count({
      where: { scope: SCOPE, key: "old" },
    });
    expect(oldLeft).toBe(0);

    // Idempotente: rodar de novo não afeta os recentes.
    await cleanupRateLimitHits(24);
    const after = await prisma.rateLimitHit.count({ where: { scope: SCOPE } });
    expect(after).toBe(3);
  });
});
