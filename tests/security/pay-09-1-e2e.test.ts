import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";

/**
 * PAY-09.1 — browser / bootstrap / CSRF / scopes / expiração-revogação / E2E.
 *
 * Handlers REAIS; Asaas + customer-session mockados; capability/guest-session/
 * bootstrap REAIS contra Postgres staging. Nenhum pagamento real.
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
const asaas = vi.hoisted(() => ({ createAsaasPayment: vi.fn(async () => ({ ok: true, payment: { id: "p", invoiceUrl: "i", status: "PENDING" } })) }));
vi.mock("@/server/services/asaas.service", () => ({
  isAsaasConfigured: () => true,
  createAsaasCustomer: vi.fn(async () => ({ ok: true, customer: { id: "x" } })),
  createAsaasPayment: asaas.createAsaasPayment,
  getAsaasPixQrCode: vi.fn(async () => ({ ok: true, qr: { payload: "PIX", encodedImage: "b" } })),
  mapAsaasStatus: (s: string) => s,
  payAsaasPaymentWithCreditCard: vi.fn(async () => ({ ok: true, payment: { status: "CONFIRMED" } })),
  updateAsaasCustomer: vi.fn(async () => ({ ok: true })),
  updateAsaasPaymentBillingType: vi.fn(async () => ({ ok: true, payment: { invoiceUrl: "i" } })),
}));

import { prisma } from "@/lib/prisma";
import { hashToken, issueBootstrapToken, revokeCapabilitiesForResource } from "@/server/services/capability.service";
import { attachCapabilityToSession, GUEST_SESSION_COOKIE } from "@/server/services/guest-session.service";
import { GET as bootstrapGET } from "@/app/api/public/capability/bootstrap/route";
import { POST as claimPOST } from "@/app/api/public/capability/claim/route";
import { GET as saleTrackingGET } from "@/app/api/public/sale/[id]/route";
import { GET as reorderGET } from "@/app/api/public/reorder/[saleId]/route";
import { GET as payStatusGET } from "@/app/api/public/payments/[saleId]/status/route";
import { POST as initiatePOST } from "@/app/api/public/payments/initiate/route";

const PFX = "pay091-";
const ids = { customerB: "", saleB: "", saleLegacy: "", saleOrphan: "" };
let ipSeq = 0;
const nextIp = () => `198.51.100.${(ipSeq++ % 250) + 1}`;
const P = <T,>(v: T) => Promise.resolve(v);

type Opt = { cookie?: string; origin?: string; ip?: string; method?: string; body?: unknown };
function req(url: string, o: Opt = {}): Request {
  const h = new Headers({ "x-forwarded-for": o.ip ?? nextIp() });
  if (o.cookie) h.set("cookie", o.cookie);
  if (o.origin) h.set("origin", o.origin);
  if (o.body !== undefined) h.set("content-type", "application/json");
  return new Request(url, { method: o.method ?? "GET", headers: h, body: o.body !== undefined ? JSON.stringify(o.body) : undefined });
}
const cookieVal = (res: { cookies: { get: (n: string) => { value: string } | undefined } }) => res.cookies.get(GUEST_SESSION_COOKIE)?.value;

async function makeSessionCookie(rt: "SALE" | "ORDER_REQUEST", rid: string, opts: { scope?: string; capExpiresAt?: Date | null; revoked?: boolean } = {}): Promise<string> {
  const sessTok = "s_" + Math.random().toString(36).slice(2);
  const s = await prisma.guestSession.create({ data: { tokenHash: hashToken(sessTok), expiresAt: new Date(Date.now() + 3_600_000) }, select: { id: true } });
  await prisma.guestCapability.create({
    data: { resourceType: rt, resourceId: rid, tokenHash: hashToken("c_" + Math.random()), scope: opts.scope ?? "full", guestSessionId: s.id, expiresAt: opts.capExpiresAt ?? null, revokedAt: opts.revoked ? new Date() : null },
  });
  return `${GUEST_SESSION_COOKIE}=${sessTok}`;
}

async function clearDynamic() {
  await prisma.guestCapability.deleteMany({ where: { resourceId: { in: [ids.saleB, ids.saleLegacy, ids.saleOrphan] } } });
  await prisma.guestBootstrapToken.deleteMany({ where: { resourceId: { in: [ids.saleB, ids.saleLegacy, ids.saleOrphan] } } });
  await prisma.rateLimitHit.deleteMany({ where: { scope: "guest-cap-verify" } });
}

beforeAll(async () => {
  ids.saleB = ids.saleLegacy = ids.saleOrphan = "seed";
  await clearDynamic();
  await prisma.onlinePayment.deleteMany({ where: { asaasPaymentId: { startsWith: PFX } } });
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });

  const product = await prisma.product.create({ data: { name: `${PFX}Frango`, category: "EXTRAS" as never, salePrice: "59.90" }, select: { id: true } });
  const b = await prisma.customer.create({ data: { name: `${PFX}Vitima B`, phone: `${PFX}551490000040` }, select: { id: true } });
  ids.customerB = b.id;
  const mk = async (customerId: string | null) => (await prisma.sale.create({
    data: { status: "ABERTA", customerName: `${PFX}v`, customerId, totalRevenue: "59.90",
      items: { create: { productId: product.id, quantity: "1.0000", unitPrice: "59.90", unitCost: "20.00", totalPrice: "59.90", totalCost: "20.00" } } },
    select: { id: true } })).id;
  ids.saleB = await mk(b.id);
  ids.saleLegacy = await mk(b.id);       // legado COM dono (pode provar posse)
  ids.saleOrphan = await mk(null);       // legado SEM dono (não prova posse)
  await prisma.onlinePayment.create({ data: { saleId: ids.saleB, asaasPaymentId: `${PFX}pB`, asaasCustomerId: "x", customerId: b.id, billingType: "PIX", value: "59.90", status: "PENDING", invoiceUrl: "i", pixPayload: "PIX-B", dueDate: new Date(Date.now() + 86_400_000) } });
});
afterEach(async () => { authed.current = null; asaas.createAsaasPayment.mockClear(); await clearDynamic(); });
afterAll(async () => {
  await clearDynamic();
  await prisma.onlinePayment.deleteMany({ where: { asaasPaymentId: { startsWith: PFX } } });
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.$disconnect();
});

const ORIGIN = "https://casaroxa.com.br";

describe("PAY-09.1 · bootstrap token (link one-time)", () => {
  it("exchange: seta cookie de sessão, redireciona 303 pra URL limpa, capability funciona", async () => {
    const { token } = await issueBootstrapToken(prisma, "SALE", ids.saleB);
    const res = await bootstrapGET(req(`http://x/api/public/capability/bootstrap?t=${token}`));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain(`/pedido/${ids.saleB}`);
    expect(res.headers.get("location")).not.toContain("t="); // URL limpa
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const sess = cookieVal(res);
    expect(sess).toBeTruthy();
    // usa o cookie de sessão → acesso concedido
    const s = await payStatusGET(req("http://x", { cookie: `${GUEST_SESSION_COOKIE}=${sess}` }), { params: P({ saleId: ids.saleB }) });
    expect(s.status).toBe(200);
  });

  it("replay do bootstrap token → só 1 vence (segundo uso negado)", async () => {
    const { token } = await issueBootstrapToken(prisma, "SALE", ids.saleB);
    const r1 = await bootstrapGET(req(`http://x?t=${token}`));
    const r2 = await bootstrapGET(req(`http://x?t=${token}`));
    expect(r1.headers.get("location")).toContain(`/pedido/${ids.saleB}`);
    expect(r2.headers.get("location")).toBe(new URL("/", "http://x").toString()); // consumido → fail redirect
  });

  it("bootstrap expirado → negado", async () => {
    const tok = "bt_exp_" + Math.random();
    await prisma.guestBootstrapToken.create({ data: { tokenHash: hashToken(tok), resourceType: "SALE", resourceId: ids.saleB, expiresAt: new Date(Date.now() - 1000) } });
    const res = await bootstrapGET(req(`http://x?t=${tok}`));
    expect(res.headers.get("location")).toBe(new URL("/", "http://x").toString());
  });

  it("10 exchanges concorrentes do MESMO token → exatamente 1 emissão válida", async () => {
    const { token } = await issueBootstrapToken(prisma, "SALE", ids.saleB);
    const results = await Promise.all(Array.from({ length: 10 }, () => bootstrapGET(req(`http://x?t=${token}`))));
    const winners = results.filter((r) => (r.headers.get("location") ?? "").includes(`/pedido/${ids.saleB}`));
    expect(winners.length).toBe(1);
  });
});

describe("PAY-09.1 · CSRF (Origin/Referer)", () => {
  it("mutação cross-site com cookie da vítima → 403 e 0 Asaas", async () => {
    const cookie = await makeSessionCookie("SALE", ids.saleB, { scope: "full" });
    const res = await initiatePOST(req("http://x/api/public/payments/initiate", { method: "POST", cookie, origin: "https://site-atacante.com", body: { saleId: ids.saleB, billingType: "PIX" } }));
    expect(res.status).toBe(403);
    expect(asaas.createAsaasPayment).not.toHaveBeenCalled();
  });
  it("mutação same-origin com capability válida → autorizada", async () => {
    const cookie = await makeSessionCookie("SALE", ids.saleB, { scope: "payment" });
    const res = await initiatePOST(req("http://x", { method: "POST", cookie, origin: ORIGIN, body: { saleId: ids.saleB, billingType: "PIX" } }));
    expect(res.status).toBe(200);
  });
});

describe("PAY-09.1 · scopes (least privilege)", () => {
  it("capability READ: lê status, mas NÃO inicia pagamento nem reorder", async () => {
    const cookie = await makeSessionCookie("SALE", ids.saleB, { scope: "read" });
    expect((await payStatusGET(req("http://x", { cookie }), { params: P({ saleId: ids.saleB }) })).status).toBe(200);
    expect((await initiatePOST(req("http://x", { method: "POST", cookie, origin: ORIGIN, body: { saleId: ids.saleB, billingType: "PIX" } })).then((r) => r.status))).toBe(404);
    expect((await reorderGET(req("http://x", { cookie }), { params: P({ saleId: ids.saleB }) })).status).toBe(404);
  });
  it("capability PAYMENT: inicia pagamento, mas READ está implícito e reorder não", async () => {
    const cookie = await makeSessionCookie("SALE", ids.saleB, { scope: "payment" });
    expect((await payStatusGET(req("http://x", { cookie }), { params: P({ saleId: ids.saleB }) })).status).toBe(200);
    expect((await initiatePOST(req("http://x", { method: "POST", cookie, origin: ORIGIN, body: { saleId: ids.saleB, billingType: "PIX" } })).then((r) => r.status))).toBe(200);
    expect((await reorderGET(req("http://x", { cookie }), { params: P({ saleId: ids.saleB }) })).status).toBe(404);
  });
});

describe("PAY-09.1 · expiração / revogação", () => {
  it("cookie de capability EXPIRADA → negado", async () => {
    const cookie = await makeSessionCookie("SALE", ids.saleB, { capExpiresAt: new Date(Date.now() - 1000) });
    expect((await payStatusGET(req("http://x", { cookie }), { params: P({ saleId: ids.saleB }) })).status).toBe(404);
  });
  it("capability REVOGADA → negado", async () => {
    const cookie = await makeSessionCookie("SALE", ids.saleB, { revoked: true });
    expect((await payStatusGET(req("http://x", { cookie }), { params: P({ saleId: ids.saleB }) })).status).toBe(404);
  });
  it("revokeCapabilitiesForResource corta acesso ativo", async () => {
    const cookie = await makeSessionCookie("SALE", ids.saleB, { scope: "full" });
    expect((await payStatusGET(req("http://x", { cookie }), { params: P({ saleId: ids.saleB }) })).status).toBe(200);
    await revokeCapabilitiesForResource("SALE", ids.saleB);
    expect((await payStatusGET(req("http://x", { cookie }), { params: P({ saleId: ids.saleB }) })).status).toBe(404);
  });
});

describe("PAY-09.1 · E2E fluxo real (novo guest) × atacante", () => {
  it("guest dono: checkout → sessão → status/initiate/reorder/refresh funcionam; atacante negado", async () => {
    // Simula o wiring do route de checkout: capability recém-criada vinculada à
    // sessão guest do browser (sem cookie na 1a request → cria sessão).
    const cap = await prisma.guestCapability.create({ data: { resourceType: "SALE", resourceId: ids.saleB, tokenHash: hashToken("c_" + Math.random()), scope: "full" }, select: { id: true } });
    const { sessionToken } = await attachCapabilityToSession(req("http://x"), cap.id);
    const cookie = `${GUEST_SESSION_COOKIE}=${sessionToken}`;

    expect((await payStatusGET(req("http://x", { cookie }), { params: P({ saleId: ids.saleB }) })).status).toBe(200);
    expect((await initiatePOST(req("http://x", { method: "POST", cookie, origin: ORIGIN, body: { saleId: ids.saleB, billingType: "PIX" } })).then((r) => r.status))).toBe(200);
    expect((await reorderGET(req("http://x", { cookie }), { params: P({ saleId: ids.saleB }) })).status).toBe(200);
    // refresh (mesmo cookie) continua funcionando
    expect((await payStatusGET(req("http://x", { cookie }), { params: P({ saleId: ids.saleB }) })).status).toBe(200);

    // atacante conhece o resourceId mas não tem cookie → tudo negado
    expect((await payStatusGET(req("http://x"), { params: P({ saleId: ids.saleB }) })).status).toBe(404);
    expect((await reorderGET(req("http://x"), { params: P({ saleId: ids.saleB }) })).status).toBe(404);
    expect((await saleTrackingGET(req("http://x"), { params: P({ id: ids.saleB }) })).status).toBe(404);
    expect((await initiatePOST(req("http://x", { method: "POST", origin: ORIGIN, body: { saleId: ids.saleB, billingType: "PIX" } })).then((r) => r.status))).toBe(404);
  });
});

describe("PAY-09.1 · legado / prova de posse", () => {
  it("legacy saleId sozinho → 404; após claim do dono (sessão OTP) → acesso funciona", async () => {
    // saleId sozinho
    expect((await saleTrackingGET(req("http://x"), { params: P({ id: ids.saleLegacy }) })).status).toBe(404);
    // claim com sessão do dono
    authed.current = { id: ids.customerB };
    const c = await claimPOST(req("http://x", { method: "POST", origin: ORIGIN, body: { resourceType: "SALE", resourceId: ids.saleLegacy } }));
    expect(c.status).toBe(200);
    const sess = cookieVal(c);
    expect(sess).toBeTruthy();
    authed.current = null; // agora acessa como guest, via cookie de sessão
    expect((await saleTrackingGET(req("http://x", { cookie: `${GUEST_SESSION_COOKIE}=${sess}` }), { params: P({ id: ids.saleLegacy }) })).status).toBe(200);
  });

  it("legacy SEM dono (sem contato verificável) → claim negado, acesso permanece negado", async () => {
    authed.current = { id: ids.customerB }; // não é dono (o recurso não tem dono)
    const c = await claimPOST(req("http://x", { method: "POST", origin: ORIGIN, body: { resourceType: "SALE", resourceId: ids.saleOrphan } }));
    expect(c.status).toBe(404);
  });
});

describe("PAY-09.1 · não vazar existência (404 indistinguível)", () => {
  it("recurso inexistente e capability errada → mesmo 404/body", async () => {
    const a = await saleTrackingGET(req("http://x"), { params: P({ id: "id-que-nao-existe-xyz" }) });
    const b = await saleTrackingGET(req("http://x", { cookie: await makeSessionCookie("SALE", ids.saleLegacy) }), { params: P({ id: ids.saleB }) }); // cap de outro recurso
    expect(a.status).toBe(404);
    expect(b.status).toBe(404);
    expect(JSON.stringify(await a.json())).toBe(JSON.stringify(await b.json()));
  });
});
