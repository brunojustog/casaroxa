import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
// WhatsApp totalmente mockado — conta sends por evento, ZERO I/O real.
const wa = vi.hoisted(() => ({ calls: 0, byEvent: {} as Record<string, number>, fail: false }));
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn(async (input: any) => {
    wa.calls++;
    wa.byEvent[input?.event ?? "?"] = (wa.byEvent[input?.event ?? "?"] ?? 0) + 1;
    if (wa.fail) return { ok: false, status: "FAILED", logId: "x", error: "mock" };
    return { ok: true, status: "SENT", logId: "x", externalId: "mock-id" };
  }),
}));

import { prisma } from "@/lib/prisma";
import {
  setOrderRequestStatus,
  rejectOrderRequest,
  approveOrderRequest,
} from "@/server/services/order-request.service";

/**
 * DATA-010B — claim atômico nas transições de OrderRequest (setOrderRequestStatus,
 * rejectOrderRequest). Correção: `updateMany WHERE id+status=expected`+count===1,
 * efeitos e WhatsApp SÓ no vencedor, tudo na mesma tx (rollback atômico). loser
 * count===0 → idempotente (já no destino, sem reenvio) ou conflito.
 *
 * VERDES pós-fix. Postgres real. WhatsApp mockado. Cleanup no finally.
 * NÃO cobre outbox/durabilidade (OPS/EXT-02) nem DATA-018 (ambos OPEN).
 */
const PFX = "data010b-";
let adminId: string;
let connBefore = 0;

async function conns(): Promise<number> {
  const r = await prisma.$queryRawUnsafe<{ c: bigint }[]>("SELECT count(*)::int AS c FROM pg_stat_activity");
  return Number(r[0].c);
}
function resetWa() { wa.calls = 0; wa.byEvent = {}; wa.fail = false; }
// OPS/EXT-02: READY/REJECTED agora são INTENÇÕES de outbox (não send direto). O worker
// entrega depois. Aqui checamos a intenção criada na tx.
async function readyIntents(orderId: string) { return prisma.outboundNotification.count({ where: { purpose: "ORDER_REQUEST_READY", aggregateId: orderId } }); }
async function rejectedIntents(orderId: string) { return prisma.outboundNotification.count({ where: { purpose: "ORDER_REQUEST_REJECTED", aggregateId: orderId } }); }
async function cleanup() {
  await prisma.outboundNotification.deleteMany({ where: { recipient: "5514900000010" } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
}

let productId: string;

async function order(status: any, opts: { withSale?: boolean } = {}): Promise<{ orderId: string; saleId: string | null }> {
  let saleId: string | null = null;
  if (opts.withSale) {
    // DATA-018: a Sale precisa de ≥1 item — ENTREGUE agora conclui via concludeSaleCore
    // (produto sem ficha → 0 SAIDA, mas conclui). Sem item, concludeSaleCore recusaria.
    const s = await prisma.sale.create({
      data: {
        status: "ABERTA", customerName: `${PFX}o`, source: "OUTRO",
        items: { create: [{ productId, quantity: 1, unitPrice: "10.00", unitCost: "0.0000", totalPrice: "10.00", totalCost: "0.0000" }] },
      },
      select: { id: true },
    });
    saleId = s.id;
  }
  const o = await prisma.orderRequest.create({
    data: {
      customerName: `${PFX}o`, customerPhone: `5514900000010`,
      requestedFor: new Date(Date.now() + 86400000), deliveryMode: "PICKUP",
      status, saleId,
    },
    select: { id: true },
  });
  return { orderId: o.id, saleId };
}

beforeAll(async () => {
  const u = await prisma.user.upsert({
    where: { email: `${PFX}admin@t.local` }, update: {},
    create: { email: `${PFX}admin@t.local`, name: `${PFX}admin`, passwordHash: "x", role: "ADMIN" },
    select: { id: true },
  });
  adminId = u.id;
  await cleanup();
  const prod = await prisma.product.upsert({ where: { name: `${PFX}prod` }, update: {}, create: { name: `${PFX}prod`, category: "EXTRAS" as any, salePrice: "10.00", totalCost: "0.0000", active: true }, select: { id: true } });
  productId = prod.id;
  connBefore = await conns();
});
afterAll(async () => {
  await cleanup();
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  const c = await conns();
  await prisma.$disconnect();
  expect(c).toBeLessThanOrEqual(connBefore + 3);
});

// ===================== setOrderRequestStatus =====================
describe("DATA-010B — setOrderRequestStatus (claim atômico)", () => {
  it("1a) EM_PRODUCAO→PRONTA 2× concorrente → 1 transição + 1 WhatsApp READY (5 rodadas)", async () => {
    let maxReady = 0;
    for (let r = 0; r < 5; r++) {
      const { orderId } = await order("EM_PRODUCAO", { withSale: true });
      resetWa();
      const res = await Promise.allSettled([
        setOrderRequestStatus(orderId, "PRONTA" as any),
        setOrderRequestStatus(orderId, "PRONTA" as any),
      ]);
      maxReady = Math.max(maxReady, await readyIntents(orderId));
      // ambas retornam (winner + loser idempotente); nenhuma lança
      expect(res.every((x) => x.status === "fulfilled")).toBe(true);
      expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } })).status).toBe("PRONTA");
    }
    expect(maxReady).toBe(1); // só o vencedor cria a intenção (UNIQUE)
  });

  it("1b) conflitante EM_PRODUCAO→PRONTA × EM_PRODUCAO→CANCELADA → exatamente 1 vence, sem estado impossível (10 rodadas)", async () => {
    let impossible = 0, fulfilledMax = 0, threwCount = 0;
    for (let r = 0; r < 10; r++) {
      const { orderId, saleId } = await order("EM_PRODUCAO", { withSale: true });
      resetWa();
      const res = await Promise.allSettled([
        setOrderRequestStatus(orderId, "PRONTA" as any),
        setOrderRequestStatus(orderId, "CANCELADA" as any),
      ]);
      fulfilledMax = Math.max(fulfilledMax, res.filter((x) => x.status === "fulfilled").length);
      threwCount += res.filter((x) => x.status === "rejected").length;
      const o = await prisma.orderRequest.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } });
      const s = await prisma.sale.findUniqueOrThrow({ where: { id: saleId! }, select: { status: true } });
      if ((o.status !== "CANCELADA" && s.status === "CANCELADA") || (o.status === "CANCELADA" && s.status !== "CANCELADA")) impossible++;
    }
    expect(impossible).toBe(0);      // Sale sempre coerente com o status da encomenda
    expect(fulfilledMax).toBe(1);    // só 1 vence; o outro é conflito (rejected)
    expect(threwCount).toBe(10);     // 1 perdedor por rodada lança conflito
  });

  it("1e) PRONTA→ENTREGUE 2× concorrente → estado coerente (Sale CONCLUIDA 1×), sem impossível (5 rodadas)", async () => {
    for (let r = 0; r < 5; r++) {
      const { orderId, saleId } = await order("PRONTA", { withSale: true });
      const res = await Promise.allSettled([
        setOrderRequestStatus(orderId, "ENTREGUE" as any),
        setOrderRequestStatus(orderId, "ENTREGUE" as any),
      ]);
      // winner transiciona; loser é idempotente (mesmo destino) — nenhuma lança
      expect(res.every((x) => x.status === "fulfilled")).toBe(true);
      expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } })).status).toBe("ENTREGUE");
      expect((await prisma.sale.findUniqueOrThrow({ where: { id: saleId! }, select: { status: true } })).status).toBe("CONCLUIDA");
    }
  });

  it("1d) retry SEQUENCIAL (já PRONTA) → no-op idempotente, 1 intenção (sem duplicar)", async () => {
    const { orderId } = await order("EM_PRODUCAO", { withSale: true });
    await setOrderRequestStatus(orderId, "PRONTA" as any);
    const r2 = await setOrderRequestStatus(orderId, "PRONTA" as any); // idempotente, não lança
    expect(r2.status).toBe("PRONTA");
    expect(await readyIntents(orderId)).toBe(1); // só 1 intenção (UNIQUE)
  });

  it("1c) stale/conflito: transição inválida a partir do estado atual → BusinessError, sem efeito", async () => {
    const { orderId, saleId } = await order("PRONTA", { withSale: true });
    // ENTREGUE já não permite PRONTA; e EM_PRODUCAO não é alcançável de PRONTA
    let threw = false;
    await setOrderRequestStatus(orderId, "EM_PRODUCAO" as any).catch(() => { threw = true; });
    expect(threw).toBe(true);
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } })).status).toBe("PRONTA");
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: saleId! }, select: { status: true } })).status).toBe("ABERTA");
  });

  it("8) transição legítima única continua funcionando (APROVADA→EM_PRODUCAO→PRONTA→ENTREGUE)", async () => {
    const { orderId, saleId } = await order("APROVADA", { withSale: true });
    resetWa();
    expect((await setOrderRequestStatus(orderId, "EM_PRODUCAO" as any)).status).toBe("EM_PRODUCAO");
    expect((await setOrderRequestStatus(orderId, "PRONTA" as any)).status).toBe("PRONTA");
    expect((await setOrderRequestStatus(orderId, "ENTREGUE" as any)).status).toBe("ENTREGUE");
    expect(await readyIntents(orderId)).toBe(1);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: saleId! }, select: { status: true } })).status).toBe("CONCLUIDA");
  });
});

// ===================== rollback atômico (G) =====================
describe("DATA-010B — rollback atômico (claim + efeito na mesma tx)", () => {
  it("G) claim vence mas o efeito na Sale falha → tudo rollback, status original permanece", async () => {
    const { orderId, saleId } = await order("PRONTA", { withSale: true });
    // Cria referência pendente: apaga a Sale SEM disparar o SetNull (FK triggers off
    // via session_replication_role dentro da MESMA conexão da tx) → saleId dangling.
    let danglingReady = false;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`);
        await tx.$executeRawUnsafe(`DELETE FROM "Sale" WHERE id = $1`, saleId);
      });
      const stillLinked = await prisma.orderRequest.findUniqueOrThrow({ where: { id: orderId }, select: { saleId: true } });
      danglingReady = stillLinked.saleId === saleId; // saleId preservado (SetNull pulado)
    } catch {
      danglingReady = false;
    }
    if (!danglingReady) {
      // Sem permissão p/ FK bypass — não força o rollback; caracteriza como skip explícito.
      console.log("[G] FK bypass indisponível (permissão) — rollback não forçado neste ambiente");
      return;
    }
    // ENTREGUE tenta tx.sale.update no saleId dangling → P2025 → tx inteira rollback.
    let threw = false;
    await setOrderRequestStatus(orderId, "ENTREGUE" as any).catch(() => { threw = true; });
    expect(threw).toBe(true);
    // status NÃO avançou (rollback do claim junto com o efeito)
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } })).status).toBe("PRONTA");
    // limpa o dangling manualmente
    await prisma.orderRequest.update({ where: { id: orderId }, data: { saleId: null } }).catch(() => {});
  });
});

// ===================== rejectOrderRequest =====================
describe("DATA-010B — rejectOrderRequest (claim atômico)", () => {
  it("2a) reject 2× concorrente → 1 RECUSADA + 1 WhatsApp REJECTED (5 rodadas)", async () => {
    let maxRej = 0;
    for (let r = 0; r < 5; r++) {
      const { orderId } = await order("PENDENTE");
      resetWa();
      const res = await Promise.allSettled([
        rejectOrderRequest(orderId, { rejectionReason: "sem estoque" } as any),
        rejectOrderRequest(orderId, { rejectionReason: "sem estoque" } as any),
      ]);
      maxRej = Math.max(maxRej, await rejectedIntents(orderId));
      expect(res.every((x) => x.status === "fulfilled")).toBe(true); // winner + idempotente
      expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } })).status).toBe("RECUSADA");
    }
    expect(maxRej).toBe(1); // só o vencedor cria a intenção
  });

  it("2b) reject × approve concorrente → nunca Sale órfã nem mensagens contraditórias (10 rodadas)", async () => {
    let orphanOrContradiction = 0;
    for (let r = 0; r < 10; r++) {
      const { orderId } = await order("PENDENTE");
      resetWa();
      await Promise.allSettled([
        approveOrderRequest(orderId, {} as any, adminId),
        rejectOrderRequest(orderId, { rejectionReason: "conflito" } as any),
      ]);
      await new Promise((r) => setTimeout(r, 60));
      const o = await prisma.orderRequest.findUniqueOrThrow({ where: { id: orderId }, select: { status: true, saleId: true } });
      const approved = wa.byEvent["ORDER_REQUEST_APPROVED"] ?? 0; // approve ainda envia direto (fora do escopo)
      const rejected = await rejectedIntents(orderId); // REJECTED agora é intenção de outbox
      const orphan = o.status === "RECUSADA" && o.saleId !== null;
      const contradictory = approved >= 1 && rejected >= 1;
      // coerência: APROVADA↔saleId, RECUSADA↔sem sale
      const coherent = (o.status === "APROVADA" && o.saleId !== null) || (o.status === "RECUSADA" && o.saleId === null);
      if (orphan || contradictory || !coherent) orphanOrContradiction++;
    }
    expect(orphanOrContradiction).toBe(0);
  });

  it("8b) reject legítimo único → RECUSADA + 1 intenção REJECTED", async () => {
    const { orderId } = await order("PENDENTE");
    await rejectOrderRequest(orderId, { rejectionReason: "fora de área" } as any);
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } })).status).toBe("RECUSADA");
    expect(await rejectedIntents(orderId)).toBe(1);
  });
});

// NOTA: o antigo marcador "DATA-018 preservado" (ENTREGUE sem SAIDA/EARN) foi
// REMOVIDO — DATA-018 foi corrigido: ENTREGUE agora conclui via concludeSaleCore
// (baixa estoque + fidelidade). Cobertura em `data-018-entregue-sem-efeitos.test.ts`.

// ===================== OPS/EXT-02 agora RESOLVIDO (intenção durável) =====================
describe("DATA-010B — OPS/EXT-02 resolvido: intenção durável (não fire-and-forget)", () => {
  it("PRONTA cria intenção PENDING durável (não depende de send direto); crash do provider não perde o aviso", async () => {
    const { orderId } = await order("EM_PRODUCAO", { withSale: true });
    resetWa();
    wa.fail = true; // provider indisponível — irrelevante agora: o send é do worker, não daqui
    await setOrderRequestStatus(orderId, "PRONTA" as any);
    // a intenção existe DURAVELMENTE (PENDING), independente do provider — o worker entrega depois
    const rows = await prisma.outboundNotification.findMany({ where: { purpose: "ORDER_REQUEST_READY", aggregateId: orderId } });
    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe("PENDING");
    expect(wa.byEvent["ORDER_REQUEST_READY"] ?? 0).toBe(0); // nenhum send direto — foi enfileirado
  });
});
