/**
 * F1.1 — TERMINAL SALE COMPLETION INVARIANT (DATA-031).
 *
 * Invariante (unidirecional): `Sale.progress = ENTREGUE` não pode coexistir com `Sale.status = ABERTA`
 * pelos caminhos corrigidos. Uma venda PURA (sem OrderRequest) que chega a ENTREGUE deve ser concluída
 * pela primitive canônica (`concludeSaleCore`: claim ABERTA→CONCLUIDA, SAIDA, EARN, closedAt/closedById)
 * na MESMA transação do progress; venda CANCELADA → fail-closed; venda VINCULADA a OrderRequest → fail-closed
 * (a conclusão pertence ao lifecycle da encomenda); venda já CONCLUIDA → só alinha o progress, zero efeito duplicado.
 *
 * Escrito ANTES do fix: RED contra 99f92a6 nos cenários "canônico"/"negado". Fixtures escopadas `f11-`; deltas locais.
 * Banco real de staging (5544). NUNCA produção.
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
import { cancelSale, concludeSale, concludeSaleCore, setSaleProgress } from "@/server/services/sales.service";
import { setSaleProgressAction } from "@/server/actions/sales";
import { approveOrderRequest, setOrderRequestStatus } from "@/server/services/order-request.service";
import { TOOLS } from "@/server/ai/tools";
import { resetWaMock, sendTextMock } from "./whatsapp-mock";
import { appendFileSync } from "node:fs";
const OUT = process.env.F11_OUT ?? "";
function record(line: string) { console.info(line); if (OUT) appendFileSync(OUT, line + "\n"); }

const PFX = "f11-";
let adminId = "";
let operId = "";
let ingredientId = "";
let productId = "";
let customerId = "";
const PHONE_PFX = "5597";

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
  await prisma.coupon.deleteMany({ where: { code: { startsWith: "FID_" }, sales: { none: {} }, customerReviews: { none: {} }, campaigns: { none: {} } , usedCount: 0, description: { contains: PFX } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.stockMovement.deleteMany({ where: { OR: [{ referenceId: { in: ids } }, { referenceType: `${PFX}seed` }] } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
  await prisma.recipeItem.deleteMany({ where: { recipe: { product: { name: { startsWith: PFX } } } } }).catch(() => {});
  await prisma.recipe.deleteMany({ where: { product: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
}
beforeAll(async () => { resetWaMock(); await cleanup(); await seed(); });
afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

/** paid: SalePayment DINHEIRO cobrindo a receita (R$ 20); partial: R$ 10; default (unpaid): nenhum SalePayment. */
async function openSale(opts: { withCustomer?: boolean; progress?: "NOVO" | "PRONTO"; paid?: boolean | "partial" } = {}) {
  const sale = await prisma.sale.create({
    data: { status: "ABERTA", customerName: `${PFX}cli`, customerId: opts.withCustomer ? customerId : null, progress: opts.progress ?? "NOVO", createdById: adminId, source: "LOJA", totalRevenue: "20.00" },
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
async function pendingPix(saleId: string) {
  return prisma.onlinePayment.create({ data: { saleId, asaasPaymentId: `${PFX}pix-${Date.now()}-${Math.random()}`, asaasCustomerId: `${PFX}cus`, customerId, billingType: "PIX" as never, value: "20.00", status: "PENDING", dueDate: new Date() }, select: { id: true } });
}
const UNPAID_RE = /n[aã]o (est[aá] )?paga|pagamento/i;
const snap = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id }, select: { status: true, progress: true, closedAt: true, closedById: true, cancelledAt: true, progressUpdatedAt: true } });
const saidas = (id: string) => prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: id, type: "SAIDA" } });
const ajustes = (id: string) => prisma.stockMovement.count({ where: { referenceId: id, type: "AJUSTE" } });
const earns = (id: string) => prisma.loyaltyTransaction.count({ where: { saleId: id, type: "EARN" } });
const reversals = (id: string) => prisma.loyaltyTransaction.count({ where: { saleId: id, type: "REVERSAL" } });
const outboxFor = (id: string) => prisma.outboundNotification.count({ where: { aggregateType: "SALE", aggregateId: id } });
async function balance() {
  const rows = await prisma.stockMovement.findMany({ where: { ingredientId }, select: { type: true, quantity: true } });
  return rows.reduce((acc, r) => acc + (r.type === "ENTRADA" || r.type === "AJUSTE" ? 1 : -1) * Number(r.quantity), 0);
}
async function expectCanonical(id: string, byUserId: string | null, bal0: number) {
  const s = await snap(id);
  expect(s.status).toBe("CONCLUIDA");
  expect(s.progress).toBe("ENTREGUE");
  expect(s.closedAt).not.toBeNull();
  expect(s.closedById).toBe(byUserId);
  expect(await saidas(id)).toBe(1);
  expect(await earns(id)).toBe(1);
  expect(await balance()).toBe(bal0 - 1);
}
const tool = () => TOOLS.find((t) => t.name === "update_sale_progress")!;

describe("F1.1 · venda PURA → ENTREGUE = conclusão canônica (RED antes do fix)", () => {
  it("service direto: ABERTA/NOVO → ENTREGUE ⇒ CONCLUIDA + ENTREGUE + closedAt + closedById + SAIDA×1 + EARN×1", async () => {
    const id = await openSale({ withCustomer: true, paid: true });
    const bal0 = await balance();
    await setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: adminId });
    await expectCanonical(id, adminId, bal0);
  });

  it("KDS / server action (OPERADOR autenticado, PRONTO → ENTREGUE): canônico, closedById = operador; RBAC server-side (anônimo negado)", async () => {
    const id = await openSale({ withCustomer: true, progress: "PRONTO", paid: true });
    const bal0 = await balance();
    ses.userId = null;
    const anon = await setSaleProgressAction(id, { progress: "ENTREGUE" });
    expect(anon.ok).toBe(false);
    expect((await snap(id)).status).toBe("ABERTA");
    ses.userId = operId;
    const res = await setSaleProgressAction(id, { progress: "ENTREGUE" });
    expect(res.ok).toBe(true);
    await expectCanonical(id, operId, bal0);
  });

  it("AI tool update_sale_progress (ctx.userId): canônico; sem rota privilegiada para ABERTA×ENTREGUE", async () => {
    const id = await openSale({ withCustomer: true, paid: true });
    const bal0 = await balance();
    const out = (await tool().run({ saleId: id, progress: "ENTREGUE" }, { userId: operId, userRole: "OPERADOR" })) as { ok: boolean; erro?: string };
    expect(out.ok).toBe(true);
    await expectCanonical(id, operId, bal0);
  });

  it("request fabricado sem ator (service sem opts): ainda canônico, closedById = null (documentado)", async () => {
    const id = await openSale({ paid: true });
    const bal0 = await balance();
    await setSaleProgress(id, { progress: "ENTREGUE" });
    const s = await snap(id);
    expect(s.status).toBe("CONCLUIDA");
    expect(s.closedById).toBeNull();
    expect(await saidas(id)).toBe(1);
    expect(await balance()).toBe(bal0 - 1);
  });

  it("estágios NÃO terminais continuam só progress (PRONTO não conclui; SALE_READY no outbox como antes)", async () => {
    const id = await openSale({ withCustomer: true });
    await setSaleProgress(id, { progress: "PRONTO" }, { byUserId: adminId });
    const s = await snap(id);
    expect(s.status).toBe("ABERTA");
    expect(s.progress).toBe("PRONTO");
    expect(await saidas(id)).toBe(0);
    expect(await outboxFor(id)).toBe(1); // SALE_READY (inalterado)
  });
});

describe("F1.1 · fail-closed e idempotência", () => {
  it("venda CANCELADA → ENTREGUE é NEGADO (não reabre, não ressuscita, não conclui, progress intacto)", async () => {
    const id = await openSale();
    await cancelSale(id, adminId, "teste");
    await expect(setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: adminId })).rejects.toThrow(/cancelad/i);
    const s = await snap(id);
    expect(s.status).toBe("CANCELADA");
    expect(s.progress).toBe("NOVO");
    expect(s.closedAt).toBeNull();
    expect(await saidas(id)).toBe(0);
    const viaAction = (ses.userId = adminId, await setSaleProgressAction(id, { progress: "ENTREGUE" }));
    expect(viaAction.ok).toBe(false);
    const viaTool = (await tool().run({ saleId: id, progress: "ENTREGUE" }, { userId: adminId, userRole: "ADMIN" })) as { ok: boolean };
    expect(viaTool.ok).toBe(false);
  });

  it("venda VINCULADA a OrderRequest → ENTREGUE direto na Sale é NEGADO (dono = encomenda); Sale e OR intactas", async () => {
    const or = await prisma.orderRequest.create({
      data: { customerName: `${PFX}o`, customerPhone: `${PHONE_PFX}00000001`, customerId, requestedFor: new Date(Date.now() + 864e5), deliveryMode: "PICKUP", status: "PENDENTE", source: "SITE", kind: "SEMANAL", items: { create: [{ productId, quantity: 1, unitPriceSnapshot: "20.00" }] } },
      select: { id: true },
    });
    const appr = await approveOrderRequest(or.id, { adminNotes: null }, adminId);
    const saleId = appr.saleId!;
    await expect(setSaleProgress(saleId, { progress: "ENTREGUE" }, { byUserId: adminId })).rejects.toThrow(/encomenda/i);
    ses.userId = operId;
    expect((await setSaleProgressAction(saleId, { progress: "ENTREGUE" })).ok).toBe(false);
    expect(((await tool().run({ saleId, progress: "ENTREGUE" }, { userId: operId, userRole: "OPERADOR" })) as { ok: boolean }).ok).toBe(false);
    const s = await snap(saleId);
    expect(s.status).toBe("ABERTA");
    expect(s.progress).toBe("NOVO");
    expect(await saidas(saleId)).toBe(0);
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: or.id }, select: { status: true } })).status).toBe("APROVADA");
    // estágios não terminais da Sale vinculada seguem permitidos (bridge B3.1 usa SAIU_ENTREGA)
    await setSaleProgress(saleId, { progress: "SAIU_ENTREGA" }, { byUserId: adminId });
    expect((await snap(saleId)).progress).toBe("SAIU_ENTREGA");
  });

  it("venda já CONCLUIDA (PDV) → ENTREGUE só alinha progress: 0 SAIDA/EARN/notificação duplicados; closedAt/closedById preservados", async () => {
    const id = await openSale({ withCustomer: true });
    await concludeSale(id, adminId);
    const before = await snap(id);
    const bal0 = await balance();
    const ob0 = await outboxFor(id);
    await setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: operId });
    const s = await snap(id);
    expect(s.status).toBe("CONCLUIDA");
    expect(s.progress).toBe("ENTREGUE");
    expect(s.closedAt?.getTime()).toBe(before.closedAt?.getTime());
    expect(s.closedById).toBe(adminId);
    expect(await saidas(id)).toBe(1);
    expect(await earns(id)).toBe(1);
    expect(await balance()).toBe(bal0);
    expect(await outboxFor(id)).toBe(ob0);
    // repetir ENTREGUE em ENTREGUE = no-op
    await setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: operId });
    expect(await saidas(id)).toBe(1);
  });

  it("terminal ×2 simultâneo: conclusão canônica 1×, SAIDA 1, EARN 1, closedAt coerente", async () => {
    const id = await openSale({ withCustomer: true, paid: true });
    const bal0 = await balance();
    const r = await Promise.allSettled([
      setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: adminId }),
      setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: operId }),
    ]);
    expect(r.filter((x) => x.status === "rejected").length).toBe(0);
    const s = await snap(id);
    expect(s.status).toBe("CONCLUIDA");
    expect(s.progress).toBe("ENTREGUE");
    expect(s.closedAt).not.toBeNull();
    expect([adminId, operId]).toContain(s.closedById);
    expect(await saidas(id)).toBe(1);
    expect(await earns(id)).toBe(1);
    expect(await balance()).toBe(bal0 - 1);
  });

  it("terminal ×5 simultâneo: idem (reusa o claim DATA-001 de concludeSaleCore + claim de progress)", async () => {
    const id = await openSale({ withCustomer: true, paid: true });
    const bal0 = await balance();
    const r = await Promise.allSettled(Array.from({ length: 5 }, () => setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: adminId })));
    expect(r.filter((x) => x.status === "rejected").length).toBe(0);
    const s = await snap(id);
    expect(s.status).toBe("CONCLUIDA");
    expect(s.progress).toBe("ENTREGUE");
    expect(await saidas(id)).toBe(1);
    expect(await earns(id)).toBe(1);
    expect(await balance()).toBe(bal0 - 1);
  });

  it("COMPLETE × cancelSale (venda não paga, 3 rodadas): nunca ABERTA×ENTREGUE, nunca efeito duplicado, nunca campos terminais mistos", async () => {
    const outcomes: string[] = [];
    for (let round = 0; round < 3; round++) {
      const id = await openSale({ withCustomer: true, paid: true });
      const bal0 = await balance();
      const r = await Promise.allSettled([
        setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: adminId }),
        cancelSale(id, adminId, "corrida"),
      ]);
      const s = await snap(id);
      const nSaida = await saidas(id), nAj = await ajustes(id), nEarn = await earns(id), nRev = await reversals(id);
      outcomes.push(`complete=${r[0].status} cancel=${r[1].status} → ${s.status}/${s.progress} closedAt=${s.closedAt ? "set" : "null"} cancelledAt=${s.cancelledAt ? "set" : "null"} saidas=${nSaida} ajustes=${nAj} earn=${nEarn} rev=${nRev} bal=${(await balance()) - bal0}`);
      // gate mínimo
      expect(s.status === "ABERTA" && s.progress === "ENTREGUE").toBe(false);
      expect(nSaida).toBeLessThanOrEqual(1);
      expect(nEarn).toBeLessThanOrEqual(1);
      if (s.status === "CONCLUIDA") { expect(s.cancelledAt).toBeNull(); expect(s.closedAt).not.toBeNull(); expect(nAj).toBe(0); expect(nRev).toBe(0); expect((await balance()) - bal0).toBe(-1); }
      if (s.status === "CANCELADA") { expect(nAj).toBe(nSaida); expect(nRev).toBe(nEarn); expect((await balance()) - bal0).toBe(0); if (nSaida === 0) expect(s.closedAt).toBeNull(); }
    }
    record(`[F1.1] COMPLETE×cancel:\n  ${outcomes.join("\n  ")}`);
  });
});

describe("F1.1 · ADJUDICAÇÃO pagamento × conclusão (standalone)", () => {
  it("NÃO PAGA (0 SalePayment) → ENTREGUE é NEGADO com erro humano; ABERTA/progress/estoque/loyalty intactos; 0 notificação; após registrar pagamento → canônico", async () => {
    resetWaMock();
    const id = await openSale({ withCustomer: true, progress: "PRONTO" });
    const bal0 = await balance();
    const calls0 = sendTextMock.mock.calls.length;
    await expect(setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: adminId })).rejects.toThrow(UNPAID_RE);
    const s = await snap(id);
    expect(s.status).toBe("ABERTA");
    expect(s.progress).toBe("PRONTO");
    expect(s.closedAt).toBeNull();
    expect(await saidas(id)).toBe(0);
    expect(await earns(id)).toBe(0);
    expect(await balance()).toBe(bal0);
    expect(sendTextMock.mock.calls.length - calls0).toBe(0);
    expect(await outboxFor(id)).toBe(0);
    ses.userId = operId;
    const viaAction = await setSaleProgressAction(id, { progress: "ENTREGUE" });
    expect(viaAction.ok).toBe(false);
    if (!viaAction.ok) expect(viaAction.error).toMatch(UNPAID_RE);
    const viaTool = (await tool().run({ saleId: id, progress: "ENTREGUE" }, { userId: operId, userRole: "OPERADOR" })) as { ok: boolean; erro?: string };
    expect(viaTool.ok).toBe(false);
    expect((await snap(id)).status).toBe("ABERTA");
    // fluxo do balcão: registrar o pagamento e tentar de novo → canônico
    await prisma.salePayment.create({ data: { saleId: id, method: "PIX", amount: "20.00", feePercent: "0", feeAmount: "0", netAmount: "20.00" } });
    await setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: operId });
    await expectCanonical(id, operId, bal0);
  });

  it("PARCIALMENTE paga (10 de 20) → NEGADO (KDS não decide desconto; desconto explícito é do PDV 'Concluir')", async () => {
    const id = await openSale({ withCustomer: true, paid: "partial" });
    await expect(setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: adminId })).rejects.toThrow(UNPAID_RE);
    const s = await snap(id);
    expect(s.status).toBe("ABERTA");
    expect(await saidas(id)).toBe(0);
  });

  it("PIX PENDING (OnlinePayment existe mas não recebido) → NEGADO; pagamento intocado (PAY-10 preservado)", async () => {
    const id = await openSale({ withCustomer: true });
    const p = await pendingPix(id);
    await expect(setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: adminId })).rejects.toThrow(UNPAID_RE);
    expect((await snap(id)).status).toBe("ABERTA");
    expect((await prisma.onlinePayment.findUniqueOrThrow({ where: { id: p.id }, select: { status: true } })).status).toBe("PENDING");
    expect(await saidas(id)).toBe(0);
  });

  it("PIX RECEIVED já concluiu via webhook (concludeSaleCore) → ENTREGUE só alinha progress: 0 SAIDA/EARN/notificação duplicados", async () => {
    const id = await openSale({ withCustomer: true });
    await prisma.onlinePayment.create({ data: { saleId: id, asaasPaymentId: `${PFX}pixr-${Date.now()}`, asaasCustomerId: `${PFX}cus`, customerId, billingType: "PIX" as never, value: "20.00", status: "RECEIVED", dueDate: new Date(), paidAt: new Date() } });
    await prisma.$transaction((tx) => concludeSaleCore(tx, id, {}));
    const before = await snap(id);
    const bal0 = await balance();
    await setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: operId });
    const s = await snap(id);
    expect(s.status).toBe("CONCLUIDA");
    expect(s.progress).toBe("ENTREGUE");
    expect(s.closedAt?.getTime()).toBe(before.closedAt?.getTime());
    expect(s.closedById).toBeNull(); // conclusão do webhook (sistema) não é reescrita
    expect(await saidas(id)).toBe(1);
    expect(await earns(id)).toBe(1);
    expect(await balance()).toBe(bal0);
  });

  it("paga com CARTÃO (SalePayment CARTAO_CREDITO com taxa) → canônico; predicado = totalPaid ≥ totalRevenue, não o método", async () => {
    const id = await openSale({ withCustomer: true });
    await prisma.salePayment.create({ data: { saleId: id, method: "CARTAO_CREDITO", amount: "20.00", feePercent: "0.0300", feeAmount: "0.60", netAmount: "19.40" } });
    const bal0 = await balance();
    await setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: adminId });
    await expectCanonical(id, adminId, bal0);
    const t = await prisma.sale.findUniqueOrThrow({ where: { id }, select: { totalPaid: true, totalDiscount: true } });
    expect(String(t.totalPaid)).toBe("20");
    expect(String(t.totalDiscount)).toBe("0");
  });
});

describe("F1.1 · regressões", () => {
  it("encomenda vinculada: OR PRONTA → ENTREGUE (setOrderRequestStatus) continua canônica: OR ENTREGUE, Sale CONCLUIDA, SAIDA 1, EARN 1, Sale.progress inalterado", async () => {
    const or = await prisma.orderRequest.create({
      data: { customerName: `${PFX}o2`, customerPhone: `${PHONE_PFX}00000002`, customerId, requestedFor: new Date(Date.now() + 864e5), deliveryMode: "PICKUP", status: "PENDENTE", source: "SITE", kind: "SEMANAL", items: { create: [{ productId, quantity: 1, unitPriceSnapshot: "20.00" }] } },
      select: { id: true },
    });
    const appr = await approveOrderRequest(or.id, { adminNotes: null }, adminId);
    const saleId = appr.saleId!;
    const bal0 = await balance();
    await setOrderRequestStatus(or.id, "EM_PRODUCAO", adminId);
    await setOrderRequestStatus(or.id, "PRONTA", adminId);
    await setOrderRequestStatus(or.id, "ENTREGUE", adminId);
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: or.id }, select: { status: true } })).status).toBe("ENTREGUE");
    const s = await snap(saleId);
    expect(s.status).toBe("CONCLUIDA");
    expect(s.progress).toBe("NOVO"); // não sincronizado neste slice (PROGRESS_MAP = follow-up UX)
    expect(s.closedById).toBe(adminId);
    expect(await saidas(saleId)).toBe(1);
    expect(await earns(saleId)).toBe(1);
    expect(await balance()).toBe(bal0 - 1);
  });

  it("notificações no caminho terminal: 0 sendText direto, 0 READY/DELIVERY duplicado; só LOYALTY_REDEEM condicional (comportamento de concludeSaleCore)", async () => {
    resetWaMock();
    const id = await openSale({ withCustomer: true, progress: "PRONTO", paid: true });
    const calls0 = sendTextMock.mock.calls.length;
    const ob0 = await prisma.outboundNotification.count({ where: { recipient: { startsWith: PHONE_PFX } } });
    await setSaleProgress(id, { progress: "ENTREGUE" }, { byUserId: adminId });
    expect(sendTextMock.mock.calls.length - calls0).toBe(0);
    const after = await prisma.outboundNotification.findMany({ where: { recipient: { startsWith: PHONE_PFX } }, select: { purpose: true }, orderBy: { createdAt: "desc" }, take: 3 });
    const newOnes = after.slice(0, (await prisma.outboundNotification.count({ where: { recipient: { startsWith: PHONE_PFX } } })) - ob0);
    for (const n of newOnes) expect(n.purpose).toBe("LOYALTY_REDEEM"); // única mensagem possível (100 pts)
    expect(await outboxFor(id)).toBe(0); // nenhum SALE_READY novo
  });
});
