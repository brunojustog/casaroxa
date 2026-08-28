/**
 * LOTE 2.1 · item 3 — actingCustomerId é SEMPRE derivado no servidor.
 *
 * A rota `order-request/[id]/pay` obtém o cliente da SESSÃO (getAuthedCustomer,
 * cookie server-side) e passa ao serviço. O corpo/query do cliente NÃO controla
 * identidade/autorização: o Zod da rota nem aceita `actingCustomerId`.
 *
 * Prova: Cliente A (sessão) tenta pagar o recurso de B e ainda FORJA
 * `actingCustomerId: B` no body → continua NEGADO (o servidor usa A, ≠ dono B).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  return { BusinessError, UnauthorizedError };
});
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn().mockResolvedValue({ ok: true }),
}));
vi.mock("@/server/services/asaas.service", () => ({
  isAsaasConfigured: () => true,
  createAsaasCustomer: vi.fn(async () => ({ ok: true, customerId: "x" })),
  updateAsaasCustomer: vi.fn(async () => ({ ok: true })),
  createAsaasPayment: vi.fn(async () => ({
    ok: true,
    payment: {
      id: "p",
      status: "PENDING",
      value: 10,
      billingType: "PIX",
      invoiceUrl: "u",
      dueDate: "2030-01-01",
    },
  })),
  getAsaasPixQrCode: vi.fn(async () => ({ ok: true, qr: { payload: "x", encodedImage: "y" } })),
  mapAsaasStatus: () => "PENDING",
}));

// Sessão = Cliente A (o "atacante" autenticado).
const authed = vi.hoisted(() => ({ current: null as { id: string } | null }));
vi.mock("@/server/services/customer-session.service", () => ({
  getAuthedCustomer: vi.fn(async () => authed.current),
}));

import { prisma } from "@/lib/prisma";
import { POST as payDeposit } from "@/app/api/public/order-request/[id]/pay/route";

const PFX = "acting-";
const VICTIM_CPF = "52998224725";
let orderRequestBId = "";
let customerBId = "";
let customerAId = "";

async function cleanup() {
  const reqs = await prisma.orderRequest.findMany({
    where: { customerPhone: { startsWith: PFX } },
    select: { id: true },
  });
  const ids = reqs.map((r) => r.id);
  if (ids.length) {
    await prisma.onlinePayment.deleteMany({ where: { orderRequestId: { in: ids } } });
    await prisma.orderRequest.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.customer.deleteMany({ where: { phone: { startsWith: PFX } } });
}

describe("actingCustomerId · origem server-side (não controlável pelo cliente)", () => {
  beforeAll(async () => {
    await cleanup();
    const a = await prisma.customer.create({
      data: { name: "acting-A", phone: `${PFX}5514900000030` },
      select: { id: true },
    });
    const b = await prisma.customer.create({
      data: { name: "acting-B", phone: `${PFX}5514900000031`, cpfCnpj: VICTIM_CPF },
      select: { id: true },
    });
    customerAId = a.id;
    customerBId = b.id;
    const req = await prisma.orderRequest.create({
      data: {
        customerName: "acting-B",
        customerPhone: `${PFX}5514900000031`,
        customerId: b.id,
        requestedFor: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        depositRequiredCents: 1000,
      },
      select: { id: true },
    });
    orderRequestBId = req.id;
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("Cliente A forja actingCustomerId=B no body → continua NEGADO (servidor usa a sessão A)", async () => {
    authed.current = { id: customerAId }; // sessão = A

    const req = new Request(
      `http://localhost/api/public/order-request/${orderRequestBId}/pay`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Corpo FORJADO: tenta passar actingCustomerId/customerId = B.
        body: JSON.stringify({
          cpfCnpj: "11144477735",
          actingCustomerId: customerBId,
          customerId: customerBId,
        }),
      },
    );
    const res = await payDeposit(req, {
      params: Promise.resolve({ id: orderRequestBId }),
    });
    const body = await res.json();

    // A ≠ dono B → negado (o body forjado é ignorado). PAY-09: o gate central
    // (dono autenticado OU capability) nega ANTES do serviço, com 404 indistinguível.
    expect(res.status).toBe(404);
    expect(body.ok).toBe(false);
    // E o CPF de B não foi tocado.
    const b = await prisma.customer.findUnique({
      where: { id: customerBId },
      select: { cpfCnpj: true },
    });
    expect(b?.cpfCnpj).toBe(VICTIM_CPF);
  });
});
