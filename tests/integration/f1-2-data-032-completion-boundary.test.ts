/**
 * F1.2 — DATA-032 · CANONICAL SALE COMPLETION BOUNDARY.
 *
 * Regras (server-side, DB-current):
 *  A. Sale standalone só conclui pelo entrypoint genérico (`concludeSaleAction` → `concludeSale`) se
 *     satisfizer os invariantes canônicos, incluindo a quitação da F1.1 (`totalPaid ≥ totalRevenue`
 *     via `recomputeSaleTotals`; desconto EXPLÍCITO do PDV enviado na action reduz o restante).
 *  B. Sale vinculada a OrderRequest não pode ser concluída pelo entrypoint genérico — o lifecycle
 *     pertence à OrderRequest (`setOrderRequestStatus(ENTREGUE)`); fail-closed, sem delegação cega.
 *  Cancelada → negada. Já concluída → no-op idempotente (0 efeitos duplicados).
 *
 * Escrito ANTES do fix: RED contra 0fbce73 (linked bypass, unpaid/partial/PIX PENDING bypass).
 * Fixtures `f12-`; deltas locais. Banco real de staging (5544). NUNCA produção.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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
import { cancelSale, completeSaleManually, setSaleProgress } from "@/server/services/sales.service";
import { concludeSaleAction } from "@/server/actions/sales";
import { approveOrderRequest, setOrderRequestStatus } from "@/server/services/order-request.service";
import { resetWaMock, sendTextMock } from "./whatsapp-mock";

const PFX = "f12-";
const PHONE_PFX = "5599";
let adminId = "";
let operId = "";
let ingredientId = "";
let productId = "";
let customerId = "";
const UNPAID_RE = /n[aã]o (est[aá] )?paga|pagamento/i;
const LINKED_RE = /encomenda/i;

async function seed() {
  adminId = (await prisma.user.upsert({ where: { email: `${PFX}a@t.local` }, update: { role: "ADMIN", active: true }, create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  operId = (await prisma.user.upsert({ where: { email: `${PFX}o@t.local` }, update: { role: "OPERADOR", active: true }, create: { email: `${PFX}o@t.local`, name: `${PFX}o`, passwordHash: "x", role: "OPERADOR" }, select: { id: true } })).id;
  ingredientId = (await prisma.ingredient.create({ data: { name: `${PFX}ing`, category: "OUTRO" as never, unit: "KG" as never, unitCost: "1.0000" }, select: { id: true } })).id;
  await prisma.stockMovement.create({ data: { ingredientId, type: "ENTRADA", quantity: "500.0000", referenceType: `${PFX}seed` } });
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "20.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  const recipe = await prisma.recipe.create({ data: { productId }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: recipe.id, ingredientId, quantity: "1.0000", unit: "KG" as never, unitCostSnapshot: "1.0000", totalCost: "1.00" } });
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: `${PHONE_PFX}${String(Date.now()).slice(-8)}`, loyaltyPoints: 0 }, select: { id: true } })).id;
}
async function cleanup() {
  const ids = (await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((s) => s.id);
  await prisma.outboundNotification.deleteMany({ where: { OR: [{ aggregateId: { in: ids } }, { recipient: { startsWith: PHONE_PFX } }] } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.onlinePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.stockMovement.deleteMany({ where: { OR: [{ referenceId: { in: ids } }, { referenceType: `${PFX}seed` }] } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
  const evIds = (await prisma.salesEvent.findMany({ where: { name: { startsWith: PFX } }, select: { id: true } })).map((e) => e.id);
  await prisma.salesEventWindow.deleteMany({ where: { salesEventId: { in: evIds } } }).catch(() => {});
  await prisma.salesEventProduct.deleteMany({ where: { salesEventId: { in: evIds } } }).catch(() => {});
  await prisma.salesEvent.deleteMany({ where: { id: { in: evIds } } }).catch(() => {});
  await prisma.recipeItem.deleteMany({ where: { recipe: { product: { name: { startsWith: PFX } } } } }).catch(() => {});
  await prisma.recipe.deleteMany({ where: { product: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
}
beforeAll(async () => { resetWaMock(); await cleanup(); await seed(); });
afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

async function openSale(opts: { paid?: boolean | "partial"; withCustomer?: boolean; salesEventId?: string } = {}) {
  const sale = await prisma.sale.create({
    data: { status: "ABERTA", customerName: `${PFX}cli`, customerId: opts.withCustomer === false ? null : customerId, createdById: adminId, source: "LOJA", totalRevenue: "20.00", salesEventId: opts.salesEventId ?? null },
    select: { id: true },
  });
  await prisma.saleItem.create({ data: { saleId: sale.id, productId, quantity: "1.0000", unitPrice: "20.00", unitCost: "1.00", totalPrice: "20.00", totalCost: "1.00" } });
  if (opts.paid) {
    const amount = opts.paid === "partial" ? "10.00" : "20.00";
    await prisma.salePayment.create({ data: { saleId: sale.id, method: "DINHEIRO", amount, feePercent: "0", feeAmount: "0", netAmount: amount } });
    await prisma.sale.update({ where: { id: sale.id }, data: { totalPaid: amount, totalNet: amount } });
  }
  return sale.id;
}
async function linkedSale(): Promise<{ orId: string; saleId: string }> {
  const or = await prisma.orderRequest.create({
    data: { customerName: `${PFX}or`, customerPhone: `${PHONE_PFX}00000001`, customerId, requestedFor: new Date(Date.now() + 864e5), deliveryMode: "PICKUP", status: "PENDENTE", source: "SITE", kind: "SEMANAL", items: { create: [{ productId, quantity: 1, unitPriceSnapshot: "20.00" }] } },
    select: { id: true },
  });
  const appr = await approveOrderRequest(or.id, { adminNotes: null }, adminId);
  await setOrderRequestStatus(or.id, "EM_PRODUCAO", adminId);
  await setOrderRequestStatus(or.id, "PRONTA", adminId);
  return { orId: or.id, saleId: appr.saleId! };
}
const snap = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id }, select: { status: true, progress: true, closedAt: true, closedById: true, cancelledAt: true, totalPaid: true, totalDiscount: true } });
const orStatus = async (id: string) => (await prisma.orderRequest.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
const saidas = (id: string) => prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: id, type: "SAIDA" } });
const earns = (id: string) => prisma.loyaltyTransaction.count({ where: { saleId: id, type: "EARN" } });
const outboxFor = (id: string) => prisma.outboundNotification.count({ where: { aggregateType: "SALE", aggregateId: id } });
async function balance() {
  const rows = await prisma.stockMovement.findMany({ where: { ingredientId }, select: { type: true, quantity: true } });
  return rows.reduce((acc, r) => acc + (r.type === "ENTRADA" || r.type === "AJUSTE" ? 1 : -1) * Number(r.quantity), 0);
}
async function expectIntact(id: string, bal0: number, status = "ABERTA") {
  const s = await snap(id);
  expect(s.status).toBe(status);
  expect(s.closedAt).toBeNull();
  expect(await saidas(id)).toBe(0);
  expect(await earns(id)).toBe(0);
  expect(await balance()).toBe(bal0);
}
async function expectCanonical(id: string, byUserId: string | null, bal0: number) {
  const s = await snap(id);
  expect(s.status).toBe("CONCLUIDA");
  expect(s.closedAt).not.toBeNull();
  expect(s.closedById).toBe(byUserId);
  expect(await saidas(id)).toBe(1);
  expect(await earns(id)).toBe(1);
  expect(await balance()).toBe(bal0 - 1);
}

describe("DATA-032 · RED — bypass pelo entrypoint genérico (0fbce73)", () => {
  it("linked: OR PRONTA + Sale ABERTA → concludeSaleAction é NEGADA (dono = encomenda); Sale/OR intactas; 0 notificação", async () => {
    const { orId, saleId } = await linkedSale();
    resetWaMock(); // a fixture (aprovação) já emite o "aprovada" (OPS/MSG-03) — medimos a partir daqui
    const calls0 = sendTextMock.mock.calls.length;
    const bal0 = await balance();
    ses.userId = adminId;
    const res = await concludeSaleAction(saleId);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(LINKED_RE);
    await expectIntact(saleId, bal0);
    expect(await orStatus(orId)).toBe("PRONTA");
    expect(sendTextMock.mock.calls.length - calls0).toBe(0);
    expect(await outboxFor(saleId)).toBe(0);
    // service direto (request fabricado) também nega
    await expect(completeSaleManually(saleId, adminId)).rejects.toThrow(LINKED_RE);
  });

  it("unpaid standalone (0 SalePayment) → concludeSaleAction NEGADA (mesma quitação da F1.1); ABERTA, sem SAIDA/EARN/DRE", async () => {
    const id = await openSale();
    const bal0 = await balance();
    ses.userId = operId;
    const res = await concludeSaleAction(id);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(UNPAID_RE);
    await expectIntact(id, bal0);
    expect(String((await snap(id)).totalDiscount)).toBe("0");
  });

  it("partial (10 de 20) sem desconto explícito → NEGADA", async () => {
    const id = await openSale({ paid: "partial" });
    const bal0 = await balance();
    ses.userId = operId;
    const res = await concludeSaleAction(id);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(UNPAID_RE);
    await expectIntact(id, bal0);
  });

  it("PIX PENDING (OnlinePayment existe) → NEGADA; pagamento intocado", async () => {
    const id = await openSale();
    const p = await prisma.onlinePayment.create({ data: { saleId: id, asaasPaymentId: `${PFX}pix-${Date.now()}`, asaasCustomerId: `${PFX}cus`, customerId, billingType: "PIX" as never, value: "20.00", status: "PENDING", dueDate: new Date() }, select: { id: true } });
    const bal0 = await balance();
    ses.userId = adminId;
    const res = await concludeSaleAction(id);
    expect(res.ok).toBe(false);
    await expectIntact(id, bal0);
    expect((await prisma.onlinePayment.findUniqueOrThrow({ where: { id: p.id }, select: { status: true } })).status).toBe("PENDING");
  });
});

describe("DATA-032 · caminhos legítimos", () => {
  it("paid standalone → concludeSaleAction conclui canonicamente; closedById = ator autenticado", async () => {
    const id = await openSale({ paid: true });
    const bal0 = await balance();
    ses.userId = operId;
    const res = await concludeSaleAction(id);
    expect(res.ok).toBe(true);
    await expectCanonical(id, operId, bal0);
    expect(String((await snap(id)).totalDiscount)).toBe("0");
  });

  it("PDV: parcial (15 de 20) + desconto EXPLÍCITO de 5 enviado na action → conclui; totalDiscount = 5 (convenção do PDV preservada)", async () => {
    const id = await openSale();
    await prisma.salePayment.create({ data: { saleId: id, method: "PIX", amount: "15.00", feePercent: "0", feeAmount: "0", netAmount: "15.00" } });
    const bal0 = await balance();
    ses.userId = operId;
    const res = await concludeSaleAction(id, { discount: 5 });
    expect(res.ok).toBe(true);
    await expectCanonical(id, operId, bal0);
    const s = await snap(id);
    expect(String(s.totalPaid)).toBe("15");
    expect(String(s.totalDiscount)).toBe("5");
    // desconto explícito insuficiente NÃO conclui
    const id2 = await openSale({ paid: "partial" });
    const bal1 = await balance();
    const res2 = await concludeSaleAction(id2, { discount: 3 });
    expect(res2.ok).toBe(false);
    await expectIntact(id2, bal1);
  });

  it("já CONCLUIDA → concludeSaleAction é no-op seguro (ok, 0 SAIDA/EARN/notificação duplicados, closedAt/closedById preservados)", async () => {
    const id = await openSale({ paid: true });
    ses.userId = adminId;
    expect((await concludeSaleAction(id)).ok).toBe(true);
    const before = await snap(id);
    const bal0 = await balance();
    const ob0 = await outboxFor(id);
    ses.userId = operId;
    const res = await concludeSaleAction(id);
    expect(res.ok).toBe(true);
    const s = await snap(id);
    expect(s.closedAt?.getTime()).toBe(before.closedAt?.getTime());
    expect(s.closedById).toBe(adminId);
    expect(await saidas(id)).toBe(1);
    expect(await earns(id)).toBe(1);
    expect(await balance()).toBe(bal0);
    expect(await outboxFor(id)).toBe(ob0);
  });

  it("CANCELADA → concludeSaleAction NEGADA (não reabre, não conclui; PAY-10 intacto)", async () => {
    const id = await openSale({ paid: true });
    await cancelSale(id, adminId, "teste");
    const bal0 = await balance();
    ses.userId = adminId;
    const res = await concludeSaleAction(id);
    expect(res.ok).toBe(false);
    await expectIntact(id, bal0, "CANCELADA");
  });

  it("SalesEvent (pré-venda): Sale com salesEventId, sem OrderRequest, quitada → conclui como standalone (regra da encomenda NÃO se aplica)", async () => {
    const ev = await prisma.salesEvent.create({ data: { name: `${PFX}evento`, eventDate: new Date(), status: "DRAFT", opensAt: new Date(), closesAt: new Date(Date.now() + 864e5) }, select: { id: true } });
    const id = await openSale({ paid: true, salesEventId: ev.id });
    const bal0 = await balance();
    ses.userId = operId;
    const res = await concludeSaleAction(id);
    expect(res.ok).toBe(true);
    await expectCanonical(id, operId, bal0);
    const id2 = await openSale({ salesEventId: ev.id });
    const bal1 = await balance();
    expect((await concludeSaleAction(id2)).ok).toBe(false); // não paga → mesma quitação
    await expectIntact(id2, bal1);
  });

  it("encomenda: caminho canônico OR PRONTA → ENTREGUE continua concluindo a Sale (DATA-018 verde)", async () => {
    const { orId, saleId } = await linkedSale();
    const bal0 = await balance();
    await setOrderRequestStatus(orId, "ENTREGUE", adminId);
    expect(await orStatus(orId)).toBe("ENTREGUE");
    await expectCanonical(saleId, adminId, bal0);
  });
});

describe("DATA-032 · concorrência", () => {
  it("concludeSaleAction ×2 e ×5 (paga): conclusão 1×, SAIDA 1, EARN 1", async () => {
    for (const n of [2, 5]) {
      const id = await openSale({ paid: true });
      const bal0 = await balance();
      ses.userId = adminId;
      const r = await Promise.allSettled(Array.from({ length: n }, () => concludeSaleAction(id)));
      expect(r.filter((x) => x.status === "rejected").length).toBe(0);
      await expectCanonical(id, adminId, bal0);
    }
  });

  it("concludeSaleAction × setSaleProgress(ENTREGUE) (paga): efeitos 1×, estado final CONCLUIDA/ENTREGUE determinístico", async () => {
    const id = await openSale({ paid: true });
    const bal0 = await balance();
    ses.userId = adminId;
    const r = await Promise.allSettled([concludeSaleAction(id), setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: operId })]);
    expect(r.filter((x) => x.status === "rejected").length).toBe(0);
    const s = await snap(id);
    expect(s.status).toBe("CONCLUIDA");
    expect(s.progress).toBe("ENTREGUE");
    expect([adminId, operId]).toContain(s.closedById);
    expect(await saidas(id)).toBe(1);
    expect(await earns(id)).toBe(1);
    expect(await balance()).toBe(bal0 - 1);
  });

  it("linked: concludeSaleAction × setOrderRequestStatus(ENTREGUE): genérico perde/falha fechado; OR ENTREGUE, Sale CONCLUIDA 1×", async () => {
    const outcomes: string[] = [];
    for (let round = 0; round < 3; round++) {
      const { orId, saleId } = await linkedSale();
      const bal0 = await balance();
      ses.userId = adminId;
      const r = await Promise.allSettled([concludeSaleAction(saleId), setOrderRequestStatus(orId, "ENTREGUE", adminId)]);
      const generic = r[0].status === "fulfilled" ? (r[0].value as { ok: boolean }).ok : "rejected";
      const s = await snap(saleId);
      outcomes.push(`generic_ok=${generic} canonical=${r[1].status} → OR=${await orStatus(orId)} Sale=${s.status} saidas=${await saidas(saleId)} earn=${await earns(saleId)}`);
      expect(generic).toBe(false);
      expect(r[1].status).toBe("fulfilled");
      expect(await orStatus(orId)).toBe("ENTREGUE");
      await expectCanonical(saleId, adminId, bal0);
    }
    console.info(`[F1.2] linked action × OR complete:\n  ${outcomes.join("\n  ")}`);
  });
});
