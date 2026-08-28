import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";

/**
 * PAY-09.2 — wiring de UI real. As PÁGINAS (server components) renderizavam o
 * recurso lendo direto do Prisma, contornando o gate. Aqui provamos o gate RSC
 * (`guest-access-rsc`), a página `/pedido/[id]`, share→bootstrap, reorder por
 * escopo, ciclo de vida do cookie e E2E dono×atacante.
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
// next/headers controlável (cookie/ip do "browser")
const hdr = vi.hoisted(() => ({ cookie: "", xff: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => (hdr.cookie ? hdr.cookie.split("; ").map((kv) => { const i = kv.indexOf("="); return { name: kv.slice(0, i), value: kv.slice(i + 1) }; }) : []),
  }),
  headers: async () => new Headers(hdr.xff ? { "x-forwarded-for": hdr.xff } : {}),
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));

import { readFileSync } from "node:fs";
import { prisma } from "@/lib/prisma";
import { hashToken } from "@/server/services/capability.service";
import { GUEST_SESSION_COOKIE, attachCapabilityToSession } from "@/server/services/guest-session.service";
import { hasSaleAccessRSC, hasOrderRequestAccessRSC } from "@/server/services/guest-access-rsc.service";
import { POST as sharePOST } from "@/app/api/public/capability/share/route";
import { GET as bootstrapGET } from "@/app/api/public/capability/bootstrap/route";
import { GET as reorderGET } from "@/app/api/public/reorder/[saleId]/route";

const PFX = "pay092-";
const ids = { customerB: "", saleB: "", saleB2: "" };
const P = <T,>(v: T) => Promise.resolve(v);
const ORIGIN = "https://casaroxa.com.br";
let ipSeq = 0;
const nextIp = () => `198.51.100.${(ipSeq++ % 250) + 1}`;

async function sessionCookie(rt: "SALE" | "ORDER_REQUEST", rid: string, opts: { scope?: string; capExpiresAt?: Date | null; revoked?: boolean } = {}): Promise<string> {
  const t = "s_" + Math.random().toString(36).slice(2);
  const s = await prisma.guestSession.create({ data: { tokenHash: hashToken(t), expiresAt: new Date(Date.now() + 3_600_000) }, select: { id: true } });
  await prisma.guestCapability.create({ data: { resourceType: rt, resourceId: rid, tokenHash: hashToken("c_" + Math.random()), scope: opts.scope ?? "full", guestSessionId: s.id, expiresAt: opts.capExpiresAt ?? null, revokedAt: opts.revoked ? new Date() : null } });
  return `${GUEST_SESSION_COOKIE}=${t}`;
}
function reqWith(url: string, o: { cookie?: string; origin?: string; method?: string; body?: unknown } = {}): Request {
  const h = new Headers({ "x-forwarded-for": nextIp() });
  if (o.cookie) h.set("cookie", o.cookie);
  if (o.origin) h.set("origin", o.origin);
  if (o.body !== undefined) h.set("content-type", "application/json");
  return new Request(url, { method: o.method ?? "GET", headers: h, body: o.body !== undefined ? JSON.stringify(o.body) : undefined });
}
async function clearDyn() {
  await prisma.guestCapability.deleteMany({ where: { resourceId: { in: [ids.saleB, ids.saleB2] } } });
  await prisma.guestBootstrapToken.deleteMany({ where: { resourceId: { in: [ids.saleB, ids.saleB2] } } });
  await prisma.rateLimitHit.deleteMany({ where: { scope: "guest-cap-verify" } });
}

beforeAll(async () => {
  ids.saleB = ids.saleB2 = "seed";
  await clearDyn();
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
  const product = await prisma.product.create({ data: { name: `${PFX}Frango`, category: "EXTRAS" as never, salePrice: "59.90" }, select: { id: true } });
  const b = await prisma.customer.create({ data: { name: `${PFX}Vitima B`, phone: `${PFX}551490000050` }, select: { id: true } });
  ids.customerB = b.id;
  const mk = async () => (await prisma.sale.create({ data: { status: "ABERTA", customerName: `${PFX}v`, customerId: b.id, totalRevenue: "59.90", items: { create: { productId: product.id, quantity: "1.0000", unitPrice: "59.90", unitCost: "20.00", totalPrice: "59.90", totalCost: "20.00" } } }, select: { id: true } })).id;
  ids.saleB = await mk();
  ids.saleB2 = await mk();
});
afterEach(async () => { authed.current = null; hdr.cookie = ""; hdr.xff = ""; await clearDyn(); });
afterAll(async () => {
  await clearDyn();
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.$disconnect();
});

describe("PAY-09.2 · gate RSC (server component)", () => {
  it("atacante (sem cookie) → sem acesso", async () => {
    hdr.cookie = "";
    expect(await hasSaleAccessRSC(ids.saleB)).toBe(false);
  });
  it("dono guest (cookie de sessão) → acesso", async () => {
    hdr.cookie = await sessionCookie("SALE", ids.saleB, { scope: "full" });
    expect(await hasSaleAccessRSC(ids.saleB)).toBe(true);
  });
  it("dono autenticado (sessão) → acesso mesmo sem capability", async () => {
    authed.current = { id: ids.customerB };
    expect(await hasSaleAccessRSC(ids.saleB)).toBe(true);
  });
  it("capability expirada → sem acesso", async () => {
    hdr.cookie = await sessionCookie("SALE", ids.saleB, { capExpiresAt: new Date(Date.now() - 1000) });
    expect(await hasSaleAccessRSC(ids.saleB)).toBe(false);
  });
  it("capability revogada → sem acesso", async () => {
    hdr.cookie = await sessionCookie("SALE", ids.saleB, { revoked: true });
    expect(await hasSaleAccessRSC(ids.saleB)).toBe(false);
  });
});

describe("PAY-09.2 · páginas server gateadas (estrutural, sem bypass do Prisma)", () => {
  const PAGES: Array<{ f: string; gate: string }> = [
    { f: "src/app/(site)/pedido/[id]/page.tsx", gate: "hasSaleAccessRSC" },
    { f: "src/app/(site)/pedido/[id]/comprovante/page.tsx", gate: "hasSaleAccessRSC" },
    { f: "src/app/(site)/encomenda/[id]/page.tsx", gate: "hasOrderRequestAccessRSC" },
    { f: "src/app/(site)/checkout/pagamento/[saleId]/page.tsx", gate: "hasSaleAccessRSC" },
  ];
  it("cada página de recurso chama o gate RSC + notFound ANTES de ler o dado", () => {
    for (const { f, gate } of PAGES) {
      const src = readFileSync(f, "utf8");
      expect(src.includes(gate), `${f} deve importar/usar ${gate}`).toBe(true);
      // o gate aparece antes da primeira leitura direta de recurso
      const gateAt = src.indexOf(`await ${gate}`);
      const readAt = Math.min(
        ...["getPublicSaleTracking(", "getSaleComprovante(", "getPublicOrderRequestTracking(", "prisma.sale.findUnique"]
          .map((s) => { const i = src.indexOf(s); return i === -1 ? Number.MAX_SAFE_INTEGER : i; }),
      );
      expect(gateAt).toBeGreaterThan(-1);
      expect(gateAt, `${f}: gate deve preceder a leitura do recurso`).toBeLessThan(readAt);
      expect(/notFound\(\)/.test(src)).toBe(true);
    }
  });
});

describe("PAY-09.2 · share → bootstrap → replay", () => {
  it("dono compartilha (link one-time), abre em sessão nova, replay negado", async () => {
    const ownerCookie = await sessionCookie("SALE", ids.saleB, { scope: "full" });
    const shared = await sharePOST(reqWith("http://x", { method: "POST", cookie: ownerCookie, origin: ORIGIN, body: { resourceType: "SALE", resourceId: ids.saleB } }));
    expect(shared.status).toBe(200);
    const { bootstrapPath } = await shared.json();
    expect(bootstrapPath).toContain("/api/public/capability/bootstrap?t=");
    // abre o link em sessão nova (sem cookie)
    const r1 = await bootstrapGET(reqWith(`http://x${bootstrapPath}`));
    expect(r1.status).toBe(303);
    expect(r1.headers.get("location")).toContain(`/pedido/${ids.saleB}`);
    expect(r1.headers.get("location")).not.toContain("t=");
    expect(r1.cookies.get(GUEST_SESSION_COOKIE)?.value).toBeTruthy();
    // replay → negado (consumido)
    const r2 = await bootstrapGET(reqWith(`http://x${bootstrapPath}`));
    expect(r2.headers.get("location")).toBe(new URL("/", "http://x").toString());
  });
  it("share sem acesso → negado (não gera link)", async () => {
    const res = await sharePOST(reqWith("http://x", { method: "POST", origin: ORIGIN, body: { resourceType: "SALE", resourceId: ids.saleB } }));
    expect(res.status).toBe(404);
  });
});

describe("PAY-09.2 · reorder por escopo", () => {
  it("READ sozinho não reordena; REORDER/full reordena", async () => {
    const read = await sessionCookie("SALE", ids.saleB, { scope: "read" });
    expect((await reorderGET(reqWith("http://x", { cookie: read }), { params: P({ saleId: ids.saleB }) })).status).toBe(404);
    const full = await sessionCookie("SALE", ids.saleB, { scope: "full" });
    expect((await reorderGET(reqWith("http://x", { cookie: full }), { params: P({ saleId: ids.saleB }) })).status).toBe(200);
  });
});

describe("PAY-09.2 · ciclo de vida do cookie", () => {
  it("múltiplos pedidos na MESMA GuestSession (1 cookie, sem crescimento)", async () => {
    // 1o pedido cria a sessão
    const cap1 = await prisma.guestCapability.create({ data: { resourceType: "SALE", resourceId: ids.saleB, tokenHash: hashToken("c1_" + Math.random()), scope: "full" }, select: { id: true } });
    const { sessionToken } = await attachCapabilityToSession(reqWith("http://x"), cap1.id);
    const cookie = `${GUEST_SESSION_COOKIE}=${sessionToken}`;
    // 2o pedido reaproveita a MESMA sessão (cookie já existe → sessionToken null)
    const cap2 = await prisma.guestCapability.create({ data: { resourceType: "SALE", resourceId: ids.saleB2, tokenHash: hashToken("c2_" + Math.random()), scope: "full" }, select: { id: true } });
    const second = await attachCapabilityToSession(reqWith("http://x", { cookie }), cap2.id);
    expect(second.sessionToken, "não cria novo cookie por pedido").toBeNull();
    // um único cookie dá acesso aos dois pedidos
    hdr.cookie = cookie;
    expect(await hasSaleAccessRSC(ids.saleB)).toBe(true);
    expect(await hasSaleAccessRSC(ids.saleB2)).toBe(true);
  });
});

describe("PAY-09.2 · E2E dono × atacante", () => {
  it("dono: acesso pleno pela sessão (RSC + API); atacante: 404 em tudo", async () => {
    const cap = await prisma.guestCapability.create({ data: { resourceType: "SALE", resourceId: ids.saleB, tokenHash: hashToken("c_" + Math.random()), scope: "full" }, select: { id: true } });
    const { sessionToken } = await attachCapabilityToSession(reqWith("http://x"), cap.id);
    const cookie = `${GUEST_SESSION_COOKIE}=${sessionToken}`;
    // dono: página (RSC) + reorder (API)
    hdr.cookie = cookie;
    expect(await hasSaleAccessRSC(ids.saleB)).toBe(true);
    expect((await reorderGET(reqWith("http://x", { cookie }), { params: P({ saleId: ids.saleB }) })).status).toBe(200);
    // atacante: sabe só o resourceId → 404 em tudo
    hdr.cookie = "";
    expect(await hasSaleAccessRSC(ids.saleB)).toBe(false);
    expect((await reorderGET(reqWith("http://x"), { params: P({ saleId: ids.saleB }) })).status).toBe(404);
  });
});
