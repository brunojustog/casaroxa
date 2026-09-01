import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
// Stub p/ evitar carregar next-auth (next/server) no ambiente node — o service não usa auth.
vi.mock("@/server/auth", () => ({ auth: async () => null, signOut: vi.fn() }));
import { prisma } from "@/lib/prisma";
import { deleteCustomer } from "@/server/services/customer.service";

// DATA/CUSTOMER-DELETE-01 — integridade de histórico do Customer. A proteção real é o
// FK (ON DELETE RESTRICT); os testes provam que a exclusão é recusada TANTO pelo service
// (mensagem amigável) QUANTO por delete DIRETO no banco (não depende de disciplina de service).
const PFX = "cdel01-";
let raffleId = "";
const mkC = (extra: any = {}) => prisma.customer.create({ data: { name: `${PFX}c`, phone: `5599${Math.floor(1e6 + Math.random() * 8e6)}`, loyaltyPoints: 0, ...extra }, select: { id: true } });

beforeAll(async () => {
  raffleId = (await prisma.raffle.create({ data: { name: `${PFX}r`, opensAt: new Date(), closesAt: new Date(Date.now() + 864e5) }, select: { id: true } })).id;
});
afterAll(async () => {
  // Ordem: filhos ANTES dos customers (FK Restrict recusaria o customer com histórico).
  await prisma.loyaltyTransaction.deleteMany({ where: { customer: { name: { startsWith: PFX } } } }).catch(() => {});
  await prisma.raffleReferral.deleteMany({ where: { raffleId } }).catch(() => {});
  await prisma.raffleEntry.deleteMany({ where: { raffleId } }).catch(() => {});
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } }).catch(() => {});
  await prisma.raffle.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } }).catch(() => {});
  await prisma.$disconnect();
});

async function expectProtected(customerId: string) {
  // (a) service recusa com mensagem amigável
  await expect(deleteCustomer(customerId)).rejects.toThrow(/histórico|não pode ser excluído/i);
  // (b) delete DIRETO no banco também é recusado pelo FK (integridade não depende do service)
  await expect(prisma.customer.delete({ where: { id: customerId } })).rejects.toThrow();
}

describe("DATA/CUSTOMER-DELETE-01 — history integrity", () => {
  it("Customer realmente não utilizado → hard delete SUCEDE (cadastro por engano)", async () => {
    const c = await mkC();
    await expect(deleteCustomer(c.id)).resolves.toBeUndefined();
    expect(await prisma.customer.findUnique({ where: { id: c.id } })).toBeNull();
  });

  it("Customer + Sale → recusado (service + DB-direct)", async () => {
    const c = await mkC();
    await prisma.sale.create({ data: { customerId: c.id, customerName: `${PFX}c`, source: "LOJA", status: "ABERTA" } });
    await expectProtected(c.id);
  });

  it("Customer + LoyaltyTransaction SEM Sale → recusado (reproduz o finding)", async () => {
    const c = await mkC();
    await prisma.loyaltyTransaction.create({ data: { customerId: c.id, type: "ADJUST", points: 10, balanceAfter: 10 } });
    await expectProtected(c.id);
    // o ledger permanece intacto
    expect(await prisma.loyaltyTransaction.count({ where: { customerId: c.id } })).toBe(1);
  });

  it("Customer + OrderRequest → recusado", async () => {
    const c = await mkC();
    await prisma.orderRequest.create({ data: { customerId: c.id, customerName: `${PFX}c`, customerPhone: "5599", requestedFor: new Date(), deliveryMode: "PICKUP", status: "PENDENTE", source: "SITE", kind: "SEMANAL" } });
    await expectProtected(c.id);
  });

  it("Customer + RaffleReferral → recusado (referral preservado)", async () => {
    const ref = await mkC();
    const other = await mkC();
    await prisma.raffleReferral.create({ data: { raffleId, referrerCustomerId: ref.id, referredCustomerId: other.id } });
    await expectProtected(ref.id);
    expect(await prisma.raffleReferral.count({ where: { referrerCustomerId: ref.id } })).toBe(1);
  });

  it("concorrência: criar histórico × deletar → nunca perda silenciosa", async () => {
    const c = await mkC();
    const [del, loy] = await Promise.allSettled([
      prisma.customer.delete({ where: { id: c.id } }),
      prisma.loyaltyTransaction.create({ data: { customerId: c.id, type: "ADJUST", points: 5, balanceAfter: 5 } }),
    ]);
    const customerGone = del.status === "fulfilled";
    const loyaltyRows = await prisma.loyaltyTransaction.count({ where: { customerId: c.id } });
    // invariante: NUNCA (histórico criado E customer apagado). Um dos dois falha por FK.
    expect(customerGone && loyaltyRows > 0).toBe(false);
    if (loyaltyRows > 0) {
      expect(await prisma.customer.findUnique({ where: { id: c.id } })).not.toBeNull(); // customer sobreviveu
    }
  });
});
