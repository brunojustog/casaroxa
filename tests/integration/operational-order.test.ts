import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { listOperationalOrders, getOperationalOrder, type OperationalActor } from "@/server/services/operational-order.service";

// B1 — read model (contra Postgres staging). Semeia linhas DIRETO (fixtures de leitura;
// não exercita write paths). Sem provider externo. actor fake autorizado.
const PFX = "opord-";
const ACTOR: OperationalActor = { userId: "test-actor", role: "ADMIN" };
let productId = "";
let eventId = "";
const now = new Date("2026-03-15T12:00:00Z"); // SP 09:00 — dia SP [15/03 03:00Z, 16/03 03:00Z)

async function mkSale(data: any) {
  return prisma.sale.create({ data: { customerName: `${PFX}c`, ...data }, select: { id: true, number: true } });
}
async function mkOR(data: any) {
  return prisma.orderRequest.create({ data: { customerName: `${PFX}o`, customerPhone: "5599999", requestedFor: now, deliveryMode: "PICKUP", status: "PENDENTE", source: "SITE", kind: "SEMANAL", ...data }, select: { id: true, number: true } });
}

beforeAll(async () => {
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as any, salePrice: "10.00", totalCost: "3.0000", active: true }, select: { id: true } })).id;
  eventId = (await prisma.salesEvent.create({ data: { name: `${PFX}ev`, status: "OPEN", opensAt: now, closesAt: new Date(now.getTime() + 8.64e7), eventDate: new Date("2026-03-22") }, select: { id: true } })).id;
});
afterAll(async () => {
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } });
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.sale.deleteMany({ where: { OR: [{ customerName: { startsWith: PFX } }, { salesEventId: eventId }] } });
  await prisma.salesEvent.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.$disconnect();
});

describe("OperationalOrder read model (B1)", () => {
  it("actor obrigatório", async () => {
    await expect(listOperationalOrders({}, {}, null as any, now)).rejects.toThrow();
    await expect(getOperationalOrder("sale:x", null as any)).rejects.toThrow();
  });

  it("DEDUP: encomenda aprovada (OrderRequest + Sale) = 1 OperationalOrder canônico", async () => {
    const sale = await mkSale({ source: "OUTRO", status: "ABERTA", progress: "PREPARANDO", totalRevenue: "20.00", totalPaid: "0" });
    const or = await mkOR({ status: "PRONTA", saleId: sale.id, requestedFor: now });
    const { items } = await listOperationalOrders({ search: `ER-${or.number}` }, { limit: 50 }, ACTOR, now);
    const mine = items.filter((i) => i.links.orderRequestId === or.id || i.links.saleId === sale.id);
    expect(mine.length).toBe(1); // NUNCA 2
    expect(mine[0].canonicalId).toBe(`orderRequest:${or.id}`);
    expect(mine[0].links.saleId).toBe(sale.id);
    expect(mine[0].origin).toBe("ENCOMENDA");
    expect(mine[0].status).toBe("PRONTO");
    expect(mine[0].consistency).toBe("OK"); // OR PRONTA × Sale PREPARANDO // F1.1-UX (doc 131): progress da Sale vinculada nao e invariante de igualdade
  });

  it("Sale standalone (sem OrderRequest) aparece como sale:", async () => {
    const s = await mkSale({ source: "LOJA", openedInPdv: true, status: "ABERTA", progress: "NOVO", totalRevenue: "15.00", totalPaid: "0" });
    const { items } = await listOperationalOrders({ search: `#${s.number}` }, { limit: 50 }, ACTOR, now);
    const it = items.find((i) => i.links.saleId === s.id)!;
    expect(it.canonicalId).toBe(`sale:${s.id}`);
    expect(it.links.orderRequestId).toBeNull();
    expect(it.origin).toBe("PDV");
    expect(it.status).toBe("RECEBIDO");
  });

  it("origins: PDV/BALCAO/SITE/PRE_VENDA", async () => {
    const pdv = await mkSale({ source: "LOJA", openedInPdv: true, status: "ABERTA", totalRevenue: "1", totalPaid: "0" });
    const balcao = await mkSale({ source: "LOJA", openedInPdv: false, status: "ABERTA", totalRevenue: "1", totalPaid: "0" });
    const site = await mkSale({ source: "SITE", status: "ABERTA", totalRevenue: "1", totalPaid: "0" });
    const pre = await mkSale({ source: "SITE", salesEventId: eventId, status: "ABERTA", totalRevenue: "1", totalPaid: "0" });
    const { items } = await listOperationalOrders({}, { limit: 100 }, ACTOR, now);
    const by = (id: string) => items.find((i) => i.links.saleId === id)!;
    expect(by(pdv.id).origin).toBe("PDV");
    expect(by(balcao.id).origin).toBe("BALCAO");
    expect(by(site.id).origin).toBe("SITE");
    expect(by(pre.id).origin).toBe("PRE_VENDA");
  });

  it("pagamento: zero/parcial/total (Decimal exato)", async () => {
    const z = await mkSale({ source: "LOJA", status: "ABERTA", totalRevenue: "50.00", totalPaid: "0" });
    const p = await mkSale({ source: "LOJA", status: "ABERTA", totalRevenue: "50.00", totalPaid: "49.99" });
    const t = await mkSale({ source: "LOJA", status: "CONCLUIDA", totalRevenue: "50.00", totalPaid: "50.00" });
    const { items } = await listOperationalOrders({}, { limit: 100 }, ACTOR, now);
    const by = (id: string) => items.find((i) => i.links.saleId === id)!;
    expect(by(z.id).paymentStatus).toBe("PENDENTE");
    expect(by(p.id).paymentStatus).toBe("PARCIAL");
    expect(by(t.id).paymentStatus).toBe("PAGO");
  });

  it("bucket hoje/futuro/histórico por requestedFor (SP)", async () => {
    await mkOR({ requestedFor: new Date("2026-03-15T12:00:00Z") }); // hoje SP
    await mkOR({ requestedFor: new Date("2026-03-20T12:00:00Z") }); // futuro
    await mkOR({ requestedFor: new Date("2026-03-01T12:00:00Z") }); // passado
    const today = await listOperationalOrders({ bucket: "today", origin: ["ENCOMENDA"] }, { limit: 100 }, ACTOR, now);
    const future = await listOperationalOrders({ bucket: "future", origin: ["ENCOMENDA"] }, { limit: 100 }, ACTOR, now);
    const hist = await listOperationalOrders({ bucket: "history", origin: ["ENCOMENDA"] }, { limit: 100 }, ACTOR, now);
    expect(today.items.every((i) => i.fulfillmentAt! >= new Date("2026-03-15T03:00:00Z") && i.fulfillmentAt! < new Date("2026-03-16T03:00:00Z"))).toBe(true);
    expect(future.items.every((i) => i.fulfillmentAt! >= new Date("2026-03-16T03:00:00Z"))).toBe(true);
    expect(hist.items.every((i) => i.fulfillmentAt! < new Date("2026-03-15T03:00:00Z"))).toBe(true);
  });

  it("query count constante (=4) independe do volume → sem N+1", async () => {
    for (let i = 0; i < 12; i++) await mkSale({ source: "LOJA", status: "ABERTA", totalRevenue: "1", totalPaid: "0" });
    const r = await listOperationalOrders({}, { limit: 25 }, ACTOR, now);
    expect(r.queryCount).toBe(4);
  });

  it("paginação: sem duplicar entre páginas; total coerente", async () => {
    const { items: p0, total } = await listOperationalOrders({}, { offset: 0, limit: 5 }, ACTOR, now);
    const { items: p1 } = await listOperationalOrders({}, { offset: 5, limit: 5 }, ACTOR, now);
    const ids0 = new Set(p0.map((i) => i.canonicalId));
    const overlap = p1.filter((i) => ids0.has(i.canonicalId));
    expect(overlap.length).toBe(0); // nenhuma linha repetida entre páginas
    expect(total).toBeGreaterThanOrEqual(p0.length + p1.length);
  });

  it("detail: getOperationalOrder por canonicalId + timeline comprovável", async () => {
    // UX-KDS-02: terminal operacional exige entrega registrada (progress ENTREGUE) ou PDV — status CONCLUIDA sozinho é revisão.
    const sale = await mkSale({ source: "LOJA", status: "CONCLUIDA", progress: "ENTREGUE", totalRevenue: "10.00", totalPaid: "10.00", closedAt: now });
    const d = await getOperationalOrder(`sale:${sale.id}`, ACTOR);
    expect(d).not.toBeNull();
    expect(d!.status).toBe("ENTREGUE");
    expect(d!.timeline.some((e) => e.key === "criado")).toBe(true);
    expect(d!.timeline.some((e) => e.key === "concluido")).toBe(true);
  });
});
