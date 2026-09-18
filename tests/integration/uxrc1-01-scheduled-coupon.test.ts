import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

/**
 * UX-RC1 Slice 0.1 · P3 — cupom na ENCOMENDA AGENDADA (estrutural).
 *
 * Contrato provado aqui:
 *   criação   → guarda só a INTENÇÃO (`OrderRequest.requestedCouponCode`), sem consumir uso;
 *   aprovação → valida e CONSOME o cupom na MESMA transação que cria a Sale,
 *               reusando applyCouponInTransaction (DATA-005), e grava os fatos na Sale;
 *   inválido  → a aprovação FALHA (nada de preço diferente em silêncio);
 *   corrida   → cupom de uso único só pode vencer uma vez;
 *   repetição → aprovar de novo não cria segunda Sale nem consome de novo;
 *   recusa    → nada fica reservado (o cupom continua utilizável).
 *
 * Nenhum fluxo lê cupom de `notes`.
 */
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
vi.mock("@/server/services/whatsapp.service", async (orig) =>
  (await import("./whatsapp-mock")).whatsappMockFactory(orig),
);

import { prisma } from "@/lib/prisma";
import {
  approveOrderRequest,
  createPublicOrderRequest,
  rejectOrderRequest,
} from "@/server/services/order-request.service";
import { createPublicOrder } from "@/server/services/public-order.service";

const PFX = "uxrc1cp-";
const CODE = "UXRC1CUPOM";
const PHONE_PFX = "5596";
let productId = "";
let userId = "";

const phone = () => PHONE_PFX + Math.floor(1000000 + Math.random() * 8999999);
const daqui = (dias: number) => new Date(Date.now() + dias * 864e5);

async function resetCoupon(over: Record<string, unknown> = {}) {
  await prisma.coupon.deleteMany({ where: { code: CODE } });
  return prisma.coupon.create({
    data: {
      code: CODE,
      type: "FIXED",
      value: "10.00",
      maxUses: 1,
      usedCount: 0,
      active: true,
      ...over,
    },
    select: { id: true, usedCount: true },
  });
}

/** Encomenda pública (o mesmo caminho do checkout agendado). */
async function criarEncomenda(couponCode: string | null, qtd = 1) {
  return createPublicOrderRequest({
    customerName: `${PFX}cliente`,
    customerPhone: phone(),
    requestedFor: daqui(30),
    kind: "SEMANAL",
    kitchenScheduled: false,
    deliveryMode: "PICKUP",
    cep: null,
    address: null,
    addressNumber: null,
    addressComplement: null,
    neighborhood: null,
    reference: null,
    notes: null,
    supplyTripId: null,
    pickupPointId: null,
    couponCode,
    items: [{ productId, comboId: null, quantity: qtd }],
  } as Parameters<typeof createPublicOrderRequest>[0]);
}

const usos = async () =>
  (await prisma.coupon.findUnique({ where: { code: CODE }, select: { usedCount: true } }))!.usedCount;

beforeAll(async () => {
  userId = (
    await prisma.user.upsert({
      where: { email: `${PFX}a@t.local` },
      update: {},
      create: { email: `${PFX}a@t.local`, name: `${PFX}a`, passwordHash: "x", role: "ADMIN" },
      select: { id: true },
    })
  ).id;
  productId = (
    await prisma.product.create({
      data: { name: `${PFX}produto`, category: "EXTRAS", salePrice: "50.00", totalCost: "10.0000", active: true },
      select: { id: true },
    })
  ).id;
});

beforeEach(async () => {
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } });
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await resetCoupon();
});

afterAll(async () => {
  await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.coupon.deleteMany({ where: { code: CODE } }).catch(() => {});
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

describe("P3 · criação da encomenda — intenção, não uso", () => {
  it("guarda o cupom em campo estruturado e NÃO consome uso", async () => {
    const or = await criarEncomenda(CODE);
    const row = await prisma.orderRequest.findUnique({
      where: { id: or.id },
      select: { requestedCouponCode: true, notes: true, status: true },
    });
    expect(row?.requestedCouponCode).toBe(CODE);
    expect(row?.status).toBe("PENDENTE");
    // a observação do cliente não carrega cupom nenhum
    expect(row?.notes ?? "").not.toMatch(/cupom/i);
    expect(await usos()).toBe(0);
  });

  it("normaliza o código pra maiúsculo (o cliente digita como quiser)", async () => {
    const or = await criarEncomenda(CODE.toLowerCase());
    const row = await prisma.orderRequest.findUnique({ where: { id: or.id }, select: { requestedCouponCode: true } });
    expect(row?.requestedCouponCode).toBe(CODE);
  });

  it("sem cupom, o campo fica nulo", async () => {
    const or = await criarEncomenda(null);
    const row = await prisma.orderRequest.findUnique({ where: { id: or.id }, select: { requestedCouponCode: true } });
    expect(row?.requestedCouponCode).toBeNull();
  });

  it("cupom que já nasce morto (expirado) não vira encomenda", async () => {
    await resetCoupon({ validUntil: new Date(Date.now() - 864e5) });
    await expect(criarEncomenda(CODE)).rejects.toThrow(/expirado/i);
    const n = await prisma.orderRequest.count({ where: { customerName: { startsWith: PFX } } });
    expect(n).toBe(0);
  });

  it("cupom com pedido mínimo acima do carrinho é recusado na hora (base = itens)", async () => {
    await resetCoupon({ minOrderAmount: "500.00" });
    await expect(criarEncomenda(CODE)).rejects.toThrow(/mínimo/i);
  });
});

describe("P3 · aprovação — valida, consome e grava os fatos na Sale", () => {
  it("cupom válido: Sale recebe couponId/couponCode/couponDiscount e o uso vai a 1", async () => {
    const cupom = await prisma.coupon.findUnique({ where: { code: CODE }, select: { id: true } });
    const or = await criarEncomenda(CODE);
    const { saleId } = await approveOrderRequest(or.id, { adminNotes: null }, userId);
    const sale = await prisma.sale.findUnique({
      where: { id: saleId! },
      select: { couponId: true, couponCode: true, couponDiscount: true, totalRevenue: true },
    });
    expect(sale?.couponId).toBe(cupom!.id);
    expect(sale?.couponCode).toBe(CODE);
    expect(Number(sale?.couponDiscount)).toBe(10);
    expect(Number(sale?.totalRevenue)).toBe(50); // receita continua BRUTA
    expect(await usos()).toBe(1);
  });

  it("encomenda sem cupom aprova igual a antes (nada muda)", async () => {
    const or = await criarEncomenda(null);
    const { saleId } = await approveOrderRequest(or.id, { adminNotes: null }, userId);
    const sale = await prisma.sale.findUnique({
      where: { id: saleId! },
      select: { couponId: true, couponCode: true, couponDiscount: true },
    });
    expect(sale?.couponId).toBeNull();
    expect(sale?.couponCode).toBeNull();
    expect(Number(sale?.couponDiscount)).toBe(0);
    expect(await usos()).toBe(0);
  });

  it("cupom expirado ENTRE o pedido e a aprovação: aprovação falha, encomenda segue PENDENTE, sem Sale", async () => {
    const or = await criarEncomenda(CODE);
    await prisma.coupon.update({ where: { code: CODE }, data: { validUntil: new Date(Date.now() - 1000) } });

    await expect(approveOrderRequest(or.id, { adminNotes: null }, userId)).rejects.toThrow(
      new RegExp(`Cupom ${CODE}`),
    );
    const row = await prisma.orderRequest.findUnique({
      where: { id: or.id },
      select: { status: true, saleId: true, approvedAt: true },
    });
    expect(row?.status).toBe("PENDENTE");
    expect(row?.saleId).toBeNull();
    expect(row?.approvedAt).toBeNull();
    expect(await prisma.sale.count({ where: { customerName: { startsWith: PFX } } })).toBe(0);
    expect(await usos()).toBe(0);
  });

  it("cupom esgotado na aprovação: mesma falha, nada aplicado pela metade", async () => {
    const or = await criarEncomenda(CODE);
    await prisma.coupon.update({ where: { code: CODE }, data: { usedCount: 1 } });
    await expect(approveOrderRequest(or.id, { adminNotes: null }, userId)).rejects.toThrow(/limite de usos/i);
    expect(await usos()).toBe(1);
  });

  it("operador pode aprovar SEM o cupom (ignoreCoupon) — decisão explícita, uso intacto", async () => {
    const or = await criarEncomenda(CODE);
    await prisma.coupon.update({ where: { code: CODE }, data: { active: false } });
    const { saleId } = await approveOrderRequest(or.id, { adminNotes: null, ignoreCoupon: true }, userId);
    const sale = await prisma.sale.findUnique({
      where: { id: saleId! },
      select: { couponCode: true, couponDiscount: true },
    });
    expect(sale?.couponCode).toBeNull();
    expect(Number(sale?.couponDiscount)).toBe(0);
    expect(await usos()).toBe(0);
    // a intenção do cliente continua registrada na encomenda (histórico)
    const row = await prisma.orderRequest.findUnique({ where: { id: or.id }, select: { requestedCouponCode: true } });
    expect(row?.requestedCouponCode).toBe(CODE);
  });

  it("percentual: desconto calculado no servidor sobre a base dos itens", async () => {
    await resetCoupon({ type: "PERCENT", value: "10.00", maxUses: null });
    const or = await criarEncomenda(CODE, 2); // 2 × 50 = 100
    const { saleId } = await approveOrderRequest(or.id, { adminNotes: null }, userId);
    const sale = await prisma.sale.findUnique({ where: { id: saleId! }, select: { couponDiscount: true } });
    expect(Number(sale?.couponDiscount)).toBe(10);
  });
});

describe("P3 · uso único, concorrência e idempotência (DATA-005 / DATA-003)", () => {
  it("duas encomendas com o MESMO cupom de uso único aprovadas ao mesmo tempo → só uma vence (5 rodadas)", async () => {
    for (let rodada = 0; rodada < 5; rodada++) {
      await prisma.orderRequestItem.deleteMany({ where: { orderRequest: { customerName: { startsWith: PFX } } } });
      await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } });
      await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
      await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
      await resetCoupon();

      const a = await criarEncomenda(CODE);
      const b = await criarEncomenda(CODE);
      const r = await Promise.allSettled([
        approveOrderRequest(a.id, { adminNotes: null }, userId),
        approveOrderRequest(b.id, { adminNotes: null }, userId),
      ]);

      const ok = r.filter((x) => x.status === "fulfilled").length;
      expect(ok).toBe(1);
      expect(await usos()).toBe(1);
      const comCupom = await prisma.sale.count({
        where: { customerName: { startsWith: PFX }, couponCode: CODE },
      });
      expect(comCupom).toBe(1);
      // a perdedora não vira venda órfã nem fica aprovada
      const perdedora = await prisma.orderRequest.findMany({
        where: { customerName: { startsWith: PFX }, saleId: null },
        select: { status: true },
      });
      for (const p of perdedora) expect(p.status).toBe("PENDENTE");
    }
  });

  it("aprovar a MESMA encomenda 2× → uma Sale só e um uso só", async () => {
    const or = await criarEncomenda(CODE);
    const primeira = await approveOrderRequest(or.id, { adminNotes: null }, userId);
    await expect(approveOrderRequest(or.id, { adminNotes: null }, userId)).rejects.toThrow();
    expect(await usos()).toBe(1);
    expect(await prisma.sale.count({ where: { customerName: { startsWith: PFX } } })).toBe(1);
    expect(primeira.saleId).toBeTruthy();
  });

  it("10 tentativas de aprovação da mesma encomenda → 1 sucesso, 1 uso, 1 Sale", async () => {
    const or = await criarEncomenda(CODE);
    const r = await Promise.allSettled(
      Array.from({ length: 10 }, () => approveOrderRequest(or.id, { adminNotes: null }, userId)),
    );
    expect(r.filter((x) => x.status === "fulfilled").length).toBe(1);
    expect(await usos()).toBe(1);
    expect(await prisma.sale.count({ where: { customerName: { startsWith: PFX } } })).toBe(1);
  });

  it("encomenda RECUSADA não prende o cupom (nada é reservado na criação)", async () => {
    const or = await criarEncomenda(CODE);
    await rejectOrderRequest(or.id, { rejectionReason: "teste" });
    expect(await usos()).toBe(0);

    const outra = await criarEncomenda(CODE);
    const { saleId } = await approveOrderRequest(outra.id, { adminNotes: null }, userId);
    const sale = await prisma.sale.findUnique({ where: { id: saleId! }, select: { couponCode: true } });
    expect(sale?.couponCode).toBe(CODE);
    expect(await usos()).toBe(1);
  });
});

describe("P3 · checkout IMEDIATO segue igual (não regrediu)", () => {
  it("pedido imediato com cupom: desconto aplicado na hora, uso consumido na hora", async () => {
    // O caminho imediato usa a MESMA primitiva (applyCouponInTransaction) e
    // continua consumindo o cupom na criação da Sale — nada mudou nele.
    await prisma.product.update({ where: { id: productId }, data: { showInMenu: true, requiresKitchen: false } });
    const r = await createPublicOrder({
      customerName: `${PFX}imediato`,
      customerPhone: phone(),
      deliveryMode: "PICKUP",
      cep: null,
      address: null,
      addressNumber: null,
      addressComplement: null,
      neighborhood: null,
      reference: null,
      paymentHint: null,
      notes: null,
      couponCode: CODE,
      items: [{ id: productId, kind: "PRODUTO", quantity: 1 }],
    } as Parameters<typeof createPublicOrder>[0]);

    const sale = await prisma.sale.findUnique({
      where: { id: r.saleId },
      select: { couponCode: true, couponDiscount: true },
    });
    expect(sale?.couponCode).toBe(CODE);
    expect(Number(sale?.couponDiscount)).toBe(10);
    expect(await usos()).toBe(1);
    await prisma.product.update({ where: { id: productId }, data: { showInMenu: false } });
  });
});
