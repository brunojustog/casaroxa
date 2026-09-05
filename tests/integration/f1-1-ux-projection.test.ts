/**
 * F1.1-UX — projeção OperationalOrder consciente do lifecycle atual (doc 131).
 * Matriz de estados reais (venda pura × encomenda vinculada) + fixtures HISTÓRICAS genéricas
 * (timestamps antigos, sem ids reais dos 9 R2) e RECENTES. READ-ONLY sobre o domínio: só cria
 * fixtures escopadas por prefixo `f11ux-` e lê o read model. Nenhuma ação de reparo é oferecida.
 * Banco real de staging (5544). NUNCA produção.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  getOperationalOrder, listAgenda, listOperationalOrders, listToday, type OperationalActor,
} from "@/server/services/operational-order.service";
import { deriveCapabilities } from "@/domain/operational-capabilities";

const PFX = "f11ux-";
const ADMIN: OperationalActor = { userId: "f11ux-admin", role: "ADMIN" };
const OPER: OperationalActor = { userId: "f11ux-oper", role: "OPERADOR" };
// "agora" fixo (dia SP 15/03/2026) — histórico = semanas antes; recente = mesmo dia.
const NOW = new Date("2026-03-15T14:00:00Z");
const OLD = new Date("2026-02-20T15:00:00Z");
let productId = "";

const mkSale = (data: Record<string, unknown>) =>
  prisma.sale.create({
    data: {
      source: "LOJA", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s`, totalRevenue: "10.00", totalPaid: "0",
      occurredAt: NOW, createdAt: NOW,
      items: { create: [{ productId, quantity: "1.0000", unitPrice: "10.00", unitCost: "1.00", totalPrice: "10.00", totalCost: "1.00" }] },
      ...data,
    } as never,
    select: { id: true, number: true },
  });
const mkOR = (data: Record<string, unknown>) =>
  prisma.orderRequest.create({
    data: {
      customerName: `${PFX}o`, customerPhone: "5514900000000", deliveryMode: "PICKUP", status: "PENDENTE", source: "SITE", kind: "SEMANAL",
      requestedFor: NOW, createdAt: NOW,
      items: { create: [{ productId, quantity: "1.0000", unitPriceSnapshot: "10.00" }] },
      ...data,
    } as never,
    select: { id: true, number: true },
  });
/** Encomenda + Sale vinculada com estados controlados (sem passar por services — só o read model está em teste). */
async function linked(orStatus: string, saleStatus: string, saleProgress: string, at: Date = NOW) {
  const sale = await mkSale({
    status: saleStatus, progress: saleProgress, source: "OUTRO", occurredAt: at, createdAt: at,
    closedAt: saleStatus === "CONCLUIDA" ? at : null, cancelledAt: saleStatus === "CANCELADA" ? at : null,
    totalPaid: saleStatus === "CONCLUIDA" ? "10.00" : "0",
  });
  const or = await mkOR({ status: orStatus, saleId: sale.id, requestedFor: at, createdAt: at, approvedAt: at });
  return { or, sale, cid: `orderRequest:${or.id}` };
}

async function cleanup() {
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
}
beforeAll(async () => {
  await cleanup();
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "10.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
});
afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

const NO_REPAIR = (o: NonNullable<Awaited<ReturnType<typeof getOperationalOrder>>>) =>
  deriveCapabilities({ status: o.status, kind: o.links.orderRequestId ? "orderRequest" : "sale", deliveryMode: o.deliveryMode, consistency: o.consistency, role: "ADMIN" });

describe("F1.1-UX — venda pura", () => {
  it("ABERTA + não terminal → OK, sem diagnóstico; ações normais", async () => {
    const s = await mkSale({ progress: "PREPARANDO" });
    const o = (await getOperationalOrder(`sale:${s.id}`, OPER))!;
    expect(o).toMatchObject({ status: "EM_PRODUCAO", consistency: "OK", divergence: null });
    expect(NO_REPAIR(o).primary).toBe("MARK_READY");
  });
  it("ABERTA × progress ENTREGUE (estado impossível hoje; histórico DATA-031) → DIVERGENT com diagnóstico humano; terminal; nenhuma ação", async () => {
    const s = await mkSale({ progress: "ENTREGUE", occurredAt: OLD, createdAt: OLD });
    const o = (await getOperationalOrder(`sale:${s.id}`, ADMIN))!;
    expect(o.status).toBe("ENTREGUE"); expect(o.consistency).toBe("DIVERGENT");
    expect(o.divergence).toMatchObject({ kind: "SALE_OPEN_PROGRESS_DELIVERED", reviewRequired: true, autoRepair: false });
    expect(o.divergence!.message).toMatch(/não corresponde ao andamento/);
    expect(o.divergence!.message).not.toMatch(/ABERTA|PROGRESS_MAP|enum/);
    const c = NO_REPAIR(o);
    expect(c.actions).toEqual([]); expect(c.terminal).toBe(true); expect(c.blockedByDivergence).toBe(true);
  });
  it("CONCLUIDA × progress ENTREGUE → terminal OK", async () => {
    const s = await mkSale({ status: "CONCLUIDA", progress: "ENTREGUE", closedAt: NOW, totalPaid: "10.00" });
    const o = (await getOperationalOrder(`sale:${s.id}`, OPER))!;
    expect(o).toMatchObject({ status: "ENTREGUE", consistency: "OK", divergence: null });
    expect(NO_REPAIR(o).terminal).toBe(true);
  });
  it("CONCLUIDA × progress NOVO (PDV/balcão/online — caminho canônico que não usa progress) → terminal OK, não é corrupção", async () => {
    const s = await mkSale({ status: "CONCLUIDA", progress: "NOVO", openedInPdv: true, closedAt: NOW, totalPaid: "10.00" });
    const o = (await getOperationalOrder(`sale:${s.id}`, OPER))!;
    expect(o).toMatchObject({ status: "ENTREGUE", consistency: "OK", divergence: null, origin: "PDV" });
  });
});

describe("F1.1-UX — encomenda vinculada (OrderRequest é a autoridade operacional)", () => {
  it("OR APROVADA/PENDENTE + Sale ABERTA → OK", async () => {
    const a = await linked("APROVADA", "ABERTA", "NOVO");
    expect((await getOperationalOrder(a.cid, OPER))!).toMatchObject({ status: "CONFIRMADO", consistency: "OK", divergence: null });
  });
  it("OR PRONTA + Sale ABERTA (progress atrasado PREPARANDO) → PRONTO OK — PROGRESS_MAP não é invariante de igualdade", async () => {
    const a = await linked("PRONTA", "ABERTA", "PREPARANDO");
    const o = (await getOperationalOrder(a.cid, OPER))!;
    expect(o).toMatchObject({ status: "PRONTO", consistency: "OK", divergence: null });
    expect(NO_REPAIR(o).primary).toBe("COMPLETE");
  });
  it("OR ENTREGUE + Sale CONCLUIDA (progress NOVO — conclusão canônica) → ENTREGUE OK (A07 pós-reconciliação tem exatamente esta forma)", async () => {
    const a = await linked("ENTREGUE", "CONCLUIDA", "NOVO");
    expect((await getOperationalOrder(a.cid, OPER))!).toMatchObject({ status: "ENTREGUE", consistency: "OK", divergence: null });
  });
  it("OR ENTREGUE + Sale ABERTA (DATA-018 histórico) → DIVERGENT, revisão manual, sem ação", async () => {
    const a = await linked("ENTREGUE", "ABERTA", "NOVO", OLD);
    const o = (await getOperationalOrder(a.cid, ADMIN))!;
    expect(o.consistency).toBe("DIVERGENT"); expect(o.divergence?.kind).toBe("ORDER_DELIVERED_SALE_OPEN");
    expect(NO_REPAIR(o).actions).toEqual([]);
  });
  it("OR não terminal + Sale CONCLUIDA — fixture HISTÓRICA (timestamps antigos, forma dos 9 R2) → DIVERGENT 'revisão manual', status = OR, nenhuma ação de reparo", async () => {
    const a = await linked("PRONTA", "CONCLUIDA", "NOVO", OLD);
    const o = (await getOperationalOrder(a.cid, ADMIN))!;
    expect(o.status).toBe("PRONTO"); expect(o.consistency).toBe("DIVERGENT");
    expect(o.divergence).toMatchObject({ kind: "SALE_CONCLUDED_ORDER_OPEN", reviewRequired: true, autoRepair: false });
    expect(o.divergence!.message).toMatch(/revisão manual/i); expect(o.divergence!.message).not.toMatch(/corrija agora/i);
    const c = NO_REPAIR(o);
    expect(c.actions).toEqual([]); expect(c.primary).toBeNull(); expect(c.blockedByDivergence).toBe(true);
    // timeline comprovável mantém a data antiga da conclusão (contexto temporal = diagnóstico, não regra)
    expect(o.timeline.find((t) => t.key === "concluido")?.at.getTime()).toBe(OLD.getTime());
  });
  it("OR não terminal + Sale CONCLUIDA — fixture RECENTE (nova divergência pós-F1.2) → MESMA classificação DIVERGENT (sem heurística temporal na regra)", async () => {
    const a = await linked("EM_PRODUCAO", "CONCLUIDA", "NOVO", NOW);
    const o = (await getOperationalOrder(a.cid, ADMIN))!;
    expect(o.status).toBe("EM_PRODUCAO"); expect(o.consistency).toBe("DIVERGENT");
    expect(o.divergence?.kind).toBe("SALE_CONCLUDED_ORDER_OPEN");
    expect(NO_REPAIR(o).actions).toEqual([]);
  });
  it("OR PRONTA + Sale SAIU_ENTREGA (bridge B3.1) → EM_ENTREGA OK; OR PRONTA + Sale progress ENTREGUE → DIVERGENT", async () => {
    const b = await linked("PRONTA", "ABERTA", "SAIU_ENTREGA");
    expect((await getOperationalOrder(b.cid, OPER))!).toMatchObject({ status: "EM_ENTREGA", consistency: "OK" });
    const d = await linked("PRONTA", "ABERTA", "ENTREGUE");
    const o = (await getOperationalOrder(d.cid, ADMIN))!;
    expect(o.consistency).toBe("DIVERGENT"); expect(o.divergence?.kind).toBe("SALE_PROGRESS_DELIVERED_ORDER_OPEN");
  });
  it("OR ENTREGUE sem Sale (legado pré-vínculo) → ENTREGUE / LEGACY, sem diagnóstico de divergência", async () => {
    const or = await mkOR({ status: "ENTREGUE", requestedFor: OLD, createdAt: OLD });
    const o = (await getOperationalOrder(`orderRequest:${or.id}`, ADMIN))!;
    expect(o).toMatchObject({ status: "ENTREGUE", consistency: "LEGACY", divergence: null });
  });
});

describe("F1.1-UX — /hoje, /pedidos, /agenda com divergências (nada some, nada duplica, nada vira trabalho ativo)", () => {
  it("/hoje: divergentes vão para `review` (contados em counts.revisao), fora de hoje/atrasados e dos concluídos; canônicos seguem normais", async () => {
    const histDiv = await linked("PRONTA", "CONCLUIDA", "NOVO", new Date("2026-03-10T15:00:00Z")); // 5 dias atrás (janela de atrasados)
    const todayDiv = await mkSale({ progress: "ENTREGUE" }); // ABERTA×ENTREGUE hoje
    const todayOk = await linked("PRONTA", "ABERTA", "NOVO");
    const doneOk = await mkSale({ status: "CONCLUIDA", progress: "ENTREGUE", closedAt: NOW, totalPaid: "10.00" });
    const r = await listToday(OPER, NOW);
    const mine = <T extends { customer: { name: string | null } }>(arr: T[]) => arr.filter((i) => i.customer.name?.startsWith(PFX));
    const ids = (arr: { canonicalId: string }[]) => arr.map((i) => i.canonicalId);
    expect(ids(mine(r.review))).toEqual(expect.arrayContaining([histDiv.cid, `sale:${todayDiv.id}`]));
    expect(ids(mine(r.today))).toContain(todayOk.cid);
    expect(ids(mine(r.today))).not.toContain(`sale:${todayDiv.id}`);
    expect(ids(mine(r.overdue))).not.toContain(histDiv.cid);
    expect(ids([...r.today, ...r.overdue])).not.toContain(`sale:${doneOk.id}`);
    expect(r.counts.revisao).toBe(r.review.length);
    expect(r.counts.revisao).toBeGreaterThanOrEqual(2);
    // sem duplicação entre filas
    const all = ids([...r.today, ...r.overdue, ...r.review]);
    expect(new Set(all).size).toBe(all.length);
    // divergente não conta como pronto/atrasado; capabilities sem ação
    const rev = r.review.find((i) => i.canonicalId === histDiv.cid)!;
    expect(rev.capabilities.actions).toEqual([]); expect(rev.capabilities.blockedByDivergence).toBe(true);
    expect(r.counts.prontos).toBe([...r.today, ...r.overdue].filter((i) => i.status === "PRONTO").length);
  });
  it("/pedidos: divergentes continuam listados (uma linha cada) com consistency DIVERGENT; filtro de status usa o status derivado", async () => {
    const div = await linked("PRONTA", "CONCLUIDA", "NOVO", NOW);
    const okl = await linked("PRONTA", "ABERTA", "NOVO", NOW);
    const { items } = await listOperationalOrders({ bucket: "today", search: `${PFX}o` } as never, { limit: 100, offset: 0 }, ADMIN, NOW);
    const rows = items.filter((i) => [div.cid, okl.cid].includes(i.canonicalId));
    expect(rows.map((i) => i.canonicalId).sort()).toEqual([div.cid, okl.cid].sort());
    expect(rows.find((i) => i.canonicalId === div.cid)).toMatchObject({ status: "PRONTO", consistency: "DIVERGENT" });
    expect(rows.find((i) => i.canonicalId === div.cid)!.divergence?.kind).toBe("SALE_CONCLUDED_ORDER_OPEN");
    expect(rows.find((i) => i.canonicalId === okl.cid)).toMatchObject({ status: "PRONTO", consistency: "OK" });
  });
  it("/agenda: encomenda futura divergente não some nem duplica", async () => {
    const fut = new Date("2026-03-18T15:00:00Z");
    const div = await linked("EM_PRODUCAO", "CONCLUIDA", "NOVO", fut);
    const okl = await linked("EM_PRODUCAO", "ABERTA", "NOVO", fut);
    const ag = await listAgenda(OPER, NOW, { horizonDays: 14 });
    const all = ag.days.flatMap((d) => d.items).filter((i) => [div.cid, okl.cid].includes(i.canonicalId));
    expect(all.map((i) => i.canonicalId).sort()).toEqual([div.cid, okl.cid].sort());
    expect(all.find((i) => i.canonicalId === div.cid)?.consistency).toBe("DIVERGENT");
  });
});
