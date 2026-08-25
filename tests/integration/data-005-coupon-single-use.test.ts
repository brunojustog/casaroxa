import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});

import { prisma } from "@/lib/prisma";
import { applyCouponInTransaction } from "@/server/services/coupon.service";

/**
 * DATA-005 — Cupom de uso único aplicado 2× sob concorrência.
 *
 * applyCouponInTransaction (coupon.service.ts:187) diz "incrementa
 * atomicamente", mas o CHECK `usedCount >= maxUses` (linha 209) lê o valor de
 * um `findUnique` NÃO travado (196). Sob READ COMMITTED, duas transações
 * concorrentes leem usedCount=0 (< maxUses=1), ambas passam e ambas dão o
 * desconto → usedCount termina 2. O `increment` é atômico, mas a guarda não.
 *
 * DEVE FALHAR agora (2 aplicações do cupom de uso único).
 */
const CODE = "UNICO10";

async function resetCoupon() {
  await prisma.coupon.deleteMany({ where: { code: CODE } });
  await prisma.coupon.create({
    data: { code: CODE, type: "FIXED", value: "10.00", maxUses: 1, usedCount: 0, active: true },
  });
}

describe("DATA-005 · cupom de uso único é atômico?", () => {
  beforeAll(async () => {
    await prisma.coupon.deleteMany({ where: { code: CODE } });
  });
  afterAll(async () => {
    await prisma.coupon.deleteMany({ where: { code: CODE } });
    await prisma.$disconnect();
  });

  it("2 aplicações concorrentes do mesmo cupom maxUses=1 → só 1 pode valer (5 rodadas)", async () => {
    let maxSuccess = 0;

    for (let round = 0; round < 5; round++) {
      await resetCoupon();

      const results = await Promise.allSettled([
        prisma.$transaction((tx) => applyCouponInTransaction(tx, CODE, 100)),
        prisma.$transaction((tx) => applyCouponInTransaction(tx, CODE, 100)),
      ]);
      const success = results.filter((r) => r.status === "fulfilled").length;
      maxSuccess = Math.max(maxSuccess, success);
    }

    // Uso único: no máximo 1 aplicação deve ter sucesso.
    expect(maxSuccess).toBe(1);
  });
});
