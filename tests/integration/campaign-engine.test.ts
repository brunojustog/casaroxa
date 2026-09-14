import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});

import { prisma } from "@/lib/prisma";
import { campaignArm } from "@/server/services/campaign.service";
import { listCustomersForAudience } from "@/server/services/audience.service";

/**
 * Motor de campanha: randomização de braço (treatment/holdout) determinística
 * + nova audiência LOYALTY_COUPON_UNUSED.
 */

describe("campaignArm — split determinístico", () => {
  it("holdoutPercent=0 → todo mundo TREATMENT", () => {
    for (let i = 0; i < 50; i++) {
      expect(campaignArm(`c${i}`, "seed-x", 0)).toBe("TREATMENT");
    }
  });

  it("é determinístico (mesmos inputs → mesmo braço)", () => {
    for (let i = 0; i < 50; i++) {
      const a = campaignArm(`cust-${i}`, "seed-abc", 33);
      const b = campaignArm(`cust-${i}`, "seed-abc", 33);
      expect(a).toBe(b);
    }
  });

  it("seed diferente muda a alocação de pelo menos alguns", () => {
    let diffs = 0;
    for (let i = 0; i < 200; i++) {
      if (
        campaignArm(`k${i}`, "seedA", 33) !== campaignArm(`k${i}`, "seedB", 33)
      )
        diffs++;
    }
    expect(diffs).toBeGreaterThan(0);
  });

  it("proporção de holdout fica perto do alvo (33% ± 8pp em N=1000)", () => {
    let held = 0;
    const N = 1000;
    for (let i = 0; i < N; i++) {
      if (campaignArm(`id-${i}`, "seed-prop", 33) === "HOLDOUT") held++;
    }
    const pct = (held / N) * 100;
    expect(pct).toBeGreaterThan(25);
    expect(pct).toBeLessThan(41);
  });
});

const PFX = "campaudi-";

async function makeCustomerWithFidCoupon(opts: {
  suffix: string;
  optIn?: boolean;
  used?: boolean;
  expired?: boolean;
}): Promise<string> {
  const c = await prisma.customer.create({
    data: {
      name: `${PFX}${opts.suffix}`,
      phone: `${PFX}${opts.suffix}`,
      marketingOptIn: opts.optIn ?? true,
    },
    select: { id: true },
  });
  const cp = await prisma.coupon.create({
    data: {
      code: `FID_${PFX}${opts.suffix}`.slice(0, 30),
      description: `Resgate fidelidade — cliente ${c.id} [${PFX}]`,
      type: "FIXED",
      value: "10",
      maxUses: 1,
      minOrderAmount: "60",
      usedCount: opts.used ? 1 : 0,
      validUntil: new Date(
        Date.now() + (opts.expired ? -1 : 15) * 24 * 60 * 60 * 1000,
      ),
      active: true,
    },
    select: { id: true },
  });
  await prisma.loyaltyTransaction.create({
    data: {
      customerId: c.id,
      type: "REDEEM",
      points: 100,
      balanceAfter: 0,
      couponId: cp.id,
    },
  });
  return c.id;
}

async function clearAudi() {
  await prisma.loyaltyTransaction.deleteMany({
    where: { customer: { name: { startsWith: PFX } } },
  });
  await prisma.coupon.deleteMany({ where: { description: { contains: `[${PFX}]` } } });
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
}

describe("audiência LOYALTY_COUPON_UNUSED", () => {
  let elegivel: string;
  let usado: string;
  let optout: string;

  beforeAll(async () => {
    await clearAudi();
    elegivel = await makeCustomerWithFidCoupon({ suffix: "ok1" });
    usado = await makeCustomerWithFidCoupon({ suffix: "used1", used: true });
    optout = await makeCustomerWithFidCoupon({ suffix: "opt1", optIn: false });
  });

  afterAll(async () => {
    await clearAudi();
    await prisma.$disconnect();
  });

  it("inclui quem tem cupom FID válido/não usado e exclui usado/opt-out", async () => {
    const rows = await listCustomersForAudience("LOYALTY_COUPON_UNUSED");
    const ids = new Set(rows.map((r) => r.id));
    expect(ids.has(elegivel)).toBe(true);
    expect(ids.has(usado)).toBe(false);
    expect(ids.has(optout)).toBe(false);
  });

  it("exclui cupom expirado", async () => {
    const exp = await makeCustomerWithFidCoupon({
      suffix: "exp1",
      expired: true,
    });
    const rows = await listCustomersForAudience("LOYALTY_COUPON_UNUSED");
    expect(new Set(rows.map((r) => r.id)).has(exp)).toBe(false);
  });
});
