/**
 * AI-02 3.2 — semântica de execução: política de erro por CLASSE de tool.
 *
 *   TRANSACTIONAL_DB / IDEMPOTENT : {ok:false} (rollback comprovado) → FAILED
 *   EXTERNAL_SIDE_EFFECT / UNKNOWN: {ok:false} OU throw/timeout        → NEEDS_REVIEW
 *   qualquer classe               : throw/timeout                      → NEEDS_REVIEW
 *
 * NEEDS_REVIEW nunca volta a PENDING nem é reexecutada. Postgres staging (5544).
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
import { sendText } from "@/server/services/whatsapp.service";
import {
  proposeToolApproval,
  approveAction,
  expirePendingActions,
  sweepStuckExecuting,
  type Approver,
} from "@/server/services/ai-action.service";
import {
  classifyTool,
  failureStatusFor,
  TOOL_EXECUTION_SEMANTICS,
} from "@/server/ai/tool-execution-semantics";

const PFX = "ai02s-";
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
const proposeCancel = (saleId: string) => proposeToolApproval({ toolName: "cancel_sale", args: { saleId }, requestedById: adminId }).then((p) => p.id);
const proposeSendWa = (message: string) => proposeToolApproval({ toolName: "send_whatsapp_message", args: { customerId, message }, requestedById: adminId }).then((p) => p.id);
const proposeDraw = (raffleId: string) => proposeToolApproval({ toolName: "draw_raffle", args: { raffleId }, requestedById: adminId }).then((p) => p.id);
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
  const a = await prisma.user.create({ data: { name: `${PFX}Admin`, email: `${PFX}a@x.local`, passwordHash: "x", role: "ADMIN", active: true }, select: { id: true } });
  adminId = a.id;
  const c = await prisma.customer.create({ data: { name: `${PFX}Cliente`, phone: `5511${Math.floor(Math.random() * 1e8)}` }, select: { id: true } });
  customerId = c.id;
  const p = await prisma.product.create({ data: { name: `${PFX}Produto`, category: "EXTRAS" as never, salePrice: "10.00", totalCost: "3.00", active: true }, select: { id: true } });
  productId = p.id;
});

afterEach(() => {
  vi.mocked(sendText).mockReset();
  vi.mocked(sendText).mockResolvedValue({ status: "SENT", logId: "x" } as never);
});

afterAll(async () => {
  await clearFixtures();
  await prisma.$disconnect();
});

describe("AI-02 3.2 — matriz de classificação", () => {
  it("as 10 tools destrutivas estão classificadas e batem com a auditoria", () => {
    expect(Object.keys(TOOL_EXECUTION_SEMANTICS)).toHaveLength(10);
    expect(classifyTool("cancel_sale")).toBe("TRANSACTIONAL_DB");
    expect(classifyTool("register_stock_movement")).toBe("TRANSACTIONAL_DB");
    expect(classifyTool("update_product_price")).toBe("TRANSACTIONAL_DB");
    expect(classifyTool("update_combo_price")).toBe("TRANSACTIONAL_DB");
    expect(classifyTool("update_ingredient_cost")).toBe("TRANSACTIONAL_DB");
    expect(classifyTool("set_product_active")).toBe("IDEMPOTENT");
    expect(classifyTool("set_combo_active")).toBe("IDEMPOTENT");
    expect(classifyTool("set_ingredient_active")).toBe("IDEMPOTENT");
    expect(classifyTool("send_whatsapp_message")).toBe("EXTERNAL_SIDE_EFFECT");
    expect(classifyTool("draw_raffle")).toBe("UNKNOWN");
    // desconhecida → UNKNOWN (default seguro)
    expect(classifyTool("qualquer_outra")).toBe("UNKNOWN");
  });

  it("failureStatusFor: throw sempre NEEDS_REVIEW; soft depende da classe", () => {
    expect(failureStatusFor("cancel_sale", "soft")).toBe("FAILED");
    expect(failureStatusFor("set_product_active", "soft")).toBe("FAILED");
    expect(failureStatusFor("send_whatsapp_message", "soft")).toBe("NEEDS_REVIEW");
    expect(failureStatusFor("draw_raffle", "soft")).toBe("NEEDS_REVIEW");
    expect(failureStatusFor("cancel_sale", "thrown")).toBe("NEEDS_REVIEW");
    expect(failureStatusFor("send_whatsapp_message", "thrown")).toBe("NEEDS_REVIEW");
  });
});

describe("AI-02 3.2 — política de erro em execução", () => {
  it("1) efeito externo + timeout (throw) → NEEDS_REVIEW", async () => {
    vi.mocked(sendText).mockRejectedValueOnce(new Error("timeout do gateway WhatsApp"));
    const id = await proposeSendWa("promo pontual");
    await expect(approveAction(id, admin())).rejects.toThrow();
    const a = await appr(id);
    expect(a!.status).toBe("NEEDS_REVIEW");
    expect(a!.failedAt).not.toBeNull();
  });

  it("1b) efeito externo com {ok:false} (envio FAILED) → NEEDS_REVIEW (não FAILED)", async () => {
    vi.mocked(sendText).mockResolvedValueOnce({ status: "FAILED", error: "conexão recusada" } as never);
    const id = await proposeSendWa("promo pontual");
    await expect(approveAction(id, admin())).rejects.toThrow();
    expect((await appr(id))!.status).toBe("NEEDS_REVIEW");
  });

  it("2) mutação DB transacional com rollback comprovado ({ok:false}) → FAILED", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);
    // cancela fora de banda → cancelSale lança BusinessError; a tool devolve {ok:false}
    await prisma.sale.update({ where: { id: saleId }, data: { status: "CANCELADA" } });
    await expect(approveAction(id, admin())).rejects.toThrow();
    expect((await appr(id))!.status).toBe("FAILED");
  });

  it("2b) UNKNOWN (draw_raffle) com {ok:false} → NEEDS_REVIEW (conservador)", async () => {
    const id = await proposeDraw("rifa-inexistente-xyz");
    await expect(approveAction(id, admin())).rejects.toThrow();
    expect((await appr(id))!.status).toBe("NEEDS_REVIEW");
  });

  it("3) NEEDS_REVIEW nunca volta a PENDING (expire/sweep não tocam)", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);
    await prisma.aiActionApproval.update({ where: { id }, data: { status: "NEEDS_REVIEW", failedAt: new Date() } });

    await expirePendingActions();
    await sweepStuckExecuting(0); // varre tudo agressivamente
    const a = await appr(id);
    expect(a!.status, "sweep/expire não regridem NEEDS_REVIEW").toBe("NEEDS_REVIEW");
  });

  it("4) nenhuma ação NEEDS_REVIEW é reexecutada", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);
    await prisma.aiActionApproval.update({ where: { id }, data: { status: "NEEDS_REVIEW", failedAt: new Date() } });

    await expect(approveAction(id, admin())).rejects.toThrow();
    expect(await statusOf(saleId), "não pode ser executada").toBe("ABERTA");
    expect((await appr(id))!.status).toBe("NEEDS_REVIEW");
  });

  it("5) EXECUTING abandonada → sweep → NEEDS_REVIEW (sem reexecutar)", async () => {
    const saleId = await makeAbertaSale();
    const id = await proposeCancel(saleId);
    await prisma.aiActionApproval.update({
      where: { id },
      data: { status: "EXECUTING", executingAt: new Date(Date.now() - 60 * 60 * 1000), approvedById: adminId },
    });
    const res = await sweepStuckExecuting();
    expect(res.flagged).toBeGreaterThanOrEqual(1);
    expect((await appr(id))!.status).toBe("NEEDS_REVIEW");
    expect(await statusOf(saleId)).toBe("ABERTA");
  });
});
