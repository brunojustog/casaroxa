/**
 * AI-02 3.1 (hardening) — TTL curto, máquina de estados explícita
 * (PENDING→EXECUTING→EXECUTED / FAILED / NEEDS_REVIEW), ownership pessoal e
 * não-reexecução de ação já reivindicada.
 *
 * Postgres de staging (5544). Asaas/WhatsApp/next-auth stubados.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
});
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn().mockResolvedValue({ status: "SENT", logId: "x" }),
  sendWhatsappMessage: vi.fn().mockResolvedValue({ ok: true }),
  getWhatsappStatus: vi.fn().mockResolvedValue({ connected: true }),
}));

import { prisma } from "@/lib/prisma";
import {
  proposeToolApproval,
  approveAction,
  sweepStuckExecuting,
  APPROVAL_TTL_MINUTES,
  type Approver,
} from "@/server/services/ai-action.service";

const PFX = "ai02h-";
let adminAId: string;
let adminBId: string;
let customerId: string;
let productId: string;

const adminA = (): Approver => ({ id: adminAId, role: "ADMIN", active: true });
const adminB = (): Approver => ({ id: adminBId, role: "ADMIN", active: true });

async function makeAbertaSale(): Promise<string> {
  const s = await prisma.sale.create({
    data: {
      status: "ABERTA",
      customerName: `${PFX}alvo`,
      customerId,
      totalRevenue: "10.00",
      items: { create: { productId, quantity: "1.0000", unitPrice: "10.00", unitCost: "3.00", totalPrice: "10.00", totalCost: "3.00" } },
    },
    select: { id: true },
  });
  return s.id;
}
async function proposeCancel(saleId: string, requestedById = adminAId): Promise<string> {
  const p = await proposeToolApproval({ toolName: "cancel_sale", args: { saleId }, requestedById });
  return p.id;
}
const statusOf = (id: string) => prisma.sale.findUnique({ where: { id }, select: { status: true } }).then((s) => s?.status);
const appr = (id: string) => prisma.aiActionApproval.findUnique({ where: { id } });

async function clearFixtures() {
  await prisma.aiActionApproval.deleteMany({ where: { requestedBy: { email: { startsWith: PFX } } } });
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } });
}

beforeAll(async () => {
  await clearFixtures();
  const a = await prisma.user.create({ data: { name: `${PFX}A`, email: `${PFX}a@x.local`, passwordHash: "x", role: "ADMIN", active: true }, select: { id: true } });
  adminAId = a.id;
  const b = await prisma.user.create({ data: { name: `${PFX}B`, email: `${PFX}b@x.local`, passwordHash: "x", role: "ADMIN", active: true }, select: { id: true } });
  adminBId = b.id;
  const c = await prisma.customer.create({ data: { name: `${PFX}Cliente`, phone: `5511${Math.floor(Math.random() * 1e8)}` }, select: { id: true } });
  customerId = c.id;
  const p = await prisma.product.create({ data: { name: `${PFX}Produto`, category: "EXTRAS" as never, salePrice: "10.00", totalCost: "3.00", active: true }, select: { id: true } });
  productId = p.id;
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await clearFixtures();
  await prisma.$disconnect();
});

describe("AI-02 3.1 — TTL + máquina de estados + ownership", () => {
  it("TTL: default 10 min e expiresAt ≈ proposedAt + 10 min", async () => {
    expect(APPROVAL_TTL_MINUTES).toBe(10);
    const id = await proposeCancel(await makeAbertaSale());
    const a = await appr(id);
    const diffMin = (a!.expiresAt.getTime() - a!.proposedAt.getTime()) / 60000;
    expect(diffMin).toBeGreaterThan(9.5);
    expect(diffMin).toBeLessThan(10.5);
  });

  it("estados: PENDING→EXECUTING→EXECUTED (auditoria: executingAt + approvedById + executedAt)", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);
    expect((await appr(id))!.status).toBe("PENDING");

    const out = await approveAction(id, adminA());
    expect(out.status).toBe("EXECUTED");
    expect(await statusOf(saleId)).toBe("CANCELADA");

    const a = await appr(id);
    expect(a!.status).toBe("EXECUTED");
    expect(a!.executingAt, "passou por EXECUTING (executingAt gravado)").not.toBeNull();
    expect(a!.approvedById).toBe(adminAId);
    expect(a!.executedAt).not.toBeNull();
  });

  it("ownership: ADMIN A propõe, ADMIN B tenta aprovar → negado", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId, adminAId);

    await expect(approveAction(id, adminB())).rejects.toThrow();
    expect(await statusOf(saleId)).toBe("ABERTA");
    expect((await appr(id))!.status).toBe("PENDING"); // não consumida
  });

  it("já EXECUTING não reexecuta (ação reivindicada é intocável)", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);
    // Simula o processo que reivindicou o claim e caiu antes de terminar:
    await prisma.aiActionApproval.update({
      where: { id },
      data: { status: "EXECUTING", executingAt: new Date(), approvedById: adminAId },
    });

    await expect(approveAction(id, adminA())).rejects.toThrow();
    expect(await statusOf(saleId), "não pode ter sido executada").toBe("ABERTA");
    expect((await appr(id))!.status).toBe("EXECUTING");
  });

  it("crash/recovery: sweepStuckExecuting move EXECUTING travada → NEEDS_REVIEW (sem reexecutar)", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);
    // EXECUTING antiga (processo caiu há mais de EXECUTING_STUCK_MINUTES):
    await prisma.aiActionApproval.update({
      where: { id },
      data: { status: "EXECUTING", executingAt: new Date(Date.now() - 60 * 60 * 1000), approvedById: adminAId },
    });

    const res = await sweepStuckExecuting();
    expect(res.flagged).toBeGreaterThanOrEqual(1);
    const a = await appr(id);
    expect(a!.status).toBe("NEEDS_REVIEW");
    expect(a!.failedAt).not.toBeNull();
    expect(await statusOf(saleId), "sweep não executa").toBe("ABERTA");
  });

  it("política: falha CONHECIDA (BusinessError) → FAILED", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);
    // Cancela fora de banda → cancelSale lança BusinessError "já está cancelada".
    await prisma.sale.update({ where: { id: saleId }, data: { status: "CANCELADA" } });

    await expect(approveAction(id, adminA())).rejects.toThrow();
    const a = await appr(id);
    expect(a!.status).toBe("FAILED");
    expect(a!.failedAt).not.toBeNull();
  });

  it("política: erro INESPERADO (não-BusinessError) → NEEDS_REVIEW", async () => {
    const { TOOLS_BY_NAME } = await import("@/server/ai/tools");
    const tool = TOOLS_BY_NAME.get("cancel_sale")!;
    const spy = vi.spyOn(tool, "run").mockRejectedValue(new Error("falha de infra inesperada"));

    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);
    await expect(approveAction(id, adminA())).rejects.toThrow();

    const a = await appr(id);
    expect(a!.status).toBe("NEEDS_REVIEW");
    expect(a!.failedAt).not.toBeNull();
    spy.mockRestore();
  });
});
