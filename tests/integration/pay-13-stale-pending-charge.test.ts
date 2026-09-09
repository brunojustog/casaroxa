import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
// PAY-13 — CARACTERIZAÇÃO (sem fix) de cobrança online PENDING obsoleta (stale) frente a edições da Sale.
// Prisma REAL (staging); Asaas mockado (nenhuma chamada financeira real). `it` = comportamento ATUAL; `it.fails` = RED candidato.
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
});
const asaas = vi.hoisted(() => ({ create: vi.fn(), updateBilling: vi.fn(), seq: 0 }));
vi.mock("@/server/services/asaas.service", () => ({
  mapAsaasStatus: (s: string) => s.toUpperCase(),
  isAsaasConfigured: () => true,
  createAsaasCustomer: vi.fn().mockResolvedValue({ ok: true, id: "cus_test" }),
  createAsaasPayment: asaas.create,
  getAsaasPixQrCode: vi.fn().mockResolvedValue({ ok: true, qr: { payload: "pix-payload", encodedImage: "img" } }),
  payAsaasPaymentWithCreditCard: vi.fn(),
  updateAsaasCustomer: vi.fn().mockResolvedValue({ ok: true }),
  updateAsaasPaymentBillingType: asaas.updateBilling,
  getAsaasPayment: vi.fn(),
}));
vi.mock("@/server/services/raffle.service", () => ({ confirmRaffleEntriesFromPayment: vi.fn(), releasePendingRaffleEntries: vi.fn() }));
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn().mockResolvedValue({ ok: true }) }));
vi.mock("@/server/services/push.service", () => ({ sendPushToAllUsers: vi.fn().mockResolvedValue(undefined), isPushConfigured: () => true }));

import { prisma } from "@/lib/prisma";
import { updateSaleItem, removeSaleItem, addSaleItem, addSalePayment } from "@/server/services/sales.service";
import { initiateOnlinePayment, handlePaymentWebhook } from "@/server/services/payment.service";
import { sendPushToAllUsers } from "@/server/services/push.service";
import { computeBasePayable } from "@/domain/payable";

const PFX = "pay13-";
let productId = "", customerId = "";
let n = 0;
const D = (v: unknown) => String(v);
asaas.create.mockImplementation(async (input: { value: number }) => ({ ok: true, payment: { id: `pay_${PFX}${++asaas.seq}`, status: "PENDING", value: input.value, billingType: "PIX", invoiceUrl: null, dueDate: new Date().toISOString() } }));
asaas.updateBilling.mockResolvedValue({ ok: true, payment: { id: "x", status: "PENDING", value: 0, billingType: "PIX", dueDate: "" } });

async function mkSale(unitPrices: string[]) {
  const s = await prisma.sale.create({
    data: {
      source: "SITE", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s${n++}`, customerId,
      items: { create: unitPrices.map((p) => ({ productId, quantity: "1.0000", unitPrice: p, unitCost: "1.0000", totalPrice: p, totalCost: "1.0000" })) },
    },
    select: { id: true, number: true },
  });
  await prisma.sale.update({ where: { id: s.id }, data: { totalRevenue: unitPrices.reduce((a, p) => a + Number(p), 0).toFixed(2) } });
  return s;
}
const initiate = (saleId: string) => initiateOnlinePayment({ kind: "sale", saleId, billingType: "PIX", cpfCnpj: "52998224725" } as never);
const op = (saleId: string) => prisma.onlinePayment.findUniqueOrThrow({ where: { saleId } });
const sale = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id }, select: { status: true, totalRevenue: true, totalPaid: true, totalDiscount: true, couponDiscount: true, closedAt: true } });
const base = async (id: string) => { const s = await sale(id); return computeBasePayable({ totalRevenue: s.totalRevenue, couponDiscount: s.couponDiscount }); };
const firstItem = (saleId: string) => prisma.saleItem.findFirstOrThrow({ where: { saleId }, orderBy: { createdAt: "asc" } });
const webhook = (asaasId: string, value: number, status = "RECEIVED") => handlePaymentWebhook({ event: "PAYMENT_RECEIVED", payment: { id: asaasId, status, value } });

beforeAll(async () => {
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "10.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: "5514900000336", loyaltyPoints: 0, asaasCustomerId: "cus_test" } as never, select: { id: true } })).id;
});
afterAll(async () => {
  const ids = (await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((s) => s.id);
  await prisma.outboundNotification.deleteMany({ where: { aggregateId: { in: ids } } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { OR: [{ saleId: { in: ids } }, { customerId }] } }).catch(() => {});
  await prisma.stockMovement.deleteMany({ where: { referenceType: "SALE", referenceId: { in: ids } } }).catch(() => {});
  await prisma.onlinePayment.deleteMany({ where: { OR: [{ saleId: { in: ids } }, { customerId }] } }).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => {});
  await prisma.$disconnect();
});

describe("PAY-13 §4/§6 — criação e stale-high (100 → 70) / stale-low (100 → 130)", () => {
  it("initiate: valor enviado ao provedor = basePayable (100) = valor persistido; externalReference = sale.id; status PENDING", async () => {
    const s = await mkSale(["100.00"]);
    const r = await initiate(s.id);
    const sent = asaas.create.mock.calls.at(-1)?.[0] as { value: number; externalReference?: string };
    expect(sent.value).toBe(100); expect(sent.externalReference).toBe(s.id);
    const p = await op(s.id);
    expect(D(p.value)).toBe("100"); expect(p.status).toBe("PENDING"); expect(r.value).toBe(100);
  });
  it("STALE_HIGH: PENDING 100 → item reprecificado para 70 → edição ACEITA (cap não vê OnlinePayment), Sale base 70, OnlinePayment continua 100 PENDING (provedor não sincronizado)", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    const it = await firstItem(s.id);
    await updateSaleItem(it.id, { quantity: 1, unitPrice: 70 } as never);
    expect((await base(s.id)).toFixed(2)).toBe("70.00");
    const p = await op(s.id);
    expect(D(p.value)).toBe("100"); expect(p.status).toBe("PENDING");
    expect(asaas.updateBilling).not.toHaveBeenCalled();
  });
  it("STALE_HIGH por remoção de item: PENDING 130 (100+30) → remove item de 30 → base 100, cobrança 130", async () => {
    const s = await mkSale(["100.00", "30.00"]);
    await initiate(s.id);
    const item30 = await prisma.saleItem.findFirstOrThrow({ where: { saleId: s.id, unitPrice: "30.00" } });
    await removeSaleItem(item30.id);
    expect((await base(s.id)).toFixed(2)).toBe("100.00"); expect(D((await op(s.id)).value)).toBe("130");
  });
  it("STALE_LOW: PENDING 100 → item adicionado (+30) → base 130, cobrança continua 100 (cliente pode pagar MENOS que a venda)", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await addSaleItem(s.id, { productId, quantity: 1, unitPrice: 30 } as never);
    expect((await base(s.id)).toFixed(2)).toBe("130.00"); expect(D((await op(s.id)).value)).toBe("100");
  });
  it("initiate repetido após a edição devolve a MESMA cobrança com o valor antigo (100), sem nova chamada ao provedor e sem atualização de valor", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    const calls = asaas.create.mock.calls.length;
    const it = await firstItem(s.id);
    await updateSaleItem(it.id, { quantity: 1, unitPrice: 70 } as never);
    const r2 = await initiate(s.id);
    expect(asaas.create.mock.calls.length).toBe(calls);
    expect(r2.value).toBe(100); expect(r2.status).toBe("PENDING");
    expect(D((await op(s.id)).value)).toBe("100");
  });
});

describe("PAY-13 §8/§9 — webhook contra cobrança obsoleta (PAY-10 preservado; DATA-033 não cobre provider)", () => {
  it("stale-high pago: PENDING 100, base 70, webhook RECEIVED 100 → Sale CONCLUIDA (economicamente), 0 SalePayment, totalPaid 0, totalDiscount derivado 70, sem exceção PAY-10 (venda estava ABERTA), fato externo preservado (value 100, lastEventRaw 100)", async () => {
    vi.mocked(sendPushToAllUsers).mockClear();
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    const it = await firstItem(s.id);
    await updateSaleItem(it.id, { quantity: 1, unitPrice: 70 } as never);
    const p0 = await op(s.id);
    const r = await webhook(p0.asaasPaymentId, 100);
    expect(r.processed).toBe(true);
    const t = await sale(s.id); const p = await op(s.id);
    expect(t.status).toBe("CONCLUIDA"); expect(D(t.totalPaid)).toBe("0"); expect(D(t.totalDiscount)).toBe("70");
    expect(await prisma.salePayment.count({ where: { saleId: s.id } })).toBe(0);
    expect(p.status).toBe("RECEIVED"); expect(D(p.value)).toBe("100");
    expect((p.lastEventRaw as { payment?: { value?: number } })?.payment?.value).toBe(100);
    expect(vi.mocked(sendPushToAllUsers)).not.toHaveBeenCalled(); // nenhuma exceção/reconciliação gerada
    expect(await prisma.stockMovement.count({ where: { referenceType: "SALE", referenceId: s.id } })).toBeGreaterThanOrEqual(0); // efeitos de conclusão normais (produto sem ficha: 0)
  });
  it("stale-low pago: PENDING 100, base 130, webhook RECEIVED 100 → Sale CONCLUIDA igualmente (sem gate de quitação no caminho do webhook), totalPaid 0, totalDiscount 130; nenhuma exceção", async () => {
    vi.mocked(sendPushToAllUsers).mockClear();
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await addSaleItem(s.id, { productId, quantity: 1, unitPrice: 30 } as never);
    const p0 = await op(s.id);
    await webhook(p0.asaasPaymentId, 100);
    const t = await sale(s.id);
    expect(t.status).toBe("CONCLUIDA"); expect(D(t.totalPaid)).toBe("0"); expect(D(t.totalDiscount)).toBe("130");
    expect(vi.mocked(sendPushToAllUsers)).not.toHaveBeenCalled();
  });
  it.fails("RED candidato: pagamento de cobrança obsoleta (value ≠ basePayable atual) deveria gerar exceção administrativa em vez de concluir silenciosamente", async () => {
    vi.mocked(sendPushToAllUsers).mockClear();
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    const it = await firstItem(s.id);
    await updateSaleItem(it.id, { quantity: 1, unitPrice: 70 } as never);
    await webhook((await op(s.id)).asaasPaymentId, 100);
    expect(vi.mocked(sendPushToAllUsers)).toHaveBeenCalled();
  });
});

describe("PAY-13 §10/§11 — múltiplas cobranças e idempotência da iniciação", () => {
  it("não há segunda cobrança PENDING para a mesma Sale (saleId @unique + reuso em initiate); cobrança A permanece a única e válida com valor antigo", async () => {
    const s = await mkSale(["100.00"]);
    const a = await initiate(s.id);
    const it = await firstItem(s.id);
    await updateSaleItem(it.id, { quantity: 1, unitPrice: 70 } as never);
    const b = await initiate(s.id);
    expect(b.paymentId).toBe(a.paymentId);
    expect(await prisma.onlinePayment.count({ where: { saleId: s.id } })).toBe(1);
  });
  it("initiate ×2 sequencial → 1 chamada ao provedor (reuso); initiate ×2 CONCORRENTE → pode gerar 2 cobranças no provedor (sem claim/idempotency key antes da chamada externa) e só 1 local (P2002 no saleId) — subfinding PAY-13a", async () => {
    const s = await mkSale(["100.00"]);
    const before = asaas.create.mock.calls.length;
    await initiate(s.id); await initiate(s.id);
    expect(asaas.create.mock.calls.length - before).toBe(1);
    const s2 = await mkSale(["100.00"]);
    const before2 = asaas.create.mock.calls.length;
    const r = await Promise.allSettled([initiate(s2.id), initiate(s2.id)]);
    const providerCalls = asaas.create.mock.calls.length - before2;
    const local = await prisma.onlinePayment.count({ where: { saleId: s2.id } });
    expect(local).toBe(1);
    expect(providerCalls).toBeGreaterThanOrEqual(1);
    // caracterização: registra o resultado real da corrida (1 = ambos leram a cobrança criada; 2 = cobrança órfã no provedor)
    console.log(`PAY-13a race: providerCalls=${providerCalls} fulfilled=${r.filter((x) => x.status === "fulfilled").length} rejected=${r.filter((x) => x.status === "rejected").length}`);
  });
  it("cobrança OVERDUE/CANCELLED existente: initiate devolve a MESMA cobrança antiga (não cria nova) — cliente fica sem QR novo", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    await prisma.onlinePayment.update({ where: { saleId: s.id }, data: { status: "OVERDUE" } });
    const calls = asaas.create.mock.calls.length;
    const r = await initiate(s.id);
    expect(asaas.create.mock.calls.length).toBe(calls);
    expect(r.status).toBe("OVERDUE"); expect(r.value).toBe(100);
  });
});

describe("PAY-13 §18/§19 — corridas edição × iniciação e edição × webhook (cobertura do lock da Sale)", () => {
  it("edição × iniciação (Promise.all): ambas passam; a cobrança nasce com o base lido por initiate (fora de qualquer lock) → pode ficar stale desde o início", async () => {
    const s = await mkSale(["100.00"]);
    const it = await firstItem(s.id);
    const r = await Promise.allSettled([updateSaleItem(it.id, { quantity: 1, unitPrice: 70 } as never), initiate(s.id)]);
    expect(r.every((x) => x.status === "fulfilled")).toBe(true);
    const p = await op(s.id); const b = await base(s.id);
    expect(b.toFixed(2)).toBe("70.00");
    console.log(`PAY-13 edit×initiate: charge=${p.value} base=${b.toFixed(2)} stale=${!b.eq(p.value)}`);
    expect(["70", "100"]).toContain(D(p.value));
  });
  it("edição × webhook (Promise.all): o lock FOR UPDATE da Sale serializa contra o claim de concludeSaleCore — ou a edição passa e o webhook conclui (stale), ou o webhook conclui e a edição é negada (CONCLUIDA); nunca meio-termo", async () => {
    for (let round = 0; round < 3; round++) {
      const s = await mkSale(["100.00"]);
      await initiate(s.id);
      const it = await firstItem(s.id);
      const p0 = await op(s.id);
      const r = await Promise.allSettled([updateSaleItem(it.id, { quantity: 1, unitPrice: 70 } as never), webhook(p0.asaasPaymentId, 100)]);
      const t = await sale(s.id);
      expect(t.status).toBe("CONCLUIDA");
      const editOk = r[0].status === "fulfilled";
      if (editOk) expect(D(t.totalRevenue)).toBe("70"); else { expect(D(t.totalRevenue)).toBe("100"); expect(String((r[0] as PromiseRejectedResult).reason?.message)).toMatch(/não pode ser editada/); }
      expect((await op(s.id)).status).toBe("RECEIVED");
    }
  });
});

describe("PAY-13 §23 — fronteira com DATA-033: cap manual continua; provider não passa pelo cap", () => {
  it("com cobrança PENDING 100 e base 70, um pagamento manual de 100 é NEGADO pelo cap (DATA-033) enquanto o webhook de 100 concluiria — superfícies distintas", async () => {
    const s = await mkSale(["100.00"]);
    await initiate(s.id);
    const it = await firstItem(s.id);
    await updateSaleItem(it.id, { quantity: 1, unitPrice: 70 } as never);
    await expect(addSalePayment(s.id, { method: "PIX", amount: 100 } as never)).rejects.toThrow(/saldo restante de R\$ 70,00/);
  });
});
