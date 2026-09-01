import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// UX-RBAC-02 — least-privilege em ações pré-existentes de rotas já operator-allowed.
// Sessão mockada p/ usuários REAIS; requireRole real. Provider externo mockado.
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
import { deleteCustomerAction, sendBirthdayCouponWhatsAppAction } from "@/server/actions/customers";
import { cancelInventoryAction, closeInventoryAction } from "@/server/actions/inventories";
import { registerStockMovementAction } from "@/server/actions/stock";

const PFX = "uxrbac2-";
let adminId = "", operId = "", ingId = "";
function as(id: string | null) { ses.userId = id; }

beforeAll(async () => {
  resetWaMock();
  adminId = (await prisma.user.upsert({ where: { email: `${PFX}a@t.local` }, update: { role: "ADMIN", active: true }, create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  operId = (await prisma.user.upsert({ where: { email: `${PFX}o@t.local` }, update: { role: "OPERADOR", active: true }, create: { email: `${PFX}o@t.local`, name: `${PFX}o`, passwordHash: "x", role: "OPERADOR" }, select: { id: true } })).id;
  ingId = (await prisma.ingredient.create({ data: { name: `${PFX}i`, category: "OUTRO" as any, unit: "KG" as any, unitCost: "1.0000" }, select: { id: true } })).id;
});
afterAll(async () => {
  await prisma.stockMovement.deleteMany({ where: { ingredient: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.inventoryItem.deleteMany({ where: { inventory: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.inventory.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.coupon.deleteMany({ where: { description: { contains: PFX } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

const mkCustomer = (extra: any = {}) => prisma.customer.create({ data: { name: `${PFX}c`, phone: `5599${Math.floor(1e6 + Math.random() * 8e6)}`, loyaltyPoints: 0, ...extra }, select: { id: true } });
const mkInventory = () => prisma.inventory.create({ data: { name: `${PFX}inv`, status: "ABERTA", createdById: adminId }, select: { id: true } });
const mv = (type: string) => ({ ingredientId: ingId, type, quantity: 1 });

describe("UX-RBAC-02 — deleteCustomer (hard delete → ADMIN)", () => {
  it("OPERADOR NEGADO", async () => {
    const c = await mkCustomer();
    as(operId);
    expect((await deleteCustomerAction(c.id)).ok).toBe(false);
  });
  it("ADMIN OK (cliente sem venda)", async () => {
    const c = await mkCustomer();
    as(adminId);
    expect((await deleteCustomerAction(c.id)).ok).toBe(true);
  });
});

describe("UX-RBAC-02 — inventário (cancel/close → ADMIN)", () => {
  it("cancelInventory: OPERADOR NEGADO · ADMIN OK", async () => {
    const inv = await mkInventory();
    as(operId);
    expect((await cancelInventoryAction(inv.id)).ok).toBe(false);
    as(adminId);
    expect((await cancelInventoryAction(inv.id)).ok).toBe(true);
  });
  it("closeInventory (gera AJUSTE/PERDA no ledger): OPERADOR NEGADO · ADMIN OK", async () => {
    const inv = await mkInventory();
    // 1 item contado (close exige >=1 countedQuantity) — divergência gera AJUSTE/PERDA.
    await prisma.inventoryItem.create({ data: { inventoryId: inv.id, ingredientId: ingId, expectedQuantity: "5.0000", countedQuantity: "4.0000", unitCostSnapshot: "1.0000", countedById: adminId, countedAt: new Date() } });
    as(operId);
    expect((await closeInventoryAction(inv.id)).ok).toBe(false); // gate ADMIN antes de tocar o ledger
    as(adminId);
    expect((await closeInventoryAction(inv.id)).ok).toBe(true);
  });
});

describe("UX-RBAC-02 — registerStockMovement (por tipo)", () => {
  it("PERDA: OPERADOR OK + ator (userId) registrado", async () => {
    as(operId);
    const r = await registerStockMovementAction(mv("PERDA"));
    expect(r.ok).toBe(true);
    const last = await prisma.stockMovement.findFirst({ where: { ingredientId: ingId, type: "PERDA" }, orderBy: { createdAt: "desc" }, select: { userId: true } });
    expect(last?.userId).toBe(operId);
  });
  it("AJUSTE: OPERADOR NEGADO · ADMIN OK", async () => {
    as(operId);
    expect((await registerStockMovementAction(mv("AJUSTE"))).ok).toBe(false);
    as(adminId);
    expect((await registerStockMovementAction(mv("AJUSTE"))).ok).toBe(true);
  });
  it("ENTRADA/SAIDA: OPERADOR NEGADO (primitives canônicas Compras/Sale)", async () => {
    as(operId);
    expect((await registerStockMovementAction(mv("ENTRADA"))).ok).toBe(false);
    expect((await registerStockMovementAction(mv("SAIDA"))).ok).toBe(false);
  });
});

describe("UX-RBAC-02 — birthday WhatsApp (marketing → ADMIN)", () => {
  it("OPERADOR NEGADO · ADMIN OK", async () => {
    const c = await mkCustomer({ birthday: new Date("1990-03-15") });
    as(operId);
    expect((await sendBirthdayCouponWhatsAppAction(c.id)).ok).toBe(false);
    as(adminId);
    expect((await sendBirthdayCouponWhatsAppAction(c.id)).ok).toBe(true);
  });
});

describe("UX-RBAC-02 — sem sessão", () => {
  it("todas negadas", async () => {
    const c = await mkCustomer();
    as(null);
    expect((await deleteCustomerAction(c.id)).ok).toBe(false);
    expect((await registerStockMovementAction(mv("PERDA"))).ok).toBe(false);
  });
});
