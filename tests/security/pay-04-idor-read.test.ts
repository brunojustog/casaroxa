import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

/**
 * PAY-04 — IDOR de leitura no tracking público + data minimization.
 *
 * Correção: (a) `getPublicSaleTracking` não seleciona mais `customerName` (PII)
 * — data minimization; a rota não o expõe. (b) posse: se há sessão de cliente
 * que NÃO é dona do pedido, a rota nega (404). Guest (sem sessão) vê o tracking
 * minimizado (status/itens/total), sem PII.
 *
 * Testa acesso legítimo (dono/guest) e acesso de terceiro autenticado (negado).
 */

// Corta a cadeia de import de next-auth (sales.service → auth-helpers → auth)
// e o envio real de WhatsApp — igual às suítes de integração.
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  return { BusinessError, UnauthorizedError };
});
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn().mockResolvedValue({ ok: true }),
}));

// Controla getAuthedCustomer (sessão de cliente) por caso.
const authedCustomer = vi.hoisted(() => ({
  current: null as { id: string } | null,
}));
vi.mock("@/server/services/customer-session.service", () => ({
  getAuthedCustomer: vi.fn(async () => authedCustomer.current),
}));

import { prisma } from "@/lib/prisma";
import { GET as saleTrackingGET } from "@/app/api/public/sale/[id]/route";
import { issueCapability } from "@/server/services/capability.service";

const PFX = "pay04-";
let saleAId = "";
let customerAId = "";
let customerBId = "";

async function clearFixtures() {
  await prisma.guestCapability.deleteMany({ where: { resourceId: saleAId || "none" } });
  await prisma.saleItem.deleteMany({
    where: { sale: { customerName: { startsWith: PFX } } },
  });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.rateLimitHit.deleteMany({ where: { scope: "guest-cap-verify" } });
}

function trackingReq(id: string, bearer?: string) {
  const headers = new Headers({ "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 250) + 1}` });
  if (bearer) headers.set("authorization", `Bearer ${bearer}`);
  return saleTrackingGET(new Request(`http://localhost/api/public/sale/${id}`, { headers }), {
    params: Promise.resolve({ id }),
  });
}

describe("PAY-04 · tracking público: data minimization + posse", () => {
  beforeAll(async () => {
    await clearFixtures();
    const product = await prisma.product.create({
      data: {
        name: `${PFX}Frango Assado`,
        category: "EXTRAS" as never,
        salePrice: "59.90",
      },
      select: { id: true },
    });
    const a = await prisma.customer.create({
      data: { name: `${PFX}Maria Dona`, phone: `${PFX}5514900000020` },
      select: { id: true },
    });
    const b = await prisma.customer.create({
      data: { name: `${PFX}Joao Terceiro`, phone: `${PFX}5514900000021` },
      select: { id: true },
    });
    customerAId = a.id;
    customerBId = b.id;
    const saleA = await prisma.sale.create({
      data: {
        status: "ABERTA",
        customerName: `${PFX}Maria Dona`, // gravado no banco, mas NÃO exposto
        customerId: a.id,
        totalRevenue: "59.90",
        items: {
          create: {
            productId: product.id,
            quantity: "1.0000",
            unitPrice: "59.90",
            unitCost: "20.00",
            totalPrice: "59.90",
            totalCost: "20.00",
          },
        },
      },
      select: { id: true },
    });
    saleAId = saleA.id;
  });

  afterAll(async () => {
    await clearFixtures();
    await prisma.$disconnect();
  });

  it("GUEST sem capability: NEGADO (404) — PAY-09 supera o guest-aberto do PAY-04", async () => {
    authedCustomer.current = null;
    const res = await trackingReq(saleAId);
    expect(res.status).toBe(404);
  });

  it("GUEST com capability: 200 com tracking, SEM PII (data minimization mantida)", async () => {
    authedCustomer.current = null;
    const { token } = await issueCapability(prisma, "SALE", saleAId);
    const res = await trackingReq(saleAId, token);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    // PII NÃO exposta:
    expect(body.sale.customerName).toBeUndefined();
    expect(body.sale.customerId).toBeUndefined();
    // tracking segue útil:
    expect(body.sale.items).toHaveLength(1);
    expect(body.sale.total).toBe(59.9);
  });

  it("DONO autenticado: 200 (acesso legítimo)", async () => {
    authedCustomer.current = { id: customerAId };
    const res = await trackingReq(saleAId);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.sale.customerName).toBeUndefined();
  });

  it("TERCEIRO autenticado (não-dono): NEGADO (404)", async () => {
    authedCustomer.current = { id: customerBId };
    const res = await trackingReq(saleAId);
    const body = await res.json();
    expect(res.status).toBe(404);
    expect(body.ok).toBe(false);
    // nada de PII vaza:
    expect(body.sale).toBeUndefined();
  });
});
