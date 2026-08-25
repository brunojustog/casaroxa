import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn() }));
vi.mock("@/server/services/customer.service", () => ({
  upsertCustomerFromCheckout: vi.fn(),
}));

import { prisma } from "@/lib/prisma";
import { approveOrderRequest } from "@/server/services/order-request.service";
import { seedUsers } from "./fixtures";

/**
 * DATA-003 — Duas aprovações concorrentes da mesma encomenda.
 *
 * approveOrderRequest (order-request.service.ts:594) roda em transação, mas a
 * guarda é "ler req → checar status==PENDENTE && !saleId → criar Sale". Sob
 * READ COMMITTED, duas transações concorrentes leem PENDENTE antes de qualquer
 * COMMIT e ambas criam uma Sale → **2 vendas** para a mesma encomenda.
 *
 * DEVE FALHAR agora (2 Sales criadas).
 */
let adminId: string;

async function clearAll() {
  await prisma.saleItem.deleteMany();
  await prisma.sale.deleteMany();
  await prisma.orderRequestItem.deleteMany();
  await prisma.orderRequest.deleteMany();
}

async function makePendingRequest(idx: number) {
  const req = await prisma.orderRequest.create({
    data: {
      customerName: `Cliente ${idx}`,
      customerPhone: `+55149${String(idx).padStart(8, "0")}`,
      requestedFor: new Date(Date.now() + 86400000),
      status: "PENDENTE",
    },
    select: { id: true },
  });
  return req.id;
}

describe("DATA-003 · aprovar encomenda é atômico?", () => {
  beforeAll(async () => {
    await clearAll();
    ({ adminId } = await seedUsers());
  });
  afterAll(async () => {
    await clearAll();
    await prisma.$disconnect();
  });

  it("2 approveOrderRequest concorrentes → 1 Sale (5 rodadas)", async () => {
    let maxSales = 0;

    for (let round = 0; round < 5; round++) {
      await prisma.saleItem.deleteMany();
      await prisma.sale.deleteMany();
      const reqId = await makePendingRequest(200 + round);

      await Promise.allSettled([
        approveOrderRequest(reqId, {} as any, adminId),
        approveOrderRequest(reqId, {} as any, adminId),
      ]);

      const sales = await prisma.sale.count();
      maxSales = Math.max(maxSales, sales);
    }

    // Uma encomenda aprovada gera no máximo 1 venda.
    expect(maxSales).toBe(1);
  });
});
