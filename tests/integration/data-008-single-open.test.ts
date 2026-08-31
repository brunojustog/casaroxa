import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn(async () => ({ ok: true })) }));

import { prisma } from "@/lib/prisma";
import { createSalesEvent, setSalesEventStatus } from "@/server/services/sales-event.service";

/**
 * DATA-008 (fix) — invariante AT MOST ONE SalesEvent OPEN garantido pelo índice
 * único parcial `ux_salesevent_one_open` (WHERE status='OPEN'). Perdedor de corrida
 * recebe BusinessError amigável (nunca P2002 cru). 0 OPEN é válido.
 * REQUER a migration DATA-008 aplicada no banco de staging.
 */
const PFX = "data008-";
let adminId: string;
let productId: string;

async function mkDraft(tag: string): Promise<string> {
  return (await prisma.salesEvent.create({
    data: { name: `${PFX}${tag}`, eventDate: new Date(), status: "DRAFT", opensAt: new Date(Date.now() - 3600e3), closesAt: new Date(Date.now() + 3600e3), reservationTimeoutMinutes: 120 },
    select: { id: true },
  })).id;
}
async function openCount(): Promise<number> {
  return prisma.salesEvent.count({ where: { name: { startsWith: PFX }, status: "OPEN" } });
}
function formInput(tag: string, status: "DRAFT" | "OPEN") {
  return {
    name: `${PFX}${tag}`, eventDate: new Date(), description: null, status,
    opensAt: new Date(Date.now() - 3600e3), closesAt: new Date(Date.now() + 3600e3),
    reservationTimeoutMinutes: 120,
    products: [{ productId, comboId: null, quantityLimit: 10, unitPriceCents: null, displayOrder: 0 }],
    windows: [{ kind: "PICKUP" as any, label: "w", startsAt: new Date(), endsAt: new Date(Date.now() + 3600e3), capacity: 0, displayOrder: 0 }],
  } as any;
}
function reasons(r: PromiseSettledResult<unknown>[]): string[] {
  return r.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason?.message ?? (x as PromiseRejectedResult).reason));
}

async function clearEvents() {
  await prisma.salesEventProduct.deleteMany({ where: { salesEvent: { name: { startsWith: PFX } } } });
  await prisma.salesEventWindow.deleteMany({ where: { salesEvent: { name: { startsWith: PFX } } } });
  await prisma.salesEvent.deleteMany({ where: { name: { startsWith: PFX } } });
}

beforeAll(async () => {
  const { seedUsers } = await import("./fixtures");
  ({ adminId } = await seedUsers());
  await clearEvents();
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as any, salePrice: "10.00" }, select: { id: true } })).id;
});
afterAll(async () => {
  await clearEvents();
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.$disconnect();
});
beforeEach(clearEvents);

describe("DATA-008 (fix) — no máximo 1 SalesEvent OPEN", () => {
  it("(12) open×open: 20 DRAFT → setStatus(OPEN) concorrente → EXATAMENTE 1 OPEN / 1 sucesso", async () => {
    const ids = await Promise.all(Array.from({ length: 20 }, (_, i) => mkDraft(`N${i}`)));
    const r = await Promise.allSettled(ids.map((id) => setSalesEventStatus(id, "OPEN" as any)));
    const ok = r.filter((x) => x.status === "fulfilled").length;
    expect(ok).toBe(1);
    expect(await openCount()).toBe(1);
    // todos os perdedores → BusinessError amigável (nunca P2002 cru)
    for (const m of reasons(r)) expect(m).toMatch(/aberta/i);
    expect(reasons(r).some((m) => /P2002|Unique constraint/i.test(m))).toBe(false);
  });

  it("(11) create×create: 20 createSalesEvent(OPEN) concorrentes → EXATAMENTE 1 OPEN", async () => {
    const r = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => createSalesEvent(formInput(`C${i}`, "OPEN"), adminId)));
    const ok = r.filter((x) => x.status === "fulfilled").length;
    expect(ok).toBe(1);
    expect(await openCount()).toBe(1);
    for (const m of reasons(r)) expect(m).toMatch(/aberta/i);
    expect(reasons(r).some((m) => /P2002|Unique constraint/i.test(m))).toBe(false);
  });

  it("(13) OPEN existente + abrir B → A continua OPEN, B recusado, BusinessError, zero efeito parcial", async () => {
    const a = await mkDraft("A");
    await setSalesEventStatus(a, "OPEN" as any);
    const b = await mkDraft("B");
    await expect(setSalesEventStatus(b, "OPEN" as any)).rejects.toThrow(/aberta/i);
    expect((await prisma.salesEvent.findUniqueOrThrow({ where: { id: a }, select: { status: true } })).status).toBe("OPEN");
    expect((await prisma.salesEvent.findUniqueOrThrow({ where: { id: b }, select: { status: true } })).status).toBe("DRAFT");
    expect(await openCount()).toBe(1);
  });

  it("(14) 0 OPEN permitido: fechar o único OPEN → OPEN count = 0 (operação válida)", async () => {
    const a = await mkDraft("A");
    await setSalesEventStatus(a, "OPEN" as any);
    expect(await openCount()).toBe(1);
    await setSalesEventStatus(a, "CLOSED" as any);
    expect(await openCount()).toBe(0);
    // e pode reabrir depois (nenhum outro OPEN)
    await setSalesEventStatus(a, "OPEN" as any);
    expect(await openCount()).toBe(1);
  });

  it("(15) unique não interfere em status não-OPEN: vários DRAFT/CLOSED/CANCELLED coexistem", async () => {
    const d1 = await mkDraft("D1"); const d2 = await mkDraft("D2");
    const c1 = await mkDraft("C1"); const c2 = await mkDraft("C2");
    await setSalesEventStatus(c1, "CLOSED" as any);
    await setSalesEventStatus(c2, "CLOSED" as any);
    const x1 = await mkDraft("X1"); const x2 = await mkDraft("X2");
    await setSalesEventStatus(x1, "CANCELLED" as any);
    await setSalesEventStatus(x2, "CANCELLED" as any);
    void d1; void d2;
    const draft = await prisma.salesEvent.count({ where: { name: { startsWith: PFX }, status: "DRAFT" } });
    const closed = await prisma.salesEvent.count({ where: { name: { startsWith: PFX }, status: "CLOSED" } });
    const cancelled = await prisma.salesEvent.count({ where: { name: { startsWith: PFX }, status: "CANCELLED" } });
    expect(draft).toBe(2); expect(closed).toBe(2); expect(cancelled).toBe(2);
    expect(await openCount()).toBe(0);
  });
});
