import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
// DATA-034 + DATA-033/033a (doc 145) — matriz de invariantes de pagamento: cap Decimal, lock da Sale, S2 (troco),
// corridas pagamento × desconto explícito / pagamento × redução de item, payload fabricado, históricos legíveis,
// fidelidade inalterada (política), auditoria §25 (cobrança PENDING × edição de item).
const ses = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/server/auth", () => ({ auth: async () => (ses.userId ? { user: { id: ses.userId } } : null), signOut: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/server/services/whatsapp.service", async (orig) => (await import("./whatsapp-mock")).whatsappMockFactory(orig));
vi.mock("@/server/services/push.service", () => ({ sendPushToAllUsers: vi.fn().mockResolvedValue(undefined), isPushConfigured: () => true }));

import { prisma } from "@/lib/prisma";
import { addSalePayment, updateSaleItem, removeSaleItem, completeSaleManually, getSaleById, listSales, setSaleProgress } from "@/server/services/sales.service";
import { setOrderRequestStatus } from "@/server/services/order-request.service";
import { addSalePaymentAction } from "@/server/actions/sales";
import { computeBasePayable } from "@/domain/payable";

const PFX = "d034-";
let productId = "", userId = "", customerId = "";
let n = 0;
const D = (v: unknown) => String(v);

async function mkSale(items: Array<{ unitPrice: string; quantity?: string }>, extra: Record<string, unknown> = {}) {
  const s = await prisma.sale.create({
    data: {
      source: "LOJA", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s${n++}`, createdById: userId,
      items: { create: items.map((i) => ({ productId, quantity: i.quantity ?? "1.0000", unitPrice: i.unitPrice, unitCost: "1.0000", totalPrice: (Number(i.quantity ?? 1) * Number(i.unitPrice)).toFixed(2), totalCost: "1.0000" })) },
      ...extra,
    },
    select: { id: true, number: true },
  });
  const sum = items.reduce((a, i) => a + Number(i.quantity ?? 1) * Number(i.unitPrice), 0).toFixed(2);
  await prisma.sale.update({ where: { id: s.id }, data: { totalRevenue: sum } });
  return s;
}
const totals = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id }, select: { status: true, totalRevenue: true, totalPaid: true, couponDiscount: true, totalDiscount: true } });
const payments = (id: string) => prisma.salePayment.findMany({ where: { saleId: id }, select: { amount: true, receivedAmount: true, method: true } });
const pay = (id: string, amount: number, extra: Record<string, unknown> = {}) => addSalePayment(id, { method: "PIX", amount, ...extra } as never);

beforeAll(async () => {
  userId = (await prisma.user.upsert({ where: { email: `${PFX}u@t.local` }, update: { active: true, role: "OPERADOR" }, create: { email: `${PFX}u@t.local`, name: `${PFX}u`, passwordHash: "x", role: "OPERADOR" }, select: { id: true } })).id;
  productId = (await prisma.product.create({ data: { name: `${PFX}p`, category: "EXTRAS" as never, salePrice: "10.00", totalCost: "1.0000", active: true }, select: { id: true } })).id;
  customerId = (await prisma.customer.create({ data: { name: `${PFX}c`, phone: "5514900000335", loyaltyPoints: 0 }, select: { id: true } })).id;
});
afterAll(async () => {
  const ids = (await prisma.sale.findMany({ where: { customerName: { startsWith: PFX } }, select: { id: true } })).map((s) => s.id);
  await prisma.outboundNotification.deleteMany({ where: { aggregateId: { in: ids } } }).catch(() => {});
  await prisma.loyaltyTransaction.deleteMany({ where: { OR: [{ saleId: { in: ids } }, { customerId }] } }).catch(() => {});
  await prisma.stockMovement.deleteMany({ where: { referenceType: "SALE", referenceId: { in: ids } } }).catch(() => {});
  await prisma.paymentReconciliationCase.deleteMany({}).catch(() => {});
  await prisma.salePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {}); // R1: SP provider antes de OnlinePayment (FK RESTRICT).
  await prisma.onlinePayment.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { saleId: { in: ids } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
  await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

describe("§13/§14 — cap direto e cumulativo (Decimal exato)", () => {
  it("restante 50: 50.00 ALLOW; 50.01 / 50.05 / 53.00 DENY com 0 linhas", async () => {
    for (const bad of [50.01, 50.05, 53]) {
      const s = await mkSale([{ unitPrice: "50.00" }]);
      await expect(pay(s.id, bad)).rejects.toThrow(/maior que o saldo restante de R\$ 50,00/);
      expect((await payments(s.id)).length).toBe(0);
    }
    const ok = await mkSale([{ unitPrice: "50.00" }]);
    await pay(ok.id, 50);
    expect(D((await totals(ok.id)).totalPaid)).toBe("50");
  });
  it("parcial: 30 → restante 20; cumulativo +20 ALLOW; +0.01 DENY (quitada)", async () => {
    const s = await mkSale([{ unitPrice: "50.00" }]);
    await pay(s.id, 30);
    expect(D((await totals(s.id)).totalPaid)).toBe("30");
    await pay(s.id, 20);
    await expect(pay(s.id, 0.01)).rejects.toThrow(/já está quitada/);
    expect(D((await totals(s.id)).totalPaid)).toBe("50");
  });
});

describe("§15/§16 — concorrência (lock FOR UPDATE da Sale)", () => {
  it("exato: A=50 ∥ B=50 sobre 50 → 1 sucesso, 1 negação, 1 linha, totalPaid 50 (×10 rodadas)", async () => {
    for (let round = 0; round < 10; round++) {
      const s = await mkSale([{ unitPrice: "50.00" }]);
      const r = await Promise.allSettled([pay(s.id, 50), addSalePayment(s.id, { method: "DINHEIRO", amount: 50 } as never)]);
      expect(r.filter((x) => x.status === "fulfilled").length, `rodada ${round}`).toBe(1);
      expect(r.filter((x) => x.status === "rejected").length).toBe(1);
      expect((await payments(s.id)).length).toBe(1);
      expect(D((await totals(s.id)).totalPaid)).toBe("50");
    }
  });
  it("parcial incompatível: A=70 ∥ B=70 sobre 100 → só uma persiste; compatível: A=40 ∥ B=60 → ambas, totalPaid 100 (×5)", async () => {
    for (let round = 0; round < 5; round++) {
      const s = await mkSale([{ unitPrice: "100.00" }]);
      const r = await Promise.allSettled([pay(s.id, 70), addSalePayment(s.id, { method: "DINHEIRO", amount: 70 } as never)]);
      expect(r.filter((x) => x.status === "fulfilled").length).toBe(1);
      expect(D((await totals(s.id)).totalPaid)).toBe("70");
      const c = await mkSale([{ unitPrice: "100.00" }]);
      const r2 = await Promise.allSettled([pay(c.id, 40), addSalePayment(c.id, { method: "DINHEIRO", amount: 60 } as never)]);
      expect(r2.filter((x) => x.status === "fulfilled").length).toBe(2);
      expect(D((await totals(c.id)).totalPaid)).toBe("100");
    }
  });
});

describe("§11/§12 — corridas pagamento × desconto explícito e pagamento × redução de item", () => {
  it("HARD: revenue 100, A = pagamento 100 ∥ B = concluir com desconto 30 → nunca (pago 100 ∧ CONCLUIDA com target 70) (×5)", async () => {
    for (let round = 0; round < 5; round++) {
      const s = await mkSale([{ unitPrice: "100.00" }]);
      const r = await Promise.allSettled([pay(s.id, 100), completeSaleManually(s.id, userId, { explicitDiscount: 30 })]);
      const t = await totals(s.id);
      const paid = Number(t.totalPaid);
      if (t.status === "CONCLUIDA") {
        // B venceu o lock: concluiu sem pagamento (target 70, pago 0 → 'faltam'?) — na verdade B só passa se pago ≥ 70;
        // com pago 0 B falha ('faltam R$ 70,00') e A passa. Logo CONCLUIDA aqui exigiria pago ≤ 70.
        expect(paid).toBeLessThanOrEqual(70);
      } else {
        // A venceu: pago 100 e B negado (desconto reduziria abaixo do pago) → venda continua ABERTA
        expect(paid).toBe(100);
        expect(r[1].status).toBe("rejected");
      }
      expect(r.filter((x) => x.status === "fulfilled").length).toBeLessThanOrEqual(1);
    }
  });
  it("HARD: revenue 100, A = pagamento 100 ∥ B = reprecificar item para 70 → invariante final totalPaid ≤ basePayable; uma nega (×5)", async () => {
    for (let round = 0; round < 5; round++) {
      const s = await mkSale([{ unitPrice: "100.00" }]);
      const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: s.id } });
      const r = await Promise.allSettled([pay(s.id, 100), updateSaleItem(item.id, { quantity: 1, unitPrice: 70 } as never)]);
      const t = await totals(s.id);
      const base = computeBasePayable({ totalRevenue: t.totalRevenue, couponDiscount: t.couponDiscount });
      expect(Number(t.totalPaid) <= Number(base), `pago ${t.totalPaid} × devido ${base}`).toBe(true);
      expect(r.filter((x) => x.status === "fulfilled").length).toBe(1);
    }
  });
});

describe("§17–§19 — troco S2 no servidor", () => {
  it("dinheiro: base 33, amount 33, received 50 → totalPaid 33, troco 17 (nunca 50)", async () => {
    const s = await mkSale([{ unitPrice: "33.00" }]);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 33, receivedAmount: 50 } as never);
    const [p] = await payments(s.id);
    expect(D(p.amount)).toBe("33"); expect(D(p.receivedAmount)).toBe("50");
    expect(D((await totals(s.id)).totalPaid)).toBe("33");
  });
  it("dinheiro com received < amount → DENY; received igual → ok", async () => {
    const s = await mkSale([{ unitPrice: "33.00" }]);
    await expect(addSalePayment(s.id, { method: "DINHEIRO", amount: 33, receivedAmount: 30 } as never)).rejects.toThrow(/menor que o valor do pagamento/);
    await addSalePayment(s.id, { method: "DINHEIRO", amount: 33, receivedAmount: 33 } as never);
    expect(D((await payments(s.id))[0].receivedAmount)).toBe("33");
  });
  it("não-dinheiro com receivedAmount (cartão, PIX, app) → DENY explícito, 0 linhas", async () => {
    const s = await mkSale([{ unitPrice: "33.00" }]);
    for (const method of ["CARTAO_CREDITO", "CARTAO_DEBITO", "PIX", "APP_IFOOD"]) {
      await expect(addSalePayment(s.id, { method, amount: 33, receivedAmount: 50, feePercent: 0 } as never)).rejects.toThrow(/só se aplica a pagamento em dinheiro/);
    }
    expect((await payments(s.id)).length).toBe(0);
  });
});

describe("§31 — payload fabricado contra a server action (cliente nunca é autoridade)", () => {
  it("remaining/amountDue/totalPaid/change/settled fabricados são ignorados pelo schema; cap e troco recomputados no servidor", async () => {
    ses.userId = userId;
    const s = await mkSale([{ unitPrice: "50.00" }]);
    const r1 = await addSalePaymentAction(s.id, { method: "PIX", amount: 60, remaining: 999, amountDue: 999, totalPaid: -100, change: 0, settled: true });
    expect(r1.ok).toBe(false); if (!r1.ok) expect(r1.error).toMatch(/saldo restante de R\$ 50,00/);
    const r2 = await addSalePaymentAction(s.id, { method: "CARTAO_DEBITO", amount: 50, receivedAmount: 80, feePercent: 0 });
    expect(r2.ok).toBe(false); if (!r2.ok) expect(r2.error).toMatch(/só se aplica a pagamento em dinheiro/);
    const r3 = await addSalePaymentAction(s.id, { method: "DINHEIRO", amount: 50, receivedAmount: 60, remaining: 0, settled: true });
    expect(r3.ok).toBe(true);
    expect(D((await totals(s.id)).totalPaid)).toBe("50");
    expect(D((await payments(s.id))[0].receivedAmount)).toBe("60");
    const r4 = await addSalePaymentAction(s.id, { method: "DINHEIRO", amount: 0.01 });
    expect(r4.ok).toBe(false); if (!r4.ok) expect(r4.error).toMatch(/já está quitada/);
  });
});

describe("§22–§24 — guarda retroativa de itens", () => {
  it("devido 100, pago 80, nova proposta 70 → DENY; pago 50 → 70 ALLOW; aumento sempre ALLOW", async () => {
    const a = await mkSale([{ unitPrice: "100.00" }]);
    await pay(a.id, 80);
    const ia = await prisma.saleItem.findFirstOrThrow({ where: { saleId: a.id } });
    await expect(updateSaleItem(ia.id, { quantity: 1, unitPrice: 70 } as never)).rejects.toThrow(/reduziria o valor da venda para R\$ 70,00, menos do que o total já pago \(R\$ 80,00\)/);
    await updateSaleItem(ia.id, { quantity: 1, unitPrice: 120 } as never); // aumento
    expect(D((await totals(a.id)).totalRevenue)).toBe("120");
    const b = await mkSale([{ unitPrice: "100.00" }]);
    await pay(b.id, 50);
    const ib = await prisma.saleItem.findFirstOrThrow({ where: { saleId: b.id } });
    await updateSaleItem(ib.id, { quantity: 1, unitPrice: 70 } as never);
    expect(D((await totals(b.id)).totalRevenue)).toBe("70");
    const c = await mkSale([{ unitPrice: "70.00" }, { unitPrice: "30.00" }]);
    await pay(c.id, 80);
    const ic = await prisma.saleItem.findFirstOrThrow({ where: { saleId: c.id, unitPrice: "30.00" } });
    await expect(removeSaleItem(ic.id)).rejects.toThrow(/menos do que o total já pago/);
  });
});

describe("§26/§27 — históricos sobrepagados (perfil O01–O04) continuam legíveis; novas mutações que agravem são negadas", () => {
  it("venda CONCLUIDA com totalPaid 48 > revenue 47.95 (gravada como histórico): getSale/listSales leem; novo pagamento negado (CONCLUIDA)", async () => {
    const s = await mkSale([{ unitPrice: "47.95" }], { status: "CONCLUIDA", closedAt: new Date(), closedById: userId, totalPaid: "48.00" });
    await prisma.salePayment.create({ data: { saleId: s.id, method: "CARTAO_CREDITO", amount: "48.00", feePercent: "0", feeAmount: "0", netAmount: "48.00" } });
    const d = await getSaleById(s.id);
    expect(d).not.toBeNull(); expect(D(d!.totalPaid)).toBe("48"); expect(D(d!.totalRevenue)).toBe("47.95");
    const l = await listSales({ status: "all", source: "all", payment: "all" } as never);
    expect(JSON.stringify(l).includes(s.id)).toBe(true);
    await expect(pay(s.id, 1)).rejects.toThrow(/não pode ser editada/);
  });
  it("venda ABERTA já sobrepagada (histórico hipotético): leitura ok; novo pagamento negado (quitada); conclusão negada com erro humano (nunca silenciosa)", async () => {
    const s = await mkSale([{ unitPrice: "47.95" }], { totalPaid: "48.00" });
    await prisma.salePayment.create({ data: { saleId: s.id, method: "PIX", amount: "48.00", feePercent: "0", feeAmount: "0", netAmount: "48.00" } });
    expect(D((await getSaleById(s.id))!.totalPaid)).toBe("48");
    await expect(pay(s.id, 0.01)).rejects.toThrow(/já está quitada/);
    await expect(completeSaleManually(s.id, userId)).rejects.toThrow(/total pago \(R\$ 48,00\) é maior que o valor devido \(R\$ 47,95\)/);
    expect((await totals(s.id)).status).toBe("ABERTA");
  });
});

describe("RC §19 — overpaid NÃO terminal operacional em prod (perfis O03/O04): o caminho de resolução não passa pelo cap nem pelo gate", () => {
  it("perfil O04: CONCLUIDA sobrepaga com progress CONFIRMADO → KDS 'Entregue' (setSaleProgress ENTREGUE) continua aceito (só alinha progress; sem checagem de devido)", async () => {
    const s = await mkSale([{ unitPrice: "62.90" }], { source: "WHATSAPP", status: "CONCLUIDA", progress: "CONFIRMADO", closedAt: new Date(), closedById: userId, totalPaid: "63.00" });
    await prisma.salePayment.create({ data: { saleId: s.id, method: "DINHEIRO", amount: "63.00", feePercent: "0", feeAmount: "0", netAmount: "63.00" } });
    const before = JSON.stringify(await totals(s.id));
    await setSaleProgress(s.id, { progress: "ENTREGUE" } as never, { byUserId: userId });
    const t = await prisma.sale.findUniqueOrThrow({ where: { id: s.id }, select: { status: true, progress: true, totalPaid: true } });
    expect(t.progress).toBe("ENTREGUE"); expect(t.status).toBe("CONCLUIDA"); expect(D(t.totalPaid)).toBe("63");
    expect(JSON.stringify(await totals(s.id))).toBe(before); // totais intactos (progress não está no snapshot)
  });
  it("perfil O03: vinculada OR PRONTA + Sale CONCLUIDA sobrepaga (R2) → OR → ENTREGUE pelo lifecycle da encomenda continua aceito (concludeSaleCore no-op; sem cap/gate)", async () => {
    const s = await mkSale([{ unitPrice: "106.90" }], { source: "OUTRO", status: "CONCLUIDA", progress: "NOVO", closedAt: new Date(), closedById: userId, totalPaid: "109.90" });
    await prisma.salePayment.create({ data: { saleId: s.id, method: "PIX", amount: "109.90", feePercent: "0", feeAmount: "0", netAmount: "109.90" } });
    const or = await prisma.orderRequest.create({ data: { customerName: `${PFX}o`, customerPhone: "5514900000399", customerId, deliveryMode: "PICKUP", status: "PRONTA", source: "SITE", kind: "SEMANAL", requestedFor: new Date(), saleId: s.id, approvedAt: new Date(), items: { create: [{ productId, quantity: "1.0000", unitPriceSnapshot: "106.90" }] } }, select: { id: true } });
    await setOrderRequestStatus(or.id, "ENTREGUE" as never, userId);
    expect((await prisma.orderRequest.findUniqueOrThrow({ where: { id: or.id } })).status).toBe("ENTREGUE");
    const t = await prisma.sale.findUniqueOrThrow({ where: { id: s.id }, select: { status: true, totalPaid: true } });
    expect(t.status).toBe("CONCLUIDA"); expect(D(t.totalPaid)).toBe("109.9");
    await prisma.orderRequestItem.deleteMany({ where: { orderRequestId: or.id } }); await prisma.orderRequest.delete({ where: { id: or.id } });
  });
});

describe("§6/§33 — fidelidade: política inalterada (base = revenue − cupom; desconto explícito do PDV NÃO reduz pontos)", () => {
  it("cupom: revenue 50, cupom 10, pago 40 → EARN = 40 pontos; PDV: revenue 50, pago 40 + explicit 10 → EARN = 50 pontos (política antes = depois)", async () => {
    const a = await prisma.sale.create({ data: { source: "SITE", status: "ABERTA", progress: "NOVO", customerName: `${PFX}s`, customerId, totalRevenue: "50.00", couponDiscount: "10.00", items: { create: [{ productId, quantity: "1.0000", unitPrice: "50.00", unitCost: "1.0000", totalPrice: "50.00", totalCost: "1.0000" }] } }, select: { id: true } });
    await pay(a.id, 40);
    await completeSaleManually(a.id, userId);
    const ea = await prisma.loyaltyTransaction.findFirst({ where: { saleId: a.id, type: "EARN" }, select: { points: true } });
    expect(ea?.points).toBe(40);
    const b = await mkSale([{ unitPrice: "50.00" }], { customerId, openedInPdv: true });
    await addSalePayment(b.id, { method: "DINHEIRO", amount: 40 } as never);
    await completeSaleManually(b.id, userId, { explicitDiscount: 10 });
    const eb = await prisma.loyaltyTransaction.findFirst({ where: { saleId: b.id, type: "EARN" }, select: { points: true } });
    expect(eb?.points).toBe(50);
  });
});

describe("§25 — auditoria: cobrança online PENDING × edição de item (fronteira do provider, não corrigida)", () => {
  it("cobrança PENDING de 100 → reduzir itens para 70 é PERMITIDO pelo cap (pago 0 ≤ 70) e a cobrança continua 100 PENDING → finding separado (PAY-13)", async () => {
    const s = await mkSale([{ unitPrice: "100.00" }], { source: "SITE", customerId });
    await prisma.onlinePayment.create({ data: { saleId: s.id, customerId, asaasPaymentId: `${PFX}pay-${s.id}`, asaasCustomerId: `${PFX}acust`, billingType: "PIX", value: "100.00", status: "PENDING", dueDate: new Date(Date.now() + 86400e3) } });
    const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: s.id } });
    await updateSaleItem(item.id, { quantity: 1, unitPrice: 70 } as never);
    expect(D((await totals(s.id)).totalRevenue)).toBe("70");
    const op = await prisma.onlinePayment.findUniqueOrThrow({ where: { saleId: s.id } });
    expect(op.status).toBe("PENDING"); expect(D(op.value)).toBe("100");
  });
});
