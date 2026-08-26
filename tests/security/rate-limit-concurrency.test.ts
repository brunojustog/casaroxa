/**
 * LOTE 2.1 · item 2 — concorrência do rate-limiter (Postgres real, staging).
 *
 * 20 chamadas SIMULTÂNEAS da mesma (scope,key). A garantia atômica (advisory
 * lock transacional por chave) deve permitir NO MÁXIMO `limit` aceitas — mesmo
 * com todos os requests chegando ao mesmo tempo.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/server/services/rate-limit.service";

const CARD_SCOPE = "conc-pay-card";
const OTP_SCOPE = "conc-otp";
const CARD_KEY = "203.0.113.90|conc-sale-1";
const OTP_KEY = "203.0.113.90|5514900001111";

async function clear() {
  await prisma.rateLimitHit.deleteMany({
    where: { scope: { in: [CARD_SCOPE, OTP_SCOPE] } },
  });
}

describe("rate-limiter · concorrência (garantia atômica)", () => {
  beforeEach(clear);
  afterEach(clear);
  afterAll(async () => {
    await clear();
    await prisma.$disconnect();
  });

  it("CARD: 20 simultâneos, mesmo IP+saleId, limite 3 → NO MÁXIMO 3 aceitas", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        checkRateLimit({
          scope: CARD_SCOPE,
          key: CARD_KEY,
          limit: 3,
          windowSeconds: 600,
        }),
      ),
    );
    const allowed = results.filter((r) => r.allowed).length;
    const persisted = await prisma.rateLimitHit.count({
      where: { scope: CARD_SCOPE, key: CARD_KEY },
    });
    expect(allowed).toBe(3);
    expect(persisted).toBe(3); // não gravou além do limite
  });

  it("OTP: 20 simultâneos, mesmo IP+telefone, limite 5 → NO MÁXIMO 5 aceitas", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        checkRateLimit({
          scope: OTP_SCOPE,
          key: OTP_KEY,
          limit: 5,
          windowSeconds: 600,
        }),
      ),
    );
    const allowed = results.filter((r) => r.allowed).length;
    const persisted = await prisma.rateLimitHit.count({
      where: { scope: OTP_SCOPE, key: OTP_KEY },
    });
    expect(allowed).toBe(5);
    expect(persisted).toBe(5);
  });
});
