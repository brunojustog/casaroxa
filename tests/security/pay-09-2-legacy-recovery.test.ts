import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";

/**
 * PAY-09.2 Opção A — recuperação descobrível de link legado, sem enfraquecer PAY-09.
 * - `/meus-pedidos` lista Sales E OrderRequests do customerId autenticado (scoped).
 * - `/pedido/[id]` e `/encomenda/[id]`: guest sem sessão E sem capability → oferece
 *   login OTP (returnTo interno validado), sem revelar existência.
 * - resourceId sozinho NUNCA autoriza; dono autenticado é autoridade legítima.
 */
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return { BusinessError, UnauthorizedError, ForbiddenError };
});
vi.mock("@/server/services/whatsapp.service", () => ({ sendText: vi.fn().mockResolvedValue({ ok: true }) }));
const authed = vi.hoisted(() => ({ current: null as { id: string } | null }));
vi.mock("@/server/services/customer-session.service", () => ({ getAuthedCustomer: vi.fn(async () => authed.current) }));
const hdr = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => (hdr.cookie ? hdr.cookie.split("; ").map((kv) => { const i = kv.indexOf("="); return { name: kv.slice(0, i), value: kv.slice(i + 1) }; }) : []) }),
  headers: async () => new Headers(),
}));

import { readFileSync } from "node:fs";
import { prisma } from "@/lib/prisma";
import { hashToken } from "@/server/services/capability.service";
import { GUEST_SESSION_COOKIE } from "@/server/services/guest-session.service";
import { shouldOfferLoginRSC, hasSaleAccessRSC } from "@/server/services/guest-access-rsc.service";
import { safeReturnTo } from "@/lib/safe-return-to";

const PFX = "pay092lr-";
const ids = { customerA: "", customerB: "", saleA: "", orderReqA: "", orderReqB: "" };

async function clearCaps() {
  await prisma.guestCapability.deleteMany({ where: { resourceId: { in: [ids.saleA, ids.orderReqA, ids.orderReqB] } } });
  await prisma.rateLimitHit.deleteMany({ where: { scope: "guest-cap-verify" } });
}
async function sessionCookieFor(rt: "SALE" | "ORDER_REQUEST", id: string): Promise<string> {
  const t = "s_" + Math.random().toString(36).slice(2);
  const s = await prisma.guestSession.create({ data: { tokenHash: hashToken(t), expiresAt: new Date(Date.now() + 3_600_000) }, select: { id: true } });
  await prisma.guestCapability.create({ data: { resourceType: rt, resourceId: id, tokenHash: hashToken("c_" + Math.random()), scope: "full", guestSessionId: s.id } });
  return `${GUEST_SESSION_COOKIE}=${t}`;
}

beforeAll(async () => {
  ids.saleA = ids.orderReqA = ids.orderReqB = "seed";
  await clearCaps();
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
  const a = await prisma.customer.create({ data: { name: `${PFX}A`, phone: `${PFX}5514900000060` }, select: { id: true } });
  const b = await prisma.customer.create({ data: { name: `${PFX}B`, phone: `${PFX}5514900000061` }, select: { id: true } });
  ids.customerA = a.id; ids.customerB = b.id;
  const sale = await prisma.sale.create({ data: { status: "ABERTA", customerName: `${PFX}A`, customerId: a.id, totalRevenue: "10.00" }, select: { id: true } });
  ids.saleA = sale.id;
  const orA = await prisma.orderRequest.create({ data: { customerName: `${PFX}A`, customerPhone: `${PFX}5514900000060`, customerId: a.id, requestedFor: new Date(Date.now() + 3 * 86_400_000), deliveryMode: "PICKUP" }, select: { id: true } });
  const orB = await prisma.orderRequest.create({ data: { customerName: `${PFX}B`, customerPhone: `${PFX}5514900000061`, customerId: b.id, requestedFor: new Date(Date.now() + 3 * 86_400_000), deliveryMode: "PICKUP" }, select: { id: true } });
  ids.orderReqA = orA.id; ids.orderReqB = orB.id;
});
afterEach(async () => { authed.current = null; hdr.cookie = ""; await clearCaps(); });
afterAll(async () => {
  await clearCaps();
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.$disconnect();
});

describe("PAY-09.2 Opção A — returnTo (sem open redirect)", () => {
  it("rejeita destinos externos/perigosos → fallback", () => {
    for (const bad of [
      "https://evil.com", "http://evil.com", "//evil.com", "/\\evil.com", "\\/\\/evil.com",
      "javascript:alert(1)", "/javascript:alert(1)", "data:text/html,x", "%2F%2Fevil.com",
      "https:%2F%2Fevil.com", "/etc/passwd", "/admin", "/../../secret", "", "   ", null, undefined,
    ]) {
      expect(safeReturnTo(bad as string), `deve rejeitar: ${String(bad)}`).toBe("/meus-pedidos");
    }
  });
  it("aceita paths internos permitidos", () => {
    expect(safeReturnTo("/pedido/abc123")).toBe("/pedido/abc123");
    expect(safeReturnTo("/encomenda/xyz")).toBe("/encomenda/xyz");
    expect(safeReturnTo("/meus-pedidos")).toBe("/meus-pedidos");
    expect(safeReturnTo("/cardapio")).toBe("/cardapio");
  });
});

describe("PAY-09.2 Opção A — oferecer login (sem revelar existência)", () => {
  it("guest sem sessão E sem capability → OFERECE login (id existente OU inexistente, mesma resposta)", async () => {
    hdr.cookie = "";
    expect(await shouldOfferLoginRSC("SALE", ids.saleA)).toBe(true);
    expect(await shouldOfferLoginRSC("SALE", "id-inexistente-xyz")).toBe(true); // indistinguível
    expect(await shouldOfferLoginRSC("ORDER_REQUEST", ids.orderReqA)).toBe(true);
  });
  it("guest COM capability válida → NÃO oferece login (segue pro gate/acesso)", async () => {
    hdr.cookie = await sessionCookieFor("SALE", ids.saleA);
    expect(await shouldOfferLoginRSC("SALE", ids.saleA)).toBe(false);
  });
  it("autenticado (qualquer) → NÃO oferece login (gate decide owner/404)", async () => {
    authed.current = { id: ids.customerB }; // nem precisa ser dono
    expect(await shouldOfferLoginRSC("SALE", ids.saleA)).toBe(false);
  });
});

describe("PAY-09.2 Opção A — dono autenticado × terceiro × resourceId sozinho", () => {
  it("dono autenticado → acessa recurso legado (sem capability)", async () => {
    authed.current = { id: ids.customerA };
    expect(await hasSaleAccessRSC(ids.saleA)).toBe(true);
  });
  it("autenticado NÃO-dono → 404 (sem acesso)", async () => {
    authed.current = { id: ids.customerB };
    expect(await hasSaleAccessRSC(ids.saleA)).toBe(false);
  });
  it("resourceId sozinho (guest, sem capability) permanece inútil (não autoriza)", async () => {
    hdr.cookie = "";
    expect(await hasSaleAccessRSC(ids.saleA)).toBe(false);
  });
});

describe("PAY-09.2 Opção A — /meus-pedidos lista encomendas scoped", () => {
  it("owner vê SUAS encomendas; não vê as de outro cliente", async () => {
    const mine = await prisma.orderRequest.findMany({ where: { customerId: ids.customerA }, select: { id: true } });
    const mineIds = mine.map((r) => r.id);
    expect(mineIds).toContain(ids.orderReqA);
    expect(mineIds).not.toContain(ids.orderReqB); // não vaza encomenda de B
    const otherB = await prisma.orderRequest.findMany({ where: { customerId: ids.customerB }, select: { id: true } });
    expect(otherB.map((r) => r.id)).not.toContain(ids.orderReqA);
  });
});

describe("PAY-09.2 Opção A — estrutural (páginas gateadas + meus-pedidos)", () => {
  it("páginas legadas oferecem login ANTES de revelar; meus-pedidos consulta encomendas por customerId", () => {
    for (const f of ["src/app/(site)/pedido/[id]/page.tsx", "src/app/(site)/encomenda/[id]/page.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src.includes("shouldOfferLoginRSC"), `${f} deve oferecer login`).toBe(true);
      expect(src.includes("LegacyAccessPrompt"), `${f} deve renderizar o prompt`).toBe(true);
      // oferta de login vem ANTES da leitura do recurso
      const offerAt = src.indexOf("shouldOfferLoginRSC");
      const readAt = Math.min(
        ...["getPublicSaleTracking(", "getPublicOrderRequestTracking("].map((s) => { const i = src.indexOf(s); return i === -1 ? Number.MAX_SAFE_INTEGER : i; }),
      );
      expect(offerAt).toBeGreaterThan(-1);
      expect(offerAt, `${f}: oferta de login antes da leitura`).toBeLessThan(readAt);
    }
    const mp = readFileSync("src/app/(site)/meus-pedidos/page.tsx", "utf8");
    expect(/orderRequest\.findMany\([^)]*customerId:\s*customer\.id/s.test(mp), "meus-pedidos filtra encomendas por customerId").toBe(true);
    expect(mp.includes("/encomenda/"), "meus-pedidos liga a /encomenda/[id]").toBe(true);
  });
});
