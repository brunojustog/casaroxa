import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { listToday, type OperationalActor } from "@/server/services/operational-order.service";
import { filtrarHoje } from "@/domain/hoje-filtro";

// B3 — cockpit /hoje (listToday). Postgres staging. now fixo → dia SP [15/03 03:00Z, 16/03 03:00Z).
const PFX = "b3hoje-";
const ACTOR: OperationalActor = { userId: "test-actor", role: "OPERADOR" };
const now = new Date("2026-03-15T12:00:00Z");
let productId = "";

const mkOR = (data: any) => prisma.orderRequest.create({ data: { customerName: `${PFX}o`, customerPhone: "5514900000000", deliveryMode: "PICKUP", status: "PENDENTE", source: "SITE", kind: "SEMANAL", items: { create: [{ productId, quantity: 2, unitPriceSnapshot: "10.00" }] }, ...data }, select: { id: true } });
const mkSale = (data: any) => prisma.sale.create({ data: { source: "LOJA", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s`, totalRevenue: "10.00", totalPaid: "0", items: { create: [{ productId, quantity: 1, unitPrice: "10.00", unitCost: "3.0000", totalPrice: "10.00", totalCost: "3.0000" }] }, ...data }, select: { id: true } });

beforeAll(async () => {
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as any, salePrice: "10.00", totalCost: "3.0000", active: true }, select: { id: true } })).id;
});
afterAll(async () => {
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

describe("B3 listToday — bucketing hoje/atrasados/futuro (SP)", () => {
  it("hoje inclui agendado-hoje e imediato-hoje; exclui futuro, ontem-terminal e conta atrasados", async () => {
    const todayOR = await mkOR({ status: "APROVADA", requestedFor: new Date("2026-03-15T15:00:00Z") }); // SP 12:00 hoje
    const overdueOR = await mkOR({ status: "EM_PRODUCAO", requestedFor: new Date("2026-03-13T15:00:00Z") }); // 2 dias atrás, não-terminal
    const futureOR = await mkOR({ status: "APROVADA", requestedFor: new Date("2026-03-20T15:00:00Z") }); // futuro
    const ystDelivered = await mkOR({ status: "ENTREGUE", requestedFor: new Date("2026-03-14T15:00:00Z") }); // ontem, terminal
    // imediato hoje (sem fulfillment) → refDate = createdAt (setado explícito p/ hoje)
    const immediate = await mkSale({ occurredAt: new Date("2026-03-15T14:00:00Z"), createdAt: new Date("2026-03-15T14:00:00Z") });
    // concluído hoje (PDV: entrega no ato — UX-KDS-02) → contador, fora da fila
    await mkSale({ status: "CONCLUIDA", openedInPdv: true, occurredAt: new Date("2026-03-15T13:00:00Z"), createdAt: new Date("2026-03-15T13:00:00Z"), closedAt: new Date("2026-03-15T13:30:00Z") });

    const r = await listToday(ACTOR, now);
    const mineToday = r.today.filter((i) => i.customer.name?.startsWith(PFX));
    const mineOverdue = r.overdue.filter((i) => i.customer.name?.startsWith(PFX));
    const has = (arr: any[], id: string) => arr.some((i) => i.links.orderRequestId === id || i.links.saleId === id);

    // HOJE: agendado-hoje + imediato-hoje
    expect(has(mineToday, todayOR.id)).toBe(true);
    expect(has(mineToday, immediate.id)).toBe(true);
    // NÃO em hoje: futuro, atrasado, ontem-terminal
    expect(has(mineToday, futureOR.id)).toBe(false);
    expect(has(mineToday, overdueOR.id)).toBe(false);
    expect(has(mineToday, ystDelivered.id)).toBe(false);
    // ATRASADOS: overdueOR (não some — ponto 3C)
    expect(has(mineOverdue, overdueOR.id)).toBe(true);
    // ontem-terminal não vai pra atrasados nem hoje
    expect(has(mineOverdue, ystDelivered.id)).toBe(false);
    // tz: todos os de "hoje" têm refDate dentro do dia SP
    for (const i of mineToday) {
      const ref = i.fulfillmentAt ?? i.createdAt;
      expect(ref >= new Date("2026-03-15T03:00:00Z") && ref < new Date("2026-03-16T03:00:00Z")).toBe(true);
    }
    // concluídos hoje contam (>=1 do fixture)
    expect(r.completedTodayCount).toBeGreaterThanOrEqual(1);
    // Os ITENS concluidos passaram a ser devolvidos (antes so havia o contador),
    // porque os cartoes do /hoje viraram FILTRO e um cartao clicavel precisa da
    // propria lista. O contador deriva do array, entao nao podem divergir.
    expect(r.completedToday.length).toBe(r.completedTodayCount);
    for (const c of r.completedToday) expect(c.status).toBe("ENTREGUE");
    // atrasados count reflete a fila de overdue
    expect(r.counts.atrasados).toBe(r.overdue.length);

    // O INVARIANTE DA TELA, medido contra dados reais: o numero do cartao e o
    // tamanho da lista que o clique abre. Se divergir, o operador perde a
    // confianca na tela inteira -- e num domingo de pico nao ha tempo de
    // descobrir se o errado e o numero ou a lista.
    const listas = { today: r.today, overdue: r.overdue, review: r.review, completedToday: r.completedToday };
    expect(filtrarHoje(listas, "aguardando").length).toBe(r.counts.aguardando);
    expect(filtrarHoje(listas, "producao").length).toBe(r.counts.emProducao);
    expect(filtrarHoje(listas, "prontos").length).toBe(r.counts.prontos);
    expect(filtrarHoje(listas, "entrega").length).toBe(r.counts.emEntrega);
    expect(filtrarHoje(listas, "atrasados").length).toBe(r.counts.atrasados);
    expect(filtrarHoje(listas, "revisao").length).toBe(r.counts.revisao);
    expect(filtrarHoje(listas, "concluidos").length).toBe(r.completedTodayCount);
  });

  it("capabilities vêm no item (server-side): agendado APROVADA → START_PRODUCTION; atrasado EM_PRODUCAO → MARK_READY", async () => {
    const r = await listToday(ACTOR, now);
    const t = r.today.find((i) => i.customer.name?.startsWith(PFX) && i.status === "CONFIRMADO"); // APROVADA→CONFIRMADO
    expect(t?.capabilities.primary).toBe("START_PRODUCTION");
    const o = r.overdue.find((i) => i.customer.name?.startsWith(PFX) && i.status === "EM_PRODUCAO");
    expect(o?.capabilities.primary).toBe("MARK_READY");
    // itemSummary presente (nomes de item, não id)
    expect(t?.itemSummary).toMatch(new RegExp(PFX));
  });

  it("actor obrigatório", async () => {
    await expect(listToday(null as any, now)).rejects.toThrow();
  });
});
