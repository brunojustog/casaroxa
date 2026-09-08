import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// Mesmo harness das demais suítes: auth/cache mockados (o serviço importa next-auth; sem mock o vitest não resolve next/server).
vi.mock("@/server/auth", () => ({ auth: async () => null, signOut: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

// UX-KDS-01 (doc 136) — KDS = trabalho físico pendente da cozinha (eixo progress), não lifecycle financeiro.
// Matriz do GO §15: ABERTA+{NOVO,PREPARANDO,PRONTO} aparecem; CONCLUIDA+{NOVO,PREPARANDO,PRONTO,SAIU_ENTREGA,ENTREGUE}
// NÃO aparecem (conclusão manual/PDV/vinculada = entregue no balcão / encomenda entregue), EXCETO a venda concluída
// por pagamento online (PAY-10: webhook conclui antes do preparo) com progress ≠ ENTREGUE. Linked: ABERTA continua
// (comportamento atual), CONCLUIDA (via OR ENTREGUE) sai. A query não muta nada.
import { prisma } from "@/lib/prisma";
import { getKdsOrders } from "@/server/services/sales.service";

const PFX = "uxkds-";
let productId = "", customerId = "";
const NOW = () => new Date();
const OLD = () => new Date(Date.now() - 30 * 3600 * 1000); // fora da janela de 24h
let n = 0;

async function mkSale(d: Record<string, unknown> = {}) {
  return prisma.sale.create({
    data: {
      source: "LOJA", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s${n++}`, customerId,
      totalRevenue: "20.00", totalPaid: "0", occurredAt: NOW(),
      items: { create: [{ productId, quantity: "1.0000", unitPrice: "20.00", unitCost: "1.00", totalPrice: "20.00", totalCost: "1.00" }] },
      ...d,
    },
    select: { id: true, number: true },
  });
}
const concluded = (extra: Record<string, unknown> = {}) => ({ status: "CONCLUIDA", closedAt: NOW(), totalPaid: "20.00", ...extra });
async function onlinePaid(saleId: string, status: "RECEIVED" | "CONFIRMED" | "PENDING" = "RECEIVED") {
  await prisma.onlinePayment.create({ data: { saleId, customerId, asaasPaymentId: `${PFX}pay-${saleId}`, asaasCustomerId: `${PFX}cus`, billingType: "PIX" as never, value: "20.00", status, dueDate: NOW(), paidAt: status === "PENDING" ? null : NOW() } });
}
async function mkLinked(orStatus: "PRONTA" | "ENTREGUE", saleExtra: Record<string, unknown> = {}) {
  const s = await mkSale({ source: "OUTRO", ...saleExtra });
  await prisma.orderRequest.create({ data: { customerName: `${PFX}o${n++}`, customerPhone: `55149000008${String(n).padStart(2, "0")}`, customerId, deliveryMode: "PICKUP", status: orStatus, source: "SITE", kind: "SEMANAL", requestedFor: NOW(), saleId: s.id, approvedAt: NOW(), items: { create: [{ productId, quantity: "1.0000", unitPriceSnapshot: "20.00" }] } } });
  return s;
}
async function kdsIds() { return new Set((await getKdsOrders()).map((o) => o.id)); }
async function snapshotAll() {
  const rows = await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true, status: true, progress: true, updatedAt: true, totalPaid: true, closedAt: true }, orderBy: { id: "asc" } });
  return JSON.stringify(rows.map((r) => ({ ...r, totalPaid: String(r.totalPaid) })));
}

beforeAll(async () => {
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "20.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: "5514900000888", loyaltyPoints: 0 }, select: { id: true } })).id;
});
afterAll(async () => {
  const saleIds = (await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((s) => s.id);
  const orIds = (await prisma.orderRequest.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((o) => o.id);
  await prisma.onlinePayment.deleteMany({ where: { saleId: { in: saleIds } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequestId: { in: orIds } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { id: { in: orIds } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: saleIds } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: saleIds } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => {});
  await prisma.$disconnect();
});

describe("UX-KDS-01 — getKdsOrders projeta trabalho físico pendente, não lifecycle financeiro", () => {
  it("ABERTA + NOVO / PREPARANDO / PRONTO → aparecem (trabalho pendente)", async () => {
    const a = await mkSale({ progress: "NOVO" });
    const b = await mkSale({ progress: "PREPARANDO" });
    const c = await mkSale({ progress: "PRONTO" });
    const ids = await kdsIds();
    expect(ids.has(a.id) && ids.has(b.id) && ids.has(c.id)).toBe(true);
  });

  it("ABERTA + ENTREGUE (divergente F1.1) e CANCELADA → não aparecem", async () => {
    const a = await mkSale({ progress: "ENTREGUE" });
    const b = await mkSale({ status: "CANCELADA", cancelledAt: NOW() });
    const ids = await kdsIds();
    expect(ids.has(a.id)).toBe(false);
    expect(ids.has(b.id)).toBe(false);
  });

  it("CONCLUIDA + NOVO / PREPARANDO / PRONTO / SAIU_ENTREGA / ENTREGUE (conclusão manual: PDV e /vendas) → NÃO aparecem", async () => {
    const pdvNovo = await mkSale({ ...concluded({ openedInPdv: true }), progress: "NOVO" });
    const manualNovo = await mkSale({ ...concluded(), source: "WHATSAPP", progress: "NOVO" });
    const prep = await mkSale({ ...concluded(), progress: "PREPARANDO" });
    const pronto = await mkSale({ ...concluded(), progress: "PRONTO" });
    const saiu = await mkSale({ ...concluded(), progress: "SAIU_ENTREGA" });
    const entregue = await mkSale({ ...concluded(), progress: "ENTREGUE" });
    const ids = await kdsIds();
    for (const s of [pdvNovo, manualNovo, prep, pronto, saiu, entregue]) expect(ids.has(s.id), `#${s.number}`).toBe(false);
  });

  it("CONCLUIDA por pagamento ONLINE (PAY-10, RECEIVED/CONFIRMED) + progress ≠ ENTREGUE → APARECE (cozinha ainda tem trabalho)", async () => {
    const received = await mkSale({ ...concluded(), source: "SITE", progress: "NOVO" });
    await onlinePaid(received.id, "RECEIVED");
    const confirmed = await mkSale({ ...concluded(), source: "SITE", progress: "PREPARANDO" });
    await onlinePaid(confirmed.id, "CONFIRMED");
    const delivered = await mkSale({ ...concluded(), source: "SITE", progress: "ENTREGUE" });
    await onlinePaid(delivered.id, "RECEIVED");
    const ids = await kdsIds();
    expect(ids.has(received.id)).toBe(true);
    expect(ids.has(confirmed.id)).toBe(true);
    expect(ids.has(delivered.id)).toBe(false);
  });

  it("online PENDING + venda ABERTA → aparece (trabalho pendente, pagamento não conta); online PENDING + CONCLUIDA manual → não", async () => {
    const open = await mkSale({ source: "SITE", progress: "NOVO" });
    await onlinePaid(open.id, "PENDING");
    const manual = await mkSale({ ...concluded(), source: "SITE", progress: "NOVO" });
    await onlinePaid(manual.id, "PENDING");
    const ids = await kdsIds();
    expect(ids.has(open.id)).toBe(true);
    expect(ids.has(manual.id)).toBe(false);
  });

  it("vinculada: OR PRONTA + Sale ABERTA → aparece (comportamento atual); OR ENTREGUE + Sale CONCLUIDA (DATA-018) → não", async () => {
    const open = await mkLinked("PRONTA");
    const done = await mkLinked("ENTREGUE", concluded());
    const ids = await kdsIds();
    expect(ids.has(open.id)).toBe(true);
    expect(ids.has(done.id)).toBe(false);
  });

  it("janela: ABERTA fora de 24h → não aparece; R2-equivalente (CONCLUIDA histórica, OR PRONTA) → não aparece", async () => {
    const old = await mkSale({ occurredAt: OLD() });
    const r2 = await mkLinked("PRONTA", { ...concluded(), occurredAt: OLD(), closedAt: OLD() });
    const ids = await kdsIds();
    expect(ids.has(old.id)).toBe(false);
    expect(ids.has(r2.id)).toBe(false);
  });

  it("a query não muta nenhuma venda (snapshot idêntico após 3 leituras)", async () => {
    const before = await snapshotAll();
    await getKdsOrders(); await getKdsOrders(); await getKdsOrders();
    expect(await snapshotAll()).toBe(before);
  });
});
