import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// Mesmo harness das demais suítes: auth/cache mockados (o serviço importa next-auth; sem mock o vitest não resolve next/server).
vi.mock("@/server/auth", () => ({ auth: async () => null, signOut: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

// UX-KDS-01.1 (doc 137) — KDS = trabalho FÍSICO pendente. Eixos separados: econômico (Sale.status) × operacional
// (Sale.progress / OrderRequest.status). Elegibilidade = não é venda de balcão do PDV (`openedInPdv=false`, entrega
// imediata por construção). Terminal = progress ENTREGUE (standalone) ou OrderRequest terminal (vinculada).
// `status = CONCLUIDA` NUNCA é critério de fila (regra "só ABERTA" REJEITADA; heurística por OnlinePayment REJEITADA).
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
async function mkLinked(orStatus: "PENDENTE" | "APROVADA" | "EM_PRODUCAO" | "PRONTA" | "ENTREGUE" | "CANCELADA" | "RECUSADA", saleExtra: Record<string, unknown> = {}) {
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
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { saleId: { in: saleIds } } }).catch(() => {}); // R1: SP provider antes de OnlinePayment (FK RESTRICT).
  await prisma.onlinePayment.deleteMany({ where: { saleId: { in: saleIds } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequestId: { in: orIds } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { id: { in: orIds } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: saleIds } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: saleIds } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => {});
  await prisma.$disconnect();
});

describe("UX-KDS-01.1 — getKdsOrders: elegibilidade operacional (não PDV) × término operacional (progress / encomenda)", () => {
  it("CRÍTICO: conclusão ECONÔMICA não implica conclusão OPERACIONAL — CONCLUIDA + NOVO/CONFIRMADO/PREPARANDO/PRONTO/SAIU_ENTREGA (não PDV, sem pagamento online) → APARECEM", async () => {
    // Falha em qualquer implementação que use só Sale.status (ou OnlinePayment) como critério de fila.
    const rows = await Promise.all((["NOVO", "CONFIRMADO", "PREPARANDO", "PRONTO", "SAIU_ENTREGA"] as const).map((progress) => mkSale({ ...concluded(), source: "WHATSAPP", progress })));
    const ids = await kdsIds();
    for (const s of rows) expect(ids.has(s.id), `#${s.number}`).toBe(true);
  });

  it("PDV imediato (openedInPdv=true): CONCLUIDA + NOVO → NÃO aparece; ABERTA + NOVO (PDV) → NÃO aparece (nunca é cozinha)", async () => {
    const pdvDone = await mkSale({ ...concluded({ openedInPdv: true }), progress: "NOVO" });
    const pdvOpen = await mkSale({ openedInPdv: true, progress: "NOVO" });
    const ids = await kdsIds();
    expect(ids.has(pdvDone.id)).toBe(false);
    expect(ids.has(pdvOpen.id)).toBe(false);
  });

  it("ABERTA + NOVO / PREPARANDO / PRONTO (site, WhatsApp, loja manual) → aparecem", async () => {
    const a = await mkSale({ source: "SITE", progress: "NOVO" });
    const b = await mkSale({ source: "WHATSAPP", progress: "PREPARANDO" });
    const c = await mkSale({ source: "LOJA", progress: "PRONTO" });
    const ids = await kdsIds();
    expect(ids.has(a.id) && ids.has(b.id) && ids.has(c.id)).toBe(true);
  });

  it("online pago (PAY-10: CONCLUIDA por webhook) + fulfillment pendente → APARECE; com progress ENTREGUE → não; PENDING + ABERTA → aparece", async () => {
    const paidPending = await mkSale({ ...concluded(), source: "SITE", progress: "NOVO", closedById: null });
    await onlinePaid(paidPending.id, "RECEIVED");
    const paidDone = await mkSale({ ...concluded(), source: "SITE", progress: "ENTREGUE", closedById: null });
    await onlinePaid(paidDone.id, "CONFIRMED");
    const unpaidOpen = await mkSale({ source: "SITE", progress: "NOVO" });
    await onlinePaid(unpaidOpen.id, "PENDING");
    const ids = await kdsIds();
    expect(ids.has(paidPending.id)).toBe(true);
    expect(ids.has(paidDone.id)).toBe(false);
    expect(ids.has(unpaidOpen.id)).toBe(true);
  });

  it("término operacional real: progress ENTREGUE (ABERTA divergente ou CONCLUIDA) e CANCELADA → NÃO aparecem", async () => {
    const openDelivered = await mkSale({ progress: "ENTREGUE" });
    const doneDelivered = await mkSale({ ...concluded(), progress: "ENTREGUE" });
    const cancelled = await mkSale({ status: "CANCELADA", cancelledAt: NOW() });
    const cancelledPronto = await mkSale({ status: "CANCELADA", cancelledAt: NOW(), progress: "PRONTO" });
    const ids = await kdsIds();
    for (const s of [openDelivered, doneDelivered, cancelled, cancelledPronto]) expect(ids.has(s.id), `#${s.number}`).toBe(false);
  });

  it("vinculada: encomenda não terminal (PENDENTE/APROVADA/EM_PRODUCAO/PRONTA) → aparece (mesmo com Sale CONCLUIDA); encomenda ENTREGUE/CANCELADA → NÃO aparece", async () => {
    const pend = await mkLinked("APROVADA");
    const prod = await mkLinked("EM_PRODUCAO");
    const pronta = await mkLinked("PRONTA");
    const prontaConcl = await mkLinked("PRONTA", concluded()); // R2-equivalente dentro da janela: encomenda ainda aberta → trabalho pendente
    const entregue = await mkLinked("ENTREGUE", concluded());
    const entregueOpen = await mkLinked("ENTREGUE"); // OR entregue + Sale aberta (divergente histórica): a encomenda é a fonte → não
    const cancel = await mkLinked("CANCELADA");
    const recusada = await mkLinked("RECUSADA");
    const ids = await kdsIds();
    for (const s of [pend, prod, pronta, prontaConcl]) expect(ids.has(s.id), `#${s.number} deveria aparecer`).toBe(true);
    for (const s of [entregue, entregueOpen, cancel, recusada]) expect(ids.has(s.id), `#${s.number} não deveria aparecer`).toBe(false);
  });

  it("janela 24h: ABERTA antiga → não aparece", async () => {
    const old = await mkSale({ occurredAt: OLD() });
    expect((await kdsIds()).has(old.id)).toBe(false);
  });

  it("a query não muta nenhuma venda (snapshot idêntico após 3 leituras)", async () => {
    const before = await snapshotAll();
    await getKdsOrders(); await getKdsOrders(); await getKdsOrders();
    expect(await snapshotAll()).toBe(before);
  });
});
