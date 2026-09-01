import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// UX-RBAC-01 — testes HOSTIS de autorização (B1.5 / doc 92). Sessão mockada p/ usuários
// REAIS (requireAuth lê role do banco); requireRole roda de verdade. Sem provider externo.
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
import { cancelSaleAction, reopenSaleAction, setSaleProgressAction } from "@/server/actions/sales";
import { openCashSessionAction, closeCashSessionAction } from "@/server/actions/cash";
import {
  approveOrderRequestAction, setOrderRequestStatusAction, markDepositPaidAction,
} from "@/server/actions/order-requests";

const PFX = "uxrbac-";
let adminId = "", operId = "", productId = "";
function as(id: string | null) { ses.userId = id; }

beforeAll(async () => {
  resetWaMock();
  adminId = (await prisma.user.upsert({ where: { email: `${PFX}a@t.local` }, update: { role: "ADMIN", active: true }, create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  operId = (await prisma.user.upsert({ where: { email: `${PFX}o@t.local` }, update: { role: "OPERADOR", active: true }, create: { email: `${PFX}o@t.local`, name: `${PFX}o`, passwordHash: "x", role: "OPERADOR" }, select: { id: true } })).id;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as any, salePrice: "10.00", totalCost: "3.0000", active: true }, select: { id: true } })).id;
  await prisma.cashMovement.deleteMany({}).catch(() => {});
  await prisma.cashSession.deleteMany({}).catch(() => {}); // DB de teste isolado — garante 0 sessão ABERTA
});
afterAll(async () => {
  await prisma.cashMovement.deleteMany({ where: { session: { openedById: { in: [adminId, operId] } } } }).catch(() => {});
  await prisma.cashSession.deleteMany({ where: { openedById: { in: [adminId, operId] } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

async function mkConcludedSale() {
  return prisma.sale.create({ data: { customerName: `${PFX}s`, source: "LOJA", status: "CONCLUIDA", totalRevenue: "10.00", totalPaid: "10.00", closedAt: new Date() }, select: { id: true } });
}
async function mkOpenSale() {
  return prisma.sale.create({ data: { customerName: `${PFX}s`, source: "LOJA", status: "ABERTA", totalRevenue: "10.00", totalPaid: "0" }, select: { id: true } });
}
async function mkPendingOR() {
  return prisma.orderRequest.create({ data: { customerName: `${PFX}o`, customerPhone: "5599", requestedFor: new Date(Date.now() + 864e5), deliveryMode: "PICKUP", status: "PENDENTE", source: "SITE", kind: "SEMANAL", items: { create: [{ productId, quantity: 1, unitPriceSnapshot: "10.00" }] } }, select: { id: true } });
}

describe("UX-RBAC-01 — Sale actions", () => {
  it("cancelSale: OPERADOR NEGADO · ADMIN OK", async () => {
    const s = await mkConcludedSale();
    as(operId);
    const denied = await cancelSaleAction(s.id, "x");
    expect(denied.ok).toBe(false);
    as(adminId);
    const ok = await cancelSaleAction(s.id, "x");
    expect(ok.ok).toBe(true);
  });
  it("reopenSale: OPERADOR NEGADO (gate ADMIN antes de qualquer efeito)", async () => {
    const s = await mkConcludedSale();
    as(operId);
    expect((await reopenSaleAction(s.id)).ok).toBe(false);
  });
  it("setSaleProgress: OPERADOR OK (cozinha/tracking)", async () => {
    const s = await mkOpenSale();
    as(operId);
    expect((await setSaleProgressAction(s.id, { progress: "PRONTO" })).ok).toBe(true);
  });
  it("sem sessão → negado", async () => {
    const s = await mkConcludedSale();
    as(null);
    expect((await cancelSaleAction(s.id, "x")).ok).toBe(false);
  });
});

describe("UX-RBAC-01 — Encomenda actions", () => {
  it("aprovar (PENDENTE) + avançar EM_PRODUCAO: OPERADOR OK", async () => {
    const or = await mkPendingOR();
    as(operId);
    const ap = await approveOrderRequestAction(or.id, {});
    expect(ap.ok).toBe(true);
    const prod = await setOrderRequestStatusAction(or.id, "EM_PRODUCAO" as any);
    expect(prod.ok).toBe(true);
  });
  it("CANCELADA: OPERADOR NEGADO · ADMIN OK; markDepositPaid: OPERADOR NEGADO", async () => {
    const or = await mkPendingOR();
    as(operId);
    await approveOrderRequestAction(or.id, {});
    await setOrderRequestStatusAction(or.id, "EM_PRODUCAO" as any);
    const denied = await setOrderRequestStatusAction(or.id, "CANCELADA" as any);
    expect(denied.ok).toBe(false); // cancelar após efeitos = ADMIN
    expect((await markDepositPaidAction(or.id)).ok).toBe(false); // financeiro = ADMIN
    as(adminId);
    expect((await setOrderRequestStatusAction(or.id, "CANCELADA" as any)).ok).toBe(true);
  });
});

describe("UX-RBAC-01 — Caixa", () => {
  it("abrir e fechar caixa corrente: OPERADOR OK", async () => {
    as(operId);
    const open = await openCashSessionAction({ openingFloat: 100 });
    expect(open.ok).toBe(true);
    const sess = await prisma.cashSession.findFirstOrThrow({ where: { status: "ABERTA" }, select: { id: true } });
    const close = await closeCashSessionAction(sess.id, { countedCash: 100 });
    expect(close.ok).toBe(true);
  });
});
