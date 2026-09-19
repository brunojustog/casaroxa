import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
// Provider mockado — controla o desfecho do envio (SENT/definitivo/ambíguo/SKIPPED).
const wa = vi.hoisted(() => ({ sends: 0, mode: "sent" as "sent" | "definitive" | "ambiguous" | "skipped", lastInput: null as any }));
vi.mock("@/server/services/whatsapp.service", async (orig) => {
  const actual = await orig<typeof import("@/server/services/whatsapp.service")>();
  return {
    ...actual,
    sendText: vi.fn(async (_input: any) => {
      wa.sends++;
      wa.lastInput = _input;
      if (wa.mode === "sent") return { ok: true, status: "SENT", logId: "x", externalId: "prov-123" };
      if (wa.mode === "skipped") return { ok: true, status: "SKIPPED", logId: "x", reason: "toggle off" };
      if (wa.mode === "definitive") return { ok: false, status: "FAILED", logId: "x", error: "HTTP 400", failureKind: "definitive" };
      return { ok: false, status: "FAILED", logId: "x", error: "timeout", failureKind: "ambiguous" };
    }),
  };
});

import { prisma } from "@/lib/prisma";
import {
  approveOrderRequest,
  setOrderRequestStatus,
  rejectOrderRequest,
} from "@/server/services/order-request.service";
import { concludeSaleCore } from "@/server/services/sales.service";
import { dispatchOutbound, recoverStaleOutbound, enqueueOutbound } from "@/server/services/outbound-notification.service";

const PFX = "opsext02i-";
const PHONE_PFX = "559190";
function synthPhone() { return PHONE_PFX + Math.floor(1000000 + Math.random() * 8999999); }
let adminId: string;
let productId: string;
let connBefore = 0;

async function conns(): Promise<number> {
  const r = await prisma.$queryRawUnsafe<{ c: bigint }[]>("SELECT count(*)::int AS c FROM pg_stat_activity");
  return Number(r[0].c);
}
function resetWa() { wa.sends = 0; wa.mode = "sent"; wa.lastInput = null; }
async function intents(purpose: string, aggregateId: string) {
  return prisma.outboundNotification.findMany({ where: { purpose, aggregateId } });
}
async function cleanup() {
  await prisma.outboundNotification.deleteMany({ where: { OR: [{ recipient: { startsWith: "559190" } }, { aggregateId: { startsWith: PFX } }] } }).catch(() => {});
  await prisma.stockMovement.deleteMany({ where: { ingredient: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.coupon.deleteMany({ where: { description: { contains: PFX } } }).catch(() => {});
}
async function encomendaAprovada(withCustomer: boolean, qty = 2) {
  const phone = synthPhone();
  let customerId: string | null = null;
  if (withCustomer) customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone, loyaltyPoints: 0 }, select: { id: true } })).id;
  const o = await prisma.orderRequest.create({ data: { customerName: `${PFX}o`, customerPhone: phone, customerId, requestedFor: new Date(Date.now() + 86400000), deliveryMode: "PICKUP", status: "PENDENTE", items: { create: [{ productId, quantity: qty, unitPriceSnapshot: "10.00" }] } }, select: { id: true } });
  const r = await approveOrderRequest(o.id, {} as any, adminId);
  resetWa(); // descarta o send de APPROVED (fora do escopo deste refactor)
  return { orderId: o.id, saleId: r.saleId!, customerId, phone };
}

beforeAll(async () => {
  adminId = (await prisma.user.upsert({ where: { email: `${PFX}a@t.local` }, update: {}, create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" }, select: { id: true } })).id;
  await cleanup();
  const i1 = await prisma.ingredient.create({ data: { name: `${PFX}i1`, category: "OUTRO" as any, unit: "KG" as any, unitCost: "1.0000" }, select: { id: true } });
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as any, salePrice: "10.00", totalCost: "3.0000", active: true }, select: { id: true } })).id;
  const rec = await prisma.recipe.create({ data: { productId }, select: { id: true } });
  await prisma.recipeItem.create({ data: { recipeId: rec.id, ingredientId: i1.id, quantity: "3.0000", unit: "KG" as any, unitCostSnapshot: "1.0000", totalCost: "3.0000" } });
  connBefore = await conns();
});
afterAll(async () => {
  await cleanup();
  await prisma.recipeItem.deleteMany({ where: { ingredient: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.recipe.deleteMany({ where: { product: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.ingredient.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  const c = await conns();
  await prisma.$disconnect();
  expect(c).toBeLessThanOrEqual(connBefore + 3);
});
beforeEach(resetWa);

// ===================== atomicidade business + intent =====================
describe("OPS/EXT-02 — atomicidade business + intent (READY/REJECTED)", () => {
  it("1) READY normal → 1 intent PENDING (nenhum send direto)", async () => {
    const { orderId } = await encomendaAprovada(false);
    await setOrderRequestStatus(orderId, "EM_PRODUCAO" as any, adminId);
    await setOrderRequestStatus(orderId, "PRONTA" as any, adminId);
    const i = await intents("ORDER_REQUEST_READY", orderId);
    expect(i.length).toBe(1);
    expect(i[0].status).toBe("PENDING");
    expect(wa.sends).toBe(0); // nada enviado direto — só o worker envia
  });
  it("2+3) READY concorrente e retry → continua 1 intent", async () => {
    const { orderId } = await encomendaAprovada(false);
    await setOrderRequestStatus(orderId, "EM_PRODUCAO" as any, adminId);
    await Promise.allSettled([setOrderRequestStatus(orderId, "PRONTA" as any, adminId), setOrderRequestStatus(orderId, "PRONTA" as any, adminId)]);
    await setOrderRequestStatus(orderId, "PRONTA" as any, adminId).catch(() => {});
    expect((await intents("ORDER_REQUEST_READY", orderId)).length).toBe(1);
  });
  it("4+5) reject normal e concorrente → 1 intent REJECTED", async () => {
    const { orderId } = await encomendaAprovada(false);
    // reset: precisa estar PENDENTE — cria nova
    const o = await prisma.orderRequest.create({ data: { customerName: `${PFX}o`, customerPhone: synthPhone(), requestedFor: new Date(Date.now() + 86400000), deliveryMode: "PICKUP", status: "PENDENTE" }, select: { id: true } });
    await Promise.allSettled([rejectOrderRequest(o.id, { rejectionReason: "x" } as any), rejectOrderRequest(o.id, { rejectionReason: "x" } as any)]);
    expect((await intents("ORDER_REQUEST_REJECTED", o.id)).length).toBe(1);
    void orderId;
  });
  it("6) rollback business → 0 intent", async () => {
    const { orderId, saleId, phone } = await encomendaAprovada(false);
    await setOrderRequestStatus(orderId, "EM_PRODUCAO" as any, adminId);
    await setOrderRequestStatus(orderId, "PRONTA" as any, adminId);
    // ENTREGUE com Sale sem itens → concludeSaleCore lança → tx rollback
    await prisma.saleItem.deleteMany({ where: { saleId } });
    await setOrderRequestStatus(orderId, "ENTREGUE" as any, adminId).catch(() => {});
    // a transição ENTREGUE falhou → nenhum intent novo (nem redeem); READY continua o de PRONTA
    const redeem = await prisma.outboundNotification.count({ where: { purpose: "LOYALTY_REDEEM", recipient: phone } });
    expect(redeem).toBe(0);
  });
});

// ===================== redeem centralizado =====================
describe("OPS/EXT-02 — LOYALTY_REDEEM centralizado em concludeSaleCore", () => {
  it("7) novo redeem → 1 redeem + 1 intent (aggregateId=redeemTxId)", async () => {
    const { saleId, customerId } = await encomendaAprovada(true, 11); // 110 pts → redeem
    await prisma.$transaction((tx) => concludeSaleCore(tx, saleId, { byUserId: adminId }));
    const redeemTx = await prisma.loyaltyTransaction.findFirstOrThrow({ where: { customerId: customerId!, type: "REDEEM" }, select: { id: true } });
    const i = await intents("LOYALTY_REDEEM", redeemTx.id);
    expect(i.length).toBe(1);
    expect(i[0].status).toBe("PENDING");
    expect(i[0].recipient.startsWith(PHONE_PFX)).toBe(true);
  });
  it("8) Sale já CONCLUIDA → 0 novo redeem + 0 nova intent", async () => {
    const { saleId, phone } = await encomendaAprovada(true, 11);
    await prisma.$transaction((tx) => concludeSaleCore(tx, saleId, { byUserId: adminId }));
    const before = await prisma.outboundNotification.count({ where: { purpose: "LOYALTY_REDEEM", recipient: phone } });
    await prisma.$transaction((tx) => concludeSaleCore(tx, saleId, { byUserId: adminId })); // no-op
    const after = await prisma.outboundNotification.count({ where: { purpose: "LOYALTY_REDEEM", recipient: phone } });
    expect(before).toBe(1);
    expect(after).toBe(before);
  });
  it("9) concorrência de conclusão → 1 redeem + 1 intent", async () => {
    const { saleId, phone } = await encomendaAprovada(true, 11);
    await Promise.allSettled([
      prisma.$transaction((tx) => concludeSaleCore(tx, saleId, { byUserId: adminId })),
      prisma.$transaction((tx) => concludeSaleCore(tx, saleId, { byUserId: adminId })),
    ]);
    const earn = await prisma.loyaltyTransaction.count({ where: { saleId, type: "EARN" } });
    expect(earn).toBe(1); // 1 conclusão (DATA-001/010B)
    const i = await prisma.outboundNotification.count({ where: { purpose: "LOYALTY_REDEEM", recipient: phone } });
    expect(i).toBe(1);
  });
});

// ===================== worker =====================
describe("OPS/EXT-02 — worker (claim, estados, recovery)", () => {
  /**
   * Precondição mínima e DECLARADA destes casos.
   *
   * `dispatchOutbound` é o worker de uma fila GLOBAL: ele reivindica toda linha PENDING
   * elegível, não apenas as deste arquivo (é o mesmo que o cron faz em produção). Os casos
   * abaixo afirmam (a) o desfecho de UMA linha e (b) a contagem EXATA de chamadas ao
   * provider. Logo, a fila precisa conter só o que o próprio caso criou.
   *
   * Sem isso o arquivo depende de ordem: uma intenção deixada por outro arquivo — ou por um
   * caso anterior deste mesmo arquivo — é reivindicada pelo mesmo `dispatchOutbound`, o que
   * consome a janela `take: limit` (a linha do caso continua PENDING) e infla `wa.sends`.
   * O `cleanup()` do arquivo só alcança o próprio prefixo, então não serve aqui.
   *
   * O contrato que isso preserva está fixado em "fila GLOBAL" e "janela `take: limit`" abaixo.
   */
  beforeEach(async () => {
    await prisma.outboundNotification.deleteMany({});
  });

  /**
   * Segunda precondição mínima e DECLARADA: a intenção já está VENCIDA.
   *
   * `nextAttemptAt` tem default `now()` do POSTGRES, mas o worker filtra
   * `nextAttemptAt <= now` com um `now` do relógio do NODE. Os dois relógios não são o
   * mesmo: medido nesta máquina, o Postgres está 4-5 ms À FRENTE do Node (60/60 amostras).
   * Uma linha despachada no mesmo instante em que nasce pode, por isso, cair fora do filtro
   * e continuar PENDING — medido: 2 em 30.
   *
   * Em produção isso é inofensivo (o cron roda de novo e a linha vence em milissegundos;
   * o significado de `nextAttemptAt` é "não antes deste instante", e ele é respeitado).
   * No teste, não: o caso quer uma linha ELEGÍVEL AGORA, então ele diz isso explicitamente
   * em vez de depender de dois relógios concordarem.
   */
  const VENCIDA = () => new Date(Date.now() - 60_000);
  async function seedIntent(status: string = "PENDING", extra: any = {}) {
    return prisma.outboundNotification.create({ data: { channel: "WHATSAPP", purpose: "ORDER_REQUEST_READY", aggregateType: "ORDER_REQUEST", aggregateId: `${PFX}${Math.random().toString(36).slice(2, 9)}`, recipient: "5591900000000", message: "m", status: status as any, nextAttemptAt: VENCIDA(), ...extra }, select: { id: true } });
  }
  it("contrato: a fila é GLOBAL — intenção de outro dono é drenada junto, sem afetar o desfecho desta", async () => {
    // Não é defeito: o cron chama exatamente este `dispatchOutbound` para a fila inteira.
    const estranha = await prisma.outboundNotification.create({
      data: { channel: "WHATSAPP", purpose: "SALE_READY", aggregateType: "SALE", aggregateId: `outro-dono-${Math.random().toString(36).slice(2, 8)}`, recipient: "5514988887777", message: "m", status: "PENDING", nextAttemptAt: VENCIDA() },
      select: { id: true },
    });
    const n = await seedIntent("PENDING");
    wa.mode = "sent"; wa.sends = 0;
    await dispatchOutbound({ limit: 100 });
    expect((await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } })).status).toBe("SENT");
    expect((await prisma.outboundNotification.findUniqueOrThrow({ where: { id: estranha.id } })).status).toBe("SENT");
    expect(wa.sends).toBe(2); // as duas — a fila e uma so
  });

  it("contrato: `take: limit` é uma JANELA — com backlog mais antigo a nova espera o próximo ciclo (atraso, nunca perda)", async () => {
    // Este é o mecanismo que fazia o arquivo parecer instável quando outro arquivo deixava
    // intenções para trás: as mais antigas ocupam a janela e a nova não é alcançada na rodada.
    const antigo = new Date(Date.now() - 3600_000);
    await prisma.outboundNotification.createMany({
      data: [0, 1, 2].map((k) => ({ channel: "WHATSAPP" as any, purpose: "SALE_READY", aggregateType: "SALE", aggregateId: `backlog-${k}-${Math.random().toString(36).slice(2, 8)}`, recipient: "5514988887777", message: "m", status: "PENDING" as any, createdAt: new Date(antigo.getTime() + k), nextAttemptAt: new Date(antigo.getTime() + k) })),
    });
    const n = await seedIntent("PENDING");
    wa.mode = "sent";

    await dispatchOutbound({ limit: 2 }); // janela menor que o backlog
    expect((await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } })).status).toBe("PENDING");

    await dispatchOutbound({ limit: 100 }); // próximo ciclo entrega
    expect((await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } })).status).toBe("SENT");
  });

  it("contrato: `nextAttemptAt` é agendamento — intenção futura não é reivindicada agora, e é entregue quando vence", async () => {
    // Fixa o outro lado da precondição acima: o filtro do worker respeita o agendamento.
    const n = await seedIntent("PENDING", { nextAttemptAt: new Date(Date.now() + 60_000) });
    wa.mode = "sent"; wa.sends = 0;
    await dispatchOutbound({ limit: 100 });
    expect((await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } })).status).toBe("PENDING");
    expect(wa.sends).toBe(0);

    await dispatchOutbound({ limit: 100, now: new Date(Date.now() + 120_000) });
    expect((await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } })).status).toBe("SENT");
  });

  it("11) dois workers → um claim (5 rodadas)", async () => {
    for (let r = 0; r < 5; r++) {
      const n = await seedIntent("PENDING");
      wa.mode = "sent";
      const [a, b] = await Promise.allSettled([dispatchOutbound({ limit: 100 }), dispatchOutbound({ limit: 100 })]);
      void a; void b;
      const row = await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } });
      expect(row.status).toBe("SENT");
      expect(row.attempts).toBe(1); // exatamente 1 claim
      await prisma.outboundNotification.delete({ where: { id: n.id } });
    }
  });
  it("15) success → SENT + providerMessageId", async () => {
    const n = await seedIntent(); wa.mode = "sent";
    await dispatchOutbound({ limit: 100 });
    const row = await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } });
    expect(row.status).toBe("SENT"); expect(row.providerMessageId).toBe("prov-123"); expect(row.sentAt).not.toBeNull();
    await prisma.outboundNotification.delete({ where: { id: n.id } });
  });
  it("14) definitive failure → FAILED", async () => {
    const n = await seedIntent(); wa.mode = "definitive";
    await dispatchOutbound({ limit: 100 });
    expect((await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } })).status).toBe("FAILED");
    await prisma.outboundNotification.delete({ where: { id: n.id } });
  });
  it("16) provider accepts + response lost (ambíguo) → NEEDS_REVIEW", async () => {
    const n = await seedIntent(); wa.mode = "ambiguous";
    await dispatchOutbound({ limit: 100 });
    expect((await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } })).status).toBe("NEEDS_REVIEW");
    await prisma.outboundNotification.delete({ where: { id: n.id } });
  });
  it("SKIPPED (toggle off) → SKIPPED, e o worker encaminha o toggle certo", async () => {
    const n = await seedIntent(); wa.mode = "skipped";
    await dispatchOutbound({ limit: 100 });
    expect((await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } })).status).toBe("SKIPPED");
    // Quem decide SKIPPED é o `sendText` real, a partir do toggle. O worker só chega nesse
    // desfecho se encaminhar o campo certo — é isto que o caso fixa.
    expect(wa.lastInput?.toggleField).toBe("whatsappNotifyOrderRequestReady");
    await prisma.outboundNotification.delete({ where: { id: n.id } });
  });
  it("17) NEEDS_REVIEW não é reprocessado", async () => {
    const n = await seedIntent("NEEDS_REVIEW"); wa.mode = "sent";
    await dispatchOutbound({ limit: 100 });
    expect(wa.sends).toBe(0); // não claima NEEDS_REVIEW
    await prisma.outboundNotification.delete({ where: { id: n.id } });
  });
  it("12+18) CLAIMED stale SEM sendStartedAt → recovery volta a PENDING (crash antes do provider)", async () => {
    const n = await seedIntent("CLAIMED", { claimedAt: new Date(Date.now() - 5 * 60 * 1000), sendStartedAt: null });
    const rec = await recoverStaleOutbound();
    expect(rec.requeued).toBeGreaterThanOrEqual(1);
    expect((await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } })).status).toBe("PENDING");
    await prisma.outboundNotification.delete({ where: { id: n.id } });
  });
  it("13+19) SENDING stale → NEEDS_REVIEW (crash após iniciar I/O — não reenvia)", async () => {
    const n = await seedIntent("SENDING", { sendStartedAt: new Date(Date.now() - 5 * 60 * 1000) });
    const rec = await recoverStaleOutbound();
    expect(rec.needsReview).toBeGreaterThanOrEqual(1);
    expect((await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } })).status).toBe("NEEDS_REVIEW");
    await prisma.outboundNotification.delete({ where: { id: n.id } });
  });
  it("10) enqueue dedup: 2 enqueues concorrentes mesma identidade → 1 intent", async () => {
    const agg = `${PFX}dedup-${Math.random().toString(36).slice(2, 7)}`;
    const en = () => prisma.$transaction((tx) => enqueueOutbound(tx, { purpose: "ORDER_REQUEST_READY" as any, aggregateType: "ORDER_REQUEST", aggregateId: agg, recipient: "5591900000000", message: "m" }));
    await Promise.allSettled([en(), en(), en()]);
    expect((await prisma.outboundNotification.count({ where: { aggregateId: agg } }))).toBe(1);
    await prisma.outboundNotification.deleteMany({ where: { aggregateId: agg } });
  });
  it("10b) dedup por CONSTRAINT do banco: insert direto duplicado é recusado (P2002)", async () => {
    const agg = `${PFX}dup-${Math.random().toString(36).slice(2, 7)}`;
    const base = { channel: "WHATSAPP" as any, purpose: "ORDER_REQUEST_READY", aggregateType: "ORDER_REQUEST", aggregateId: agg, recipient: "5591900000000", message: "m" };
    await prisma.outboundNotification.create({ data: base });
    // Segundo insert com a MESMA identidade de negócio → o UNIQUE do Postgres recusa.
    let code: string | undefined;
    await prisma.outboundNotification.create({ data: base }).catch((e: any) => { code = e?.code; });
    expect(code).toBe("P2002");
    expect(await prisma.outboundNotification.count({ where: { aggregateId: agg } })).toBe(1);
    await prisma.outboundNotification.deleteMany({ where: { aggregateId: agg } });
  });
  it("11b) concorrência em LOTE: N PENDING + 2 dispatchers → cada uma enviada exatamente 1x", async () => {
    const N = 8;
    const ids: string[] = [];
    for (let k = 0; k < N; k++) ids.push((await seedIntent("PENDING")).id);
    wa.mode = "sent"; wa.sends = 0;
    await Promise.allSettled([dispatchOutbound({ limit: 100 }), dispatchOutbound({ limit: 100 })]);
    expect(wa.sends).toBe(N); // nenhuma enviada 2x, nenhuma perdida
    const rows = await prisma.outboundNotification.findMany({ where: { id: { in: ids } }, select: { status: true, attempts: true } });
    expect(rows.length).toBe(N);
    expect(rows.every((r) => r.status === "SENT")).toBe(true);
    expect(rows.every((r) => r.attempts === 1)).toBe(true); // claim único por linha
    await prisma.outboundNotification.deleteMany({ where: { id: { in: ids } } });
  });
  it("12b) crash-B: SENDING pendurado → recovery vira NEEDS_REVIEW e NÃO há auto-retry (provider não é chamado de novo)", async () => {
    // Simula: worker commitou SENDING, provider recebeu, processo morreu antes do desfecho.
    const n = await seedIntent("SENDING", { sendStartedAt: new Date(Date.now() - 5 * 60 * 1000) });
    wa.mode = "sent"; wa.sends = 0;
    await dispatchOutbound({ limit: 100 }); // recovery roda primeiro
    let row = await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } });
    expect(row.status).toBe("NEEDS_REVIEW");
    expect(wa.sends).toBe(0); // ambíguo NUNCA é reenviado automaticamente
    // Segundo ciclo: continua intocado (terminal p/ o worker).
    await dispatchOutbound({ limit: 100 });
    row = await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } });
    expect(row.status).toBe("NEEDS_REVIEW");
    expect(wa.sends).toBe(0);
    await prisma.outboundNotification.delete({ where: { id: n.id } });
  });
});
