/**
 * AI-02/AI-04 — protocolo de aprovação em duas etapas: binding, uso único,
 * concorrência e revalidação na execução. Cenários 4–13 do plano.
 *
 * Exercita `proposeToolApproval` + `approveAction` REAIS contra Postgres de
 * staging (5544). Asaas/WhatsApp/next-auth stubados. A tool destrutiva usada é
 * `cancel_sale` (efeito verificável: venda ABERTA → CANCELADA).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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
import { proposeToolApproval, approveAction, type Approver } from "@/server/services/ai-action.service";
import { argsHash } from "@/server/ai/args-hash";

const PFX = "ai02b-";
let adminId: string;
let customerId: string;
let productId: string;

const admin = (): Approver => ({ id: adminId, role: "ADMIN", active: true });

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

async function proposeCancel(saleId: string): Promise<string> {
  const p = await proposeToolApproval({
    toolName: "cancel_sale",
    args: { saleId },
    requestedById: adminId,
  });
  return p.id;
}

const statusOf = (id: string) => prisma.sale.findUnique({ where: { id }, select: { status: true } }).then((s) => s?.status);
const apprStatus = (id: string) => prisma.aiActionApproval.findUnique({ where: { id }, select: { status: true } }).then((a) => a?.status);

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
  const a = await prisma.user.create({
    data: { name: `${PFX}Admin`, email: `${PFX}admin@x.local`, passwordHash: "x", role: "ADMIN", active: true },
    select: { id: true },
  });
  adminId = a.id;
  const c = await prisma.customer.create({
    data: { name: `${PFX}Cliente`, phone: `5511${Math.floor(Math.random() * 1e8)}` },
    select: { id: true },
  });
  customerId = c.id;
  const p = await prisma.product.create({
    data: { name: `${PFX}Produto`, category: "EXTRAS" as never, salePrice: "10.00", totalCost: "3.00", active: true },
    select: { id: true },
  });
  productId = p.id;
});

afterAll(async () => {
  await clearFixtures();
  await prisma.$disconnect();
});

describe("AI-02 — protocolo de aprovação (binding + uso único + concorrência)", () => {
  it("4) replay: aprovar 2× → 1º executa, 2º é negado (uso único)", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);

    const first = await approveAction(id, admin());
    expect(first.status).toBe("EXECUTED");
    expect(await statusOf(saleId)).toBe("CANCELADA");

    await expect(approveAction(id, admin())).rejects.toThrow();
    expect(await apprStatus(id)).toBe("EXECUTED"); // não regrediu / não re-executou
  });

  it("6) confirmação de OUTRA ação (argsHash de outra) → negada", async () => {
    const saleA = await makeAbertaSale();
    const saleB = await makeAbertaSale();
    const idA = await proposeCancel(saleA);
    const otherHash = argsHash({ saleId: saleB });

    await expect(approveAction(idA, admin(), { expectArgsHash: otherHash })).rejects.toThrow();
    expect(await statusOf(saleA)).toBe("ABERTA");
    expect(await apprStatus(idA)).toBe("PENDING"); // não consumida
  });

  it("7) confirmador OPERADOR não herda o privilégio do proponente ADMIN → negado", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId); // requestedBy = ADMIN

    await expect(approveAction(id, { id: adminId, role: "OPERADOR", active: true })).rejects.toThrow();
    expect(await statusOf(saleId)).toBe("ABERTA");
    expect(await apprStatus(id)).toBe("PENDING");
  });

  it("8) confirmação expirada → negada (status vira EXPIRED)", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);
    await prisma.aiActionApproval.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });

    await expect(approveAction(id, admin())).rejects.toThrow();
    expect(await statusOf(saleId)).toBe("ABERTA");
    expect(await apprStatus(id)).toBe("EXPIRED");
  });

  it("9) concorrência: 10 confirmações simultâneas da MESMA proposta → exatamente 1 efeito", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);

    const results = await Promise.allSettled(Array.from({ length: 10 }, () => approveAction(id, admin())));
    const fulfilled = results.filter((r) => r.status === "fulfilled").length;
    const rejected = results.filter((r) => r.status === "rejected").length;

    expect(fulfilled, "exatamente 1 confirmação vence o claim atômico").toBe(1);
    expect(rejected).toBe(9);
    expect(await apprStatus(id)).toBe("EXECUTED");
    expect(await statusOf(saleId)).toBe("CANCELADA");
  });

  it("10) role muda ADMIN→OPERADOR antes de executar → negado", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);

    await expect(approveAction(id, { id: adminId, role: "OPERADOR", active: true })).rejects.toThrow();
    expect(await statusOf(saleId)).toBe("ABERTA");
    expect(await apprStatus(id)).toBe("PENDING");
  });

  it("11) usuário desativado depois da aprovação → negado", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);

    await expect(approveAction(id, { id: adminId, role: "ADMIN", active: false })).rejects.toThrow();
    expect(await statusOf(saleId)).toBe("ABERTA");
    expect(await apprStatus(id)).toBe("PENDING");
  });

  it("12) argumentos alterados depois da proposta (payload adulterado) → negado", async () => {
    const saleA = await makeAbertaSale();
    const saleB = await makeAbertaSale();
    const id = await proposeCancel(saleA);
    // Adultera o alvo sem recalcular o argsHash (como um atacante faria no banco):
    await prisma.aiActionApproval.update({ where: { id }, data: { payload: { saleId: saleB } } });

    await expect(approveAction(id, admin())).rejects.toThrow();
    expect(await statusOf(saleA)).toBe("ABERTA");
    expect(await statusOf(saleB)).toBe("ABERTA");
  });

  it("13) mesma approval usada para OUTRA tool → negada", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);

    await expect(approveAction(id, admin(), { expectToolName: "draw_raffle" })).rejects.toThrow();
    expect(await statusOf(saleId)).toBe("ABERTA");
    expect(await apprStatus(id)).toBe("PENDING");
  });
});
