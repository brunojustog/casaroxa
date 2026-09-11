import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// UX-KDS-02 + UX-KDS-02b (doc 140) — semântica de fulfillment operacional.
// Eixos: ECONÔMICO (Sale.status) × OPERACIONAL venda pura (Sale.progress) × OPERACIONAL vinculada (OrderRequest.status).
// Regra (sem schema): venda pura CONCLUIDA → ENTREGUE só com progress ENTREGUE ou openedInPdv; pago online (webhook)
// com progress pendente → pendência CONHECIDA (ativo, capabilities normais); conclusão MANUAL sem entrega registrada →
// AMBÍGUO → revisão (DIVERGENT, capabilities [], orquestrador nega, nada é mutado). Vinculada: OrderRequest é a fonte.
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
import { listToday, getOperationalOrder, type OperationalActor } from "@/server/services/operational-order.service";
import { advanceOperationalOrderAction } from "@/server/actions/operational-orders";
import { setSaleProgressAction } from "@/server/actions/sales";
import { approveOrderRequest } from "@/server/services/order-request.service";
import { getKdsOrders } from "@/server/services/sales.service";
import { projectKdsRow } from "@/domain/kds";

const PFX = "uxkds2-";
const PHONE_PFX = "5596";
let adminId = "", operId = "", productId = "", customerId = "";
const ACTOR: OperationalActor = { userId: "", role: "OPERADOR" };
let n = 0;
const phone = () => PHONE_PFX + String(1000000 + n++).padStart(7, "0");
function as(id: string | null) { ses.userId = id; }

async function mkSale(d: Record<string, unknown> = {}) {
  return prisma.sale.create({
    data: {
      source: "LOJA", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s${n++}`, customerId,
      totalRevenue: "20.00", totalPaid: "0", occurredAt: new Date(),
      items: { create: [{ productId, quantity: "1.0000", unitPrice: "20.00", unitCost: "1.00", totalPrice: "20.00", totalCost: "1.00" }] },
      ...d,
    },
    select: { id: true, number: true },
  });
}
const concluded = (extra: Record<string, unknown> = {}) => ({ status: "CONCLUIDA", closedAt: new Date(), closedById: adminId, totalPaid: "20.00", ...extra });
async function onlinePaid(saleId: string, status: "RECEIVED" | "CONFIRMED" = "RECEIVED") {
  await prisma.onlinePayment.create({ data: { saleId, customerId, asaasPaymentId: `${PFX}pay-${saleId}`, asaasCustomerId: `${PFX}cus`, billingType: "PIX" as never, value: "20.00", status, dueDate: new Date(), paidAt: new Date() } });
}
/** Encomenda canônica (aprovação real → Sale vinculada) já avançada até `target` pelo orquestrador. */
async function mkLinked(deliveryMode: "PICKUP" | "DELIVERY", target: "APROVADA" | "EM_PRODUCAO" | "PRONTA") {
  const ph = phone();
  const or = await prisma.orderRequest.create({ data: { customerName: `${PFX}o${n++}`, customerPhone: ph, customerId, requestedFor: new Date(), deliveryMode, status: "PENDENTE", source: "SITE", kind: "SEMANAL", items: { create: [{ productId, quantity: 1, unitPriceSnapshot: "20.00" }] } }, select: { id: true } });
  const appr = await approveOrderRequest(or.id, { adminNotes: null }, adminId);
  const cid = `orderRequest:${or.id}`;
  as(operId);
  if (target !== "APROVADA") expect((await advanceOperationalOrderAction({ canonicalId: cid, action: "START_PRODUCTION" })).ok).toBe(true);
  if (target === "PRONTA") expect((await advanceOperationalOrderAction({ canonicalId: cid, action: "MARK_READY" })).ok).toBe(true);
  return { orId: or.id, saleId: appr.saleId!, cid };
}
async function kdsRow(saleId: string, role: "ADMIN" | "OPERADOR" = "OPERADOR") {
  const o = (await getKdsOrders()).find((r) => r.id === saleId);
  if (!o) return null;
  return projectKdsRow({ id: o.id, status: o.status, progress: o.progress, openedInPdv: o.openedInPdv, onlinePaymentStatus: o.onlinePayment?.status ?? null, orderRequest: o.orderRequest ? { id: o.orderRequest.id, status: o.orderRequest.status, deliveryMode: o.orderRequest.deliveryMode } : null }, role);
}
async function saleSnap(saleId: string) {
  const s = await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { status: true, progress: true, closedAt: true, closedById: true, totalPaid: true, updatedAt: true } });
  const stock = await prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: saleId } });
  const loyalty = await prisma.loyaltyTransaction.count({ where: { saleId } });
  return JSON.stringify({ ...s, totalPaid: String(s.totalPaid), stock, loyalty });
}
type Bucket = "today" | "overdue" | "review" | "none";
async function bucketsOf(ids: string[]) {
  const r = await listToday({ userId: adminId, role: "ADMIN" }, new Date());
  const where = (id: string): Bucket[] => {
    const out: Bucket[] = [];
    if (r.today.some((i) => i.links.saleId === id)) out.push("today");
    if (r.overdue.some((i) => i.links.saleId === id)) out.push("overdue");
    if (r.review.some((i) => i.links.saleId === id)) out.push("review");
    return out.length ? out : ["none"];
  };
  const item = (id: string) => [...r.today, ...r.overdue, ...r.review].find((i) => i.links.saleId === id) ?? null;
  return { r, where, item };
}

beforeAll(async () => {
  resetWaMock();
  adminId = (await prisma.user.upsert({ where: { email: `${PFX}a@t.local` }, update: { role: "ADMIN", active: true }, create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  operId = (await prisma.user.upsert({ where: { email: `${PFX}o@t.local` }, update: { role: "OPERADOR", active: true }, create: { email: `${PFX}o@t.local`, name: `${PFX}o`, passwordHash: "x", role: "OPERADOR" }, select: { id: true } })).id;
  ACTOR.userId = operId;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "20.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: phone(), loyaltyPoints: 0 }, select: { id: true } })).id;
});
afterAll(async () => {
  const saleIds = (await prisma.sale.findMany({ where: { OR: [{ customerName: { startsWith: PFX } }, { customerId }] }, select: { id: true } })).map((s) => s.id);
  const orIds = (await prisma.orderRequest.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((o) => o.id);
  await prisma.outboundNotification.deleteMany({ where: { OR: [{ aggregateId: { in: [...saleIds, ...orIds] } }, { recipient: { startsWith: PHONE_PFX } }] } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { OR: [{ saleId: { in: saleIds } }, { customerId }] } }).catch(() => {});
  await prisma.stockMovement.deleteMany({ where: { referenceType: "SALE", referenceId: { in: saleIds } } }).catch(() => {});
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { saleId: { in: saleIds } } }).catch(() => {}); // R1: SP provider antes de OnlinePayment (FK RESTRICT).
  await prisma.onlinePayment.deleteMany({ where: { saleId: { in: saleIds } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequestId: { in: orIds } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { id: { in: orIds } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: saleIds } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: saleIds } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

describe("UX-KDS-02 — /hoje (listToday): buckets por classe; um registro, um bucket; conclusão econômica ≠ operacional", () => {
  it("PDV CONCLUIDA + NOVO (openedInPdv) → concluído do dia (nem ativo, nem revisão); ENTREGUE (SITE pago ou manual) → concluído", async () => {
    const before = (await bucketsOf([])).r.completedTodayCount;
    const pdv = await mkSale({ ...concluded({ openedInPdv: true }), progress: "NOVO" });
    const siteDone = await mkSale({ ...concluded({ closedById: null }), source: "SITE", progress: "ENTREGUE" });
    await onlinePaid(siteDone.id, "CONFIRMED");
    const manualDone = await mkSale({ ...concluded(), source: "WHATSAPP", progress: "ENTREGUE" });
    const { r, where } = await bucketsOf([]);
    for (const s of [pdv, siteDone, manualDone]) expect(where(s.id), `#${s.number}`).toEqual(["none"]);
    expect(r.completedTodayCount).toBe(before + 3);
  });

  it("RC §5: PDV (openedInPdv=true) CONCLUIDA → terminal com QUALQUER progress histórico (NOVO…SAIU_ENTREGA): nunca ativo, nunca revisão, conta como concluído", async () => {
    const before = (await bucketsOf([])).r.completedTodayCount;
    const rows = await Promise.all((["NOVO", "CONFIRMADO", "PREPARANDO", "PRONTO", "SAIU_ENTREGA"] as const).map((progress) => mkSale({ ...concluded({ openedInPdv: true }), progress })));
    const { r, where } = await bucketsOf([]);
    for (const s of rows) expect(where(s.id), `#${s.number}`).toEqual(["none"]);
    expect(r.completedTodayCount).toBe(before + rows.length);
  });

  it("RC §6: SITE pago online (OnlinePayment RECEIVED/CONFIRMED) CONCLUIDA + NOVO/PREPARANDO/PRONTO/SAIU_ENTREGA → NOT terminal, ativo pelo progress; + ENTREGUE → terminal", async () => {
    const cases = [["NOVO", "RECEBIDO"], ["PREPARANDO", "EM_PRODUCAO"], ["PRONTO", "PRONTO"], ["SAIU_ENTREGA", "EM_ENTREGA"]] as const;
    const rows = [] as Array<{ id: string; number: number; expected: string }>;
    for (const [progress, expected] of cases) {
      const s = await mkSale({ ...concluded({ closedById: null }), source: "SITE", progress });
      await onlinePaid(s.id, rows.length % 2 ? "CONFIRMED" : "RECEIVED");
      rows.push({ ...s, expected });
    }
    const done = await mkSale({ ...concluded({ closedById: null }), source: "SITE", progress: "ENTREGUE" });
    await onlinePaid(done.id, "RECEIVED");
    const { where, item } = await bucketsOf([]);
    for (const s of rows) {
      expect(where(s.id), `#${s.number}`).toEqual(["today"]);
      expect(item(s.id)!.status, `#${s.number}`).toBe(s.expected);
      expect(item(s.id)!.consistency).toBe("OK");
      expect(item(s.id)!.capabilities.actions.length).toBeGreaterThan(0);
    }
    expect(where(done.id)).toEqual(["none"]);
  });

  it("RC §7: source=SITE sem pagamento online confirmado (concluída por operador; ou OnlinePayment PENDING) + progress pendente → segue a semântica manual: REVISÃO (source nunca é prova de pagamento)", async () => {
    const manualSite = await mkSale({ ...concluded(), source: "SITE", progress: "NOVO" });
    const pendingSite = await mkSale({ ...concluded(), source: "SITE", progress: "NOVO" });
    await prisma.onlinePayment.create({ data: { saleId: pendingSite.id, customerId, asaasPaymentId: `${PFX}pay-${pendingSite.id}`, asaasCustomerId: `${PFX}cus`, billingType: "PIX" as never, value: "20.00", status: "PENDING", dueDate: new Date(), paidAt: null } });
    const { where, item } = await bucketsOf([]);
    for (const s of [manualSite, pendingSite]) {
      expect(where(s.id), `#${s.number}`).toEqual(["review"]);
      expect(item(s.id)!.divergence?.kind).toBe("SALE_CONCLUDED_FULFILLMENT_UNRECORDED");
      expect(item(s.id)!.capabilities.actions).toEqual([]);
    }
  });

  it("SITE pago online CONCLUIDA + NOVO (PAY-10) → ATIVO hoje: status RECEBIDO, OK, capability CONFIRM (pendência conhecida, NÃO concluído)", async () => {
    const s = await mkSale({ ...concluded({ closedById: null }), source: "SITE", progress: "NOVO" });
    await onlinePaid(s.id, "RECEIVED");
    const { where, item } = await bucketsOf([]);
    expect(where(s.id)).toEqual(["today"]);
    const it = item(s.id)!;
    expect(it.status).toBe("RECEBIDO"); expect(it.consistency).toBe("OK");
    expect(it.capabilities.primary).toBe("CONFIRM");
    // e a ação canônica é ACEITA pelo orquestrador (nada de botão sempre negado)
    as(operId);
    const r = await advanceOperationalOrderAction({ canonicalId: `sale:${s.id}`, action: "CONFIRM" });
    expect(r.ok).toBe(true);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: s.id } })).progress).toBe("CONFIRMADO");
  });

  it("manual (WhatsApp/LOJA sem PDV) CONCLUIDA + progress pendente → REVISÃO (SALE_CONCLUDED_FULFILLMENT_UNRECORDED), capabilities [], orquestrador NEGA ×5 (5 ações) ADMIN e OPERADOR, DB/efeitos/outbox inalterados", async () => {
    const wa = await mkSale({ ...concluded(), source: "WHATSAPP", progress: "CONFIRMADO" });
    const loja = await mkSale({ ...concluded(), source: "LOJA", progress: "NOVO" });
    const { where, item } = await bucketsOf([]);
    for (const s of [wa, loja]) {
      expect(where(s.id), `#${s.number}`).toEqual(["review"]);
      const it = item(s.id)!;
      expect(it.consistency).toBe("DIVERGENT");
      expect(it.divergence?.kind).toBe("SALE_CONCLUDED_FULFILLMENT_UNRECORDED");
      expect(it.status).not.toBe("ENTREGUE");
      expect(it.capabilities.actions).toEqual([]);
      expect(it.capabilities.blockedByDivergence).toBe(true);
    }
    const before = await saleSnap(wa.id);
    const outboxBefore = await prisma.outboundNotification.count({ where: { aggregateId: wa.id } });
    for (const uid of [adminId, operId]) {
      as(uid);
      for (let i = 0; i < 5; i++) {
        for (const action of ["CONFIRM", "START_PRODUCTION", "MARK_READY", "START_DELIVERY", "COMPLETE"] as const) {
          const r = await advanceOperationalOrderAction({ canonicalId: `sale:${wa.id}`, action });
          expect(r.ok, `${uid === adminId ? "ADMIN" : "OPERADOR"} ${action} replay #${i + 1}`).toBe(false);
          if (!r.ok) expect(r.error).toMatch(/entrega não foi registrada|Revisão manual|divergent/i);
        }
      }
    }
    expect(await saleSnap(wa.id)).toBe(before);
    expect(await prisma.outboundNotification.count({ where: { aggregateId: wa.id } })).toBe(outboxBefore);
    // detalhe (getOperationalOrder) reflete a mesma projeção
    const d = await getOperationalOrder(`sale:${wa.id}`, { userId: adminId, role: "ADMIN" });
    expect(d?.consistency).toBe("DIVERGENT"); expect(d?.divergence?.kind).toBe("SALE_CONCLUDED_FULFILLMENT_UNRECORDED");
  });

  it("resolução da ambiguidade pela superfície existente: KDS 'Entregue' (setSaleProgress ENTREGUE) na venda pura CONCLUIDA só alinha o progress (efeitos 0) → sai da revisão para concluído", async () => {
    const s = await mkSale({ ...concluded(), source: "WHATSAPP", progress: "SAIU_ENTREGA" });
    expect((await bucketsOf([])).where(s.id)).toEqual(["review"]);
    const deltas = async () => JSON.stringify({
      stock: await prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: s.id } }),
      loyalty: await prisma.loyaltyTransaction.count({ where: { saleId: s.id } }),
      payments: await prisma.salePayment.count({ where: { saleId: s.id } }),
      totalPaid: String((await prisma.sale.findUniqueOrThrow({ where: { id: s.id }, select: { totalPaid: true } })).totalPaid),
      closedAt: (await prisma.sale.findUniqueOrThrow({ where: { id: s.id }, select: { closedAt: true } })).closedAt?.toISOString(),
    });
    const before = await deltas();
    as(operId);
    const r = await setSaleProgressAction(s.id, { progress: "ENTREGUE" });
    expect(r.ok).toBe(true);
    const after = await prisma.sale.findUniqueOrThrow({ where: { id: s.id } });
    expect(after.progress).toBe("ENTREGUE"); expect(after.status).toBe("CONCLUIDA"); // não "reconclui": status/closedAt/pagamentos/estoque/fidelidade iguais
    expect(await deltas()).toBe(before);
    expect((await bucketsOf([])).where(s.id)).toEqual(["none"]);
  });

  it("vinculadas inalteradas: OR ENTREGUE + Sale CONCLUIDA/NOVO → concluído (canônico, A07); OR PRONTA + Sale CONCLUIDA (R2) → revisão, [] (sem reparo)", async () => {
    const a = await mkLinked("PICKUP", "PRONTA");
    expect((await advanceOperationalOrderAction({ canonicalId: a.cid, action: "COMPLETE" })).ok).toBe(true);
    const aSale = await prisma.sale.findUniqueOrThrow({ where: { id: a.saleId } });
    expect(aSale.status).toBe("CONCLUIDA"); expect(aSale.progress).toBe("NOVO"); // conclusão canônica não toca progress
    const r2 = await mkLinked("PICKUP", "PRONTA");
    await prisma.sale.update({ where: { id: r2.saleId }, data: { status: "CONCLUIDA", closedAt: new Date(), closedById: adminId, totalPaid: "20.00" } });
    const { r, where, item } = await bucketsOf([]);
    expect(r.today.some((i) => i.links.orderRequestId === a.orId) || r.review.some((i) => i.links.orderRequestId === a.orId)).toBe(false);
    expect(r.review.some((i) => i.links.orderRequestId === r2.orId)).toBe(true);
    const it = r.review.find((i) => i.links.orderRequestId === r2.orId)!;
    expect(it.divergence?.kind).toBe("SALE_CONCLUDED_ORDER_OPEN"); expect(it.capabilities.actions).toEqual([]);
    void where; void item;
  });

  it("RC §15: um registro, exatamente um bucket (active | review | completed) — nenhum id em duas filas; terminal-hoje só no contador", async () => {
    const before = (await bucketsOf([])).r.completedTodayCount;
    const active = await mkSale({ source: "WHATSAPP", progress: "PREPARANDO" });
    const review = await mkSale({ ...concluded(), source: "WHATSAPP", progress: "PRONTO" });
    const completed = await mkSale({ ...concluded({ openedInPdv: true }), progress: "NOVO" });
    const { r, where } = await bucketsOf([]);
    expect(where(active.id)).toEqual(["today"]);
    expect(where(review.id)).toEqual(["review"]);
    expect(where(completed.id)).toEqual(["none"]);
    expect(r.completedTodayCount).toBe(before + 1);
    const seen = new Map<string, number>();
    for (const i of [...r.today, ...r.overdue, ...r.review]) seen.set(i.canonicalId, (seen.get(i.canonicalId) ?? 0) + 1);
    for (const [cid, c] of seen) expect(c, cid).toBe(1);
    expect(r.counts.revisao).toBe(r.review.length);
    expect(r.totalOrders).toBe(r.today.length + r.overdue.length);
  });
});

describe("UX-KDS-02b — KDS vinculada: coluna/ação pela encomenda, executada pelo orquestrador; nenhum botão sempre negado", () => {
  it("OR EM_PRODUCAO + Sale NOVO: visível na coluna PREPARANDO com MARK_READY (não em NOVO); ação válida → ok (OR PRONTA); fabricada CONFIRM → negada", async () => {
    const l = await mkLinked("PICKUP", "EM_PRODUCAO");
    const row = (await kdsRow(l.saleId))!;
    expect(row).toMatchObject({ linked: true, column: "PREPARANDO", canonicalId: l.cid, action: "MARK_READY", nextProgress: null });
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: l.saleId } })).progress).not.toBe("PREPARANDO"); // coluna NÃO veio da Sale.progress
    as(operId);
    // fabricada inválida no estado atual: CONFIRM (aprovar) em encomenda já aprovada → negada, OR inalterada.
    // (START_PRODUCTION em EM_PRODUCAO é no-op idempotente por desenho da primitive — não é "sucesso fabricado".)
    expect((await advanceOperationalOrderAction({ canonicalId: l.cid, action: "CONFIRM" })).ok).toBe(false);
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: l.orId } })).status).toBe("EM_PRODUCAO");
    expect((await advanceOperationalOrderAction({ canonicalId: l.cid, action: row.action! })).ok).toBe(true);
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: l.orId } })).status).toBe("PRONTA");
    const row2 = (await kdsRow(l.saleId))!;
    expect(row2).toMatchObject({ column: "PRONTO", action: "COMPLETE" });
    // COMPLETE via lifecycle da encomenda (DATA-018): OR ENTREGUE + Sale CONCLUIDA; some do KDS
    expect((await advanceOperationalOrderAction({ canonicalId: l.cid, action: "COMPLETE" })).ok).toBe(true);
    const s = await prisma.sale.findUniqueOrThrow({ where: { id: l.saleId } });
    expect(s.status).toBe("CONCLUIDA"); expect(s.closedById).toBe(operId);
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: l.orId } })).status).toBe("ENTREGUE");
    expect(await kdsRow(l.saleId)).toBeNull();
  });

  it("entrega: OR PRONTA (DELIVERY) → PRONTO/START_DELIVERY; bridge B3.1 → Sale SAIU_ENTREGA, OR PRONTA, coluna SAIU_ENTREGA/COMPLETE; COMPLETE → ENTREGUE", async () => {
    const l = await mkLinked("DELIVERY", "PRONTA");
    expect((await kdsRow(l.saleId))!).toMatchObject({ column: "PRONTO", action: "START_DELIVERY" });
    as(operId);
    expect((await advanceOperationalOrderAction({ canonicalId: l.cid, action: "START_DELIVERY" })).ok).toBe(true);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: l.saleId } })).progress).toBe("SAIU_ENTREGA");
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: l.orId } })).status).toBe("PRONTA");
    const row = (await kdsRow(l.saleId))!;
    expect(row).toMatchObject({ column: "SAIU_ENTREGA", action: "COMPLETE", consistency: "OK" });
    expect((await advanceOperationalOrderAction({ canonicalId: l.cid, action: "COMPLETE" })).ok).toBe(true);
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: l.orId } })).status).toBe("ENTREGUE");
    expect(await kdsRow(l.saleId)).toBeNull();
  });

  it("caminho antigo do KDS (setSaleProgress ENTREGUE em vinculada) continua NEGADO pelo guard F1.2 — e a projeção nunca o oferece (nextProgress null)", async () => {
    const l = await mkLinked("DELIVERY", "PRONTA");
    as(operId);
    await advanceOperationalOrderAction({ canonicalId: l.cid, action: "START_DELIVERY" });
    expect((await kdsRow(l.saleId))!.nextProgress).toBeNull();
    const r = await setSaleProgressAction(l.saleId, { progress: "ENTREGUE" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/pertence a uma encomenda/);
  });

  it("propriedade: toda ação oferecida pela projeção do KDS é aceita pelo orquestrador (APROVADA→START_PRODUCTION, EM_PRODUCAO→MARK_READY, PRONTA→COMPLETE)", async () => {
    for (const target of ["APROVADA", "EM_PRODUCAO", "PRONTA"] as const) {
      const l = await mkLinked("PICKUP", target);
      const row = (await kdsRow(l.saleId))!;
      expect(row.action, target).not.toBeNull();
      as(operId);
      const r = await advanceOperationalOrderAction({ canonicalId: row.canonicalId, action: row.action! });
      expect(r.ok, `${target} → ${row.action}`).toBe(true);
    }
  });

  it("RC §14 NO DOOMED BUTTONS: toda ação visível no KDS (todas as linhas elegíveis da suíte: venda pura ABERTA, pago online, manual ambígua, vinculadas por estado) é aceita pelo servidor; linhas divergentes vinculadas não têm ação", async () => {
    // amostra completa das classes
    await mkSale({ source: "WHATSAPP", progress: "NOVO" });
    await mkSale({ ...concluded({ closedById: null }), source: "SITE", progress: "PRONTO" }).then((s) => onlinePaid(s.id));
    await mkSale({ ...concluded(), source: "LOJA", progress: "SAIU_ENTREGA" });
    await mkLinked("PICKUP", "APROVADA"); await mkLinked("DELIVERY", "EM_PRODUCAO"); await mkLinked("DELIVERY", "PRONTA");
    const rows = (await getKdsOrders()).filter((o) => o.customerName?.startsWith(PFX));
    expect(rows.length).toBeGreaterThanOrEqual(6);
    let executed = 0;
    for (const o of rows) {
      const p = projectKdsRow({ id: o.id, status: o.status, progress: o.progress, openedInPdv: o.openedInPdv, onlinePaymentStatus: o.onlinePayment?.status ?? null, orderRequest: o.orderRequest ? { id: o.orderRequest.id, status: o.orderRequest.status, deliveryMode: o.orderRequest.deliveryMode } : null }, "OPERADOR");
      if (!p.column) continue; // não renderizado
      as(operId);
      if (p.linked) {
        expect(p.nextProgress, `#${o.number} vinculada nunca oferece setSaleProgress`).toBeNull();
        if (p.action) {
          const r = await advanceOperationalOrderAction({ canonicalId: p.canonicalId, action: p.action });
          expect(r.ok, `#${o.number} ${p.canonicalId} ${p.action}: ${!r.ok ? r.error : ""}`).toBe(true);
          executed++;
        } else {
          expect(p.consistency, `#${o.number} sem ação só se divergente`).toBe("DIVERGENT");
        }
      } else if (p.nextProgress) {
        const r = await setSaleProgressAction(o.id, { progress: p.nextProgress });
        expect(r.ok, `#${o.number} ${p.nextProgress}: ${!r.ok ? r.error : ""}`).toBe(true);
        executed++;
      }
    }
    expect(executed).toBeGreaterThanOrEqual(6);
  });

  it("vinculada divergente (OR PRONTA + Sale CONCLUIDA, R2 na janela): coluna PRONTO, revisão, SEM ação; fabricada COMPLETE → negada", async () => {
    const l = await mkLinked("PICKUP", "PRONTA");
    await prisma.sale.update({ where: { id: l.saleId }, data: { status: "CONCLUIDA", closedAt: new Date(), closedById: adminId, totalPaid: "20.00" } });
    const row = (await kdsRow(l.saleId))!;
    expect(row).toMatchObject({ column: "PRONTO", consistency: "DIVERGENT", action: null, nextProgress: null });
    as(adminId);
    expect((await advanceOperationalOrderAction({ canonicalId: l.cid, action: "COMPLETE" })).ok).toBe(false);
  });
});
