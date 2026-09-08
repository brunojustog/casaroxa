import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  listOperationalOrders, getOperationalOrder, listAgenda, type OperationalActor,
} from "@/server/services/operational-order.service";
import { pedidoPathFromCanonicalId, atendimentoHrefFromCanonicalId } from "@/lib/operational-order-url";

/**
 * B2 — Pedidos + Agenda (contra Postgres staging). Semeia fixtures de leitura direto
 * (não exercita write paths). Sem provider externo. actor autorizado. Prova o contrato
 * que as superfícies /pedidos e /agenda consomem, incl. o gap de pré-venda standalone
 * que o bucket `future` (por occurredAt) perderia e o listAgenda (por fulfillment) captura.
 */
const PFX = "b2ped-";
const ACTOR: OperationalActor = { userId: "test-actor", role: "ADMIN" };
const now = new Date("2026-03-15T12:00:00Z"); // SP 09:00 → dia SP [15/03 03:00Z, 16/03 03:00Z)
let productId = "";
let eventId = "";
let winId = "";

async function mkSale(data: any) {
  return prisma.sale.create({ data: { customerName: `${PFX}c`, source: "LOJA", status: "ABERTA", totalRevenue: "10.00", totalPaid: "0", ...data }, select: { id: true, number: true } });
}
async function mkOR(data: any) {
  return prisma.orderRequest.create({ data: { customerName: `${PFX}o`, customerPhone: "5514900000000", requestedFor: now, deliveryMode: "PICKUP", status: "PENDENTE", source: "SITE", kind: "SEMANAL", ...data }, select: { id: true, number: true } });
}
async function addSaleItem(saleId: string) {
  await prisma.saleItem.create({ data: { saleId, productId, quantity: "2.0000", unitPrice: "10.00", unitCost: "3.0000", totalPrice: "20.00", totalCost: "6.0000" } });
}
async function addOrItem(orderRequestId: string) {
  await prisma.orderRequestItem.create({ data: { orderRequestId, productId, quantity: "3.0000", unitPriceSnapshot: "10.00" } });
}

beforeAll(async () => {
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as any, salePrice: "10.00", totalCost: "3.0000", active: true }, select: { id: true } })).id;
  eventId = (await prisma.salesEvent.create({ data: { name: `${PFX}ev`, status: "OPEN", opensAt: now, closesAt: new Date("2026-03-25"), eventDate: new Date("2026-03-21") }, select: { id: true } })).id;
  winId = (await prisma.salesEventWindow.create({ data: { salesEventId: eventId, kind: "PICKUP", label: `${PFX}slot`, startsAt: new Date("2026-03-21T17:00:00Z"), endsAt: new Date("2026-03-21T18:00:00Z") }, select: { id: true } })).id;
});
afterAll(async () => {
  await prisma.saleItem.deleteMany({ where: { sale: { OR: [{ customerName: { startsWith: PFX } }, { salesEventId: eventId }] } } });
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } });
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.sale.deleteMany({ where: { OR: [{ customerName: { startsWith: PFX } }, { salesEventId: eventId }] } });
  await prisma.salesEventWindow.deleteMany({ where: { salesEventId: eventId } });
  await prisma.salesEvent.deleteMany({ where: { id: eventId } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.$disconnect();
});

describe("B2 /pedidos — lista transversal", () => {
  it("mistura Sale + OrderRequest; encomenda vinculada (OR+Sale) aparece 1× (dedup)", async () => {
    const linkedSale = await mkSale({ source: "OUTRO", status: "ABERTA", progress: "PREPARANDO" });
    const or = await mkOR({ status: "APROVADA", saleId: linkedSale.id, requestedFor: now });
    const standalone = await mkSale({ source: "LOJA", openedInPdv: true });
    const { items } = await listOperationalOrders({ search: PFX }, { limit: 100 }, ACTOR, now);
    const mine = items.filter((i) => i.customer.name?.startsWith(PFX));
    // a Sale vinculada NÃO aparece como linha própria
    expect(mine.some((i) => i.links.saleId === linkedSale.id && i.links.orderRequestId === null)).toBe(false);
    // a encomenda aparece 1× (canônica pela OrderRequest), com a Sale dobrada dentro
    const orItem = mine.filter((i) => i.links.orderRequestId === or.id);
    expect(orItem.length).toBe(1);
    expect(orItem[0].canonicalId).toBe(`orderRequest:${or.id}`);
    expect(orItem[0].links.saleId).toBe(linkedSale.id);
    // a venda standalone aparece como sale:
    expect(mine.some((i) => i.canonicalId === `sale:${standalone.id}`)).toBe(true);
  });

  it("busca por número da Sale (#n) e por ER-n", async () => {
    const s = await mkSale({ source: "LOJA" });
    const o = await mkOR({});
    const byHash = await listOperationalOrders({ search: `#${s.number}` }, { limit: 50 }, ACTOR, now);
    expect(byHash.items.some((i) => i.links.saleId === s.id)).toBe(true);
    const byEr = await listOperationalOrders({ search: `ER-${o.number}` }, { limit: 50 }, ACTOR, now);
    expect(byEr.items.some((i) => i.links.orderRequestId === o.id)).toBe(true);
  });

  it("filtro de pagamento (derivado) restringe corretamente", async () => {
    const paid = await mkSale({ status: "CONCLUIDA", totalRevenue: "30.00", totalPaid: "30.00" });
    const pend = await mkSale({ status: "ABERTA", totalRevenue: "30.00", totalPaid: "0" });
    const { items } = await listOperationalOrders({ search: PFX, payment: ["PAGO"] }, { limit: 100 }, ACTOR, now);
    const ids = items.map((i) => i.links.saleId);
    expect(ids).toContain(paid.id);
    expect(ids).not.toContain(pend.id);
  });

  it("filtro de origem restringe corretamente", async () => {
    const site = await mkSale({ source: "SITE" });
    const { items } = await listOperationalOrders({ search: PFX, origin: ["SITE"] }, { limit: 100 }, ACTOR, now);
    expect(items.every((i) => i.origin === "SITE")).toBe(true);
    expect(items.some((i) => i.links.saleId === site.id)).toBe(true);
  });

  it("paginação sem duplicar linha entre páginas", async () => {
    for (let i = 0; i < 8; i++) await mkSale({ source: "LOJA" });
    const p0 = await listOperationalOrders({ search: PFX }, { offset: 0, limit: 5 }, ACTOR, now);
    const p1 = await listOperationalOrders({ search: PFX }, { offset: 5, limit: 5 }, ACTOR, now);
    const set0 = new Set(p0.items.map((i) => i.canonicalId));
    expect(p1.items.filter((i) => set0.has(i.canonicalId)).length).toBe(0);
  });

  it("busca sem correspondência → lista vazia (empty state por filtro)", async () => {
    const { items } = await listOperationalOrders({ search: `${PFX}zzz-inexistente` }, { limit: 50 }, ACTOR, now);
    expect(items.length).toBe(0);
  });
});

describe("B2 /pedidos/[...] — detalhe", () => {
  it("detalhe de encomenda: itens (do OrderRequest quando sem Sale) + href de atendimento", async () => {
    const o = await mkOR({ status: "PENDENTE" });
    await addOrItem(o.id);
    const d = await getOperationalOrder(`orderRequest:${o.id}`, ACTOR);
    expect(d).not.toBeNull();
    expect(d!.displayNumber).toBe(`ER-${o.number}`);
    expect(d!.items.length).toBe(1);
    expect(d!.items[0].quantity).toBe(3);
    expect(d!.items[0].lineTotal).toBe(30); // 3 × 10.00 (Decimal)
    expect(atendimentoHrefFromCanonicalId(d!.canonicalId)).toBe(`/encomendas/${o.id}`);
    expect(pedidoPathFromCanonicalId(d!.canonicalId)).toBe(`/pedidos/order-request/${o.id}`);
  });

  it("detalhe de Sale: itens da própria Sale + timeline comprovável", async () => {
    // UX-KDS-02: terminal operacional exige entrega registrada (progress ENTREGUE) ou PDV.
    const s = await mkSale({ status: "CONCLUIDA", progress: "ENTREGUE", totalRevenue: "20.00", totalPaid: "20.00", closedAt: now });
    await addSaleItem(s.id);
    const d = await getOperationalOrder(`sale:${s.id}`, ACTOR);
    expect(d!.status).toBe("ENTREGUE");
    expect(d!.items.length).toBe(1);
    expect(d!.items[0].lineTotal).toBe(20);
    expect(d!.timeline.some((e) => e.key === "criado")).toBe(true);
    expect(d!.timeline.some((e) => e.key === "concluido")).toBe(true);
    expect(atendimentoHrefFromCanonicalId(d!.canonicalId)).toBe(`/vendas/${s.id}`);
  });

  it("id inexistente → null (404 na página)", async () => {
    expect(await getOperationalOrder("sale:nao-existe-xyz", ACTOR)).toBeNull();
    expect(await getOperationalOrder("orderRequest:nao-existe-xyz", ACTOR)).toBeNull();
  });
});

describe("B2 /agenda — futuro por fulfillment (SP)", () => {
  it("encomenda futura entra; hoje e passado NÃO entram na Agenda", async () => {
    const fut = await mkOR({ status: "APROVADA", requestedFor: new Date("2026-03-20T14:00:00Z") }); // futuro
    await mkOR({ status: "APROVADA", requestedFor: new Date("2026-03-15T15:00:00Z") }); // hoje
    await mkOR({ status: "APROVADA", requestedFor: new Date("2026-03-10T14:00:00Z") }); // passado
    const { days } = await listAgenda(ACTOR, now);
    const all = days.flatMap((d) => d.items);
    expect(all.some((i) => i.links.orderRequestId === fut.id)).toBe(true);
    // hoje/passado ausentes
    expect(all.every((i) => i.fulfillmentAt! >= new Date("2026-03-16T03:00:00Z"))).toBe(true);
  });

  it("GAP: pré-venda standalone (occurredAt passado, evento futuro) aparece na Agenda mas NÃO no bucket future", async () => {
    const pre = await mkSale({ source: "SITE", salesEventId: eventId, salesEventWindowId: winId, occurredAt: new Date("2026-03-10T12:00:00Z") });
    // listAgenda captura pelo fulfillment (window.startsAt futuro)
    const { days } = await listAgenda(ACTOR, now);
    const inAgenda = days.flatMap((d) => d.items).find((i) => i.links.saleId === pre.id);
    expect(inAgenda, "pré-venda deve aparecer na Agenda").toBeTruthy();
    expect(inAgenda!.origin).toBe("PRE_VENDA");
    // bucket future do list filtra por occurredAt (passado) → perderia esta pré-venda
    const fut = await listOperationalOrders({ bucket: "future" }, { limit: 200 }, ACTOR, now);
    expect(fut.items.some((i) => i.links.saleId === pre.id)).toBe(false);
  });

  it("CANCELADO e pedidos sem data NÃO entram na Agenda", async () => {
    const cancel = await mkOR({ status: "CANCELADA", requestedFor: new Date("2026-03-22T14:00:00Z") });
    const balcao = await mkSale({ source: "LOJA", openedInPdv: true }); // sem fulfillment
    const { days } = await listAgenda(ACTOR, now);
    const all = days.flatMap((d) => d.items);
    expect(all.some((i) => i.links.orderRequestId === cancel.id)).toBe(false);
    expect(all.some((i) => i.links.saleId === balcao.id)).toBe(false);
  });

  it("agrupa por dia SP ascendente; dentro do dia ordena por horário", async () => {
    const late = await mkOR({ status: "APROVADA", requestedFor: new Date("2026-03-19T20:00:00Z") }); // SP 17:00
    const early = await mkOR({ status: "APROVADA", requestedFor: new Date("2026-03-19T13:00:00Z") }); // SP 10:00
    const { days } = await listAgenda(ACTOR, now);
    const day19 = days.find((d) => d.dayKey === "2026-03-19");
    expect(day19, "dia 19/03 deve existir").toBeTruthy();
    const idxEarly = day19!.items.findIndex((i) => i.links.orderRequestId === early.id);
    const idxLate = day19!.items.findIndex((i) => i.links.orderRequestId === late.id);
    expect(idxEarly).toBeGreaterThanOrEqual(0);
    expect(idxEarly).toBeLessThan(idxLate); // 10:00 antes de 17:00
    // dias em ordem ascendente
    const keys = days.map((d) => d.dayKey);
    expect([...keys]).toEqual([...keys].sort());
  });

  it("actor obrigatório em listAgenda", async () => {
    await expect(listAgenda(null as any, now)).rejects.toThrow();
  });
});
