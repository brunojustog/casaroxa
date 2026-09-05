import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// B2.5 (doc 98) — RBAC do orchestrator: ações normais = OPERADOR+ADMIN, sem sessão negado.
// O orchestrator NÃO é bypass (não expõe CANCEL/REOPEN). Sessão mockada; requireRole real.
const ses = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/server/auth", () => ({
  auth: async () => (ses.userId ? { user: { id: ses.userId } } : null),
  signOut: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/server/services/whatsapp.service", async (orig) =>
  (await import("./whatsapp-mock")).whatsappMockFactory(orig),
);

import { prisma } from "@/lib/prisma";
import { resetWaMock } from "./whatsapp-mock";
import { advanceOperationalOrderAction } from "@/server/actions/operational-orders";

const PFX = "opordrbac-";
let adminId = "", operId = "", productId = "";
function as(id: string | null) { ses.userId = id; }

async function mkSale() {
  const s = await prisma.sale.create({ data: { source: "LOJA", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s`, totalRevenue: "10.00", totalPaid: "0", items: { create: [{ productId, quantity: 1, unitPrice: "10.00", unitCost: "3.0000", totalPrice: "10.00", totalCost: "3.0000" }] } }, select: { id: true } });
  return s.id;
}

beforeAll(async () => {
  resetWaMock();
  adminId = (await prisma.user.upsert({ where: { email: `${PFX}a@t.local` }, update: { role: "ADMIN", active: true }, create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  operId = (await prisma.user.upsert({ where: { email: `${PFX}o@t.local` }, update: { role: "OPERADOR", active: true }, create: { email: `${PFX}o@t.local`, name: `${PFX}o`, passwordHash: "x", role: "OPERADOR" }, select: { id: true } })).id;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as any, salePrice: "10.00", totalCost: "3.0000", active: true }, select: { id: true } })).id;
});
afterAll(async () => {
  await prisma.outboundNotification.deleteMany({ where: { aggregateType: "SALE", message: { contains: `#` } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

describe("B2.5 — advanceOperationalOrderAction RBAC", () => {
  it("sem sessão → NEGADO", async () => {
    const id = await mkSale();
    as(null);
    expect((await advanceOperationalOrderAction({ canonicalId: `sale:${id}`, action: "MARK_READY" })).ok).toBe(false);
  });

  it("OPERADOR → PERMITIDO (ação operacional normal)", async () => {
    const id = await mkSale();
    as(operId);
    expect((await advanceOperationalOrderAction({ canonicalId: `sale:${id}`, action: "MARK_READY" })).ok).toBe(true);
  });

  it("ADMIN → PERMITIDO", async () => {
    const id = await mkSale();
    as(adminId);
    expect((await advanceOperationalOrderAction({ canonicalId: `sale:${id}`, action: "MARK_READY" })).ok).toBe(true);
  });

  it("entrada inválida → NEGADO (validação)", async () => {
    as(adminId);
    expect((await advanceOperationalOrderAction({ canonicalId: "", action: "MARK_READY" })).ok).toBe(false);
    expect((await advanceOperationalOrderAction({ canonicalId: "sale:x", action: "FOO" as any })).ok).toBe(false);
  });
});
