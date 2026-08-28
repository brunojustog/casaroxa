import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";

/**
 * PAY-09 — capability authorization (CORREÇÃO, staging).
 *
 * `resourceId` NUNCA autoriza. Guest só acessa/age com uma capability válida
 * (token opaco 256-bit, hash SHA-256, vinculado ao recurso, com expiração/
 * revogação). Política central: `dono autenticado OU capability válida` — sem
 * ramo onde guest sem capability autoriza. Falha = 404 indistinguível.
 *
 * Importa os handlers REAIS (Asaas + cookie mockados; capability/guest-access
 * REAIS contra Postgres staging).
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

const asaas = vi.hoisted(() => ({
  createAsaasPayment: vi.fn(async () => ({ ok: true, payment: { id: "asaaspay_new", invoiceUrl: "http://inv", status: "PENDING" } })),
  updateAsaasPaymentBillingType: vi.fn(async () => ({ ok: true, payment: { invoiceUrl: "http://inv" } })),
  getAsaasPixQrCode: vi.fn(async () => ({ ok: true, qr: { payload: "PIX", encodedImage: "b64" } })),
}));
vi.mock("@/server/services/asaas.service", () => ({
  isAsaasConfigured: () => true,
  createAsaasCustomer: vi.fn(async () => ({ ok: true, customer: { id: "x" } })),
  createAsaasPayment: asaas.createAsaasPayment,
  getAsaasPixQrCode: asaas.getAsaasPixQrCode,
  mapAsaasStatus: (s: string) => s,
  payAsaasPaymentWithCreditCard: vi.fn(async () => ({ ok: true, payment: { status: "CONFIRMED" } })),
  updateAsaasCustomer: vi.fn(async () => ({ ok: true })),
  updateAsaasPaymentBillingType: asaas.updateAsaasPaymentBillingType,
}));

import { prisma } from "@/lib/prisma";
import { issueCapability, hashToken, revokeCapabilitiesForResource } from "@/server/services/capability.service";
import { GET as saleTrackingGET } from "@/app/api/public/sale/[id]/route";
import { GET as reorderGET } from "@/app/api/public/reorder/[saleId]/route";
import { GET as payStatusBySaleGET } from "@/app/api/public/payments/[saleId]/status/route";
import { GET as payStatusByIdGET } from "@/app/api/public/payments/by-id/[paymentId]/status/route";
import { GET as orderReqStatusGET } from "@/app/api/public/order-request/[id]/payment-status/route";
import { POST as initiatePOST } from "@/app/api/public/payments/initiate/route";
import { POST as claimPOST } from "@/app/api/public/capability/claim/route";

const PFX = "pay09-";
const ids = { customerB: "", customerC: "", saleB: "", saleA: "", paymentB: "", orderReqB: "" };
let ipSeq = 0;
const nextIp = () => `203.0.113.${(ipSeq++ % 250) + 1}`;

async function clearCaps() {
  await prisma.guestCapability.deleteMany({ where: { resourceId: { in: [ids.saleB, ids.saleA, ids.orderReqB] } } });
  await prisma.guestBootstrapToken.deleteMany({ where: { resourceId: { in: [ids.saleB, ids.saleA, ids.orderReqB] } } });
  await prisma.rateLimitHit.deleteMany({ where: { scope: "guest-cap-verify" } });
}
async function clearFixtures() {
  await prisma.guestCapability.deleteMany({ where: { resourceId: { in: [ids.saleB, ids.saleA, ids.orderReqB] } } });
  await prisma.guestBootstrapToken.deleteMany({ where: { resourceId: { in: [ids.saleB, ids.saleA, ids.orderReqB] } } });
  await prisma.onlinePayment.deleteMany({ where: { asaasPaymentId: { startsWith: PFX } } });
  await prisma.saleItem.deleteMany({ where: { sale: { customerName: { startsWith: PFX } } } });
  await prisma.sale.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.orderRequest.deleteMany({ where: { customerName: { startsWith: PFX } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.customer.deleteMany({ where: { name: { startsWith: PFX } } });
  await prisma.rateLimitHit.deleteMany({ where: { scope: "guest-cap-verify" } });
}

type Opt = { bearer?: string; cookie?: string; ip?: string; method?: string; body?: unknown };
function makeReq(url: string, o: Opt = {}): Request {
  const h = new Headers();
  h.set("x-forwarded-for", o.ip ?? nextIp());
  if (o.bearer) h.set("authorization", `Bearer ${o.bearer}`);
  if (o.cookie) h.set("cookie", o.cookie);
  if (o.body !== undefined) h.set("content-type", "application/json");
  return new Request(url, { method: o.method ?? "GET", headers: h, body: o.body !== undefined ? JSON.stringify(o.body) : undefined });
}
const P = <T,>(v: T) => Promise.resolve(v);

beforeAll(async () => {
  ids.saleB = "seed"; ids.saleA = "seed"; ids.orderReqB = "seed"; // evita where vazio no primeiro clear
  await clearFixtures();
  const product = await prisma.product.create({ data: { name: `${PFX}Frango`, category: "EXTRAS" as never, salePrice: "59.90" }, select: { id: true } });
  const b = await prisma.customer.create({ data: { name: `${PFX}Vitima B`, phone: `${PFX}5514900000030`, cpfCnpj: "39053344705" }, select: { id: true } });
  const c = await prisma.customer.create({ data: { name: `${PFX}Estranho C`, phone: `${PFX}5514900000031` }, select: { id: true } });
  ids.customerB = b.id; ids.customerC = c.id;
  const mkSale = async () => (await prisma.sale.create({
    data: { status: "ABERTA", customerName: `${PFX}Vitima B`, customerId: b.id, totalRevenue: "59.90",
      items: { create: { productId: product.id, quantity: "1.0000", unitPrice: "59.90", unitCost: "20.00", totalPrice: "59.90", totalCost: "20.00" } } },
    select: { id: true } })).id;
  ids.saleB = await mkSale();
  ids.saleA = await mkSale();
  const pay = await prisma.onlinePayment.create({
    data: { saleId: ids.saleB, asaasPaymentId: `${PFX}pay_B`, asaasCustomerId: "x", customerId: b.id, billingType: "PIX", value: "59.90", status: "PENDING", invoiceUrl: "http://inv/B", pixPayload: "PIX-B", dueDate: new Date(Date.now() + 86_400_000) },
    select: { id: true } });
  ids.paymentB = pay.id;
  const or = await prisma.orderRequest.create({
    data: { customerName: `${PFX}Vitima B`, customerPhone: `${PFX}5514900000030`, customerId: b.id, requestedFor: new Date(Date.now() + 3 * 86_400_000), depositRequiredCents: 3000 },
    select: { id: true } });
  ids.orderReqB = or.id;
});
afterEach(async () => { authed.current = null; asaas.createAsaasPayment.mockClear(); asaas.updateAsaasPaymentBillingType.mockClear(); await clearCaps(); });
afterAll(async () => { await clearFixtures(); await prisma.$disconnect(); });

const capFor = (rt: "SALE" | "ORDER_REQUEST", id: string) => issueCapability(prisma, rt, id).then((r) => r.token);
async function sessionCookieFor(rt: "SALE" | "ORDER_REQUEST", id: string, scope = "full"): Promise<string> {
  const sessTok = "s_" + Math.random().toString(36).slice(2);
  const s = await prisma.guestSession.create({ data: { tokenHash: hashToken(sessTok), expiresAt: new Date(Date.now() + 3_600_000) }, select: { id: true } });
  await prisma.guestCapability.create({ data: { resourceType: rt, resourceId: id, tokenHash: hashToken("c_" + Math.random()), scope, guestSessionId: s.id } });
  return `casaroxa_guest=${sessTok}`;
}

// ===================== NEGADO sem capability (antes reds; agora verdes) =====================
describe("PAY-09 · sem capability, resourceId sozinho NÃO autoriza", () => {
  it("1) sale/[id] sem capability → 404", async () => {
    const res = await saleTrackingGET(makeReq("http://x"), { params: P({ id: ids.saleB }) });
    expect(res.status).toBe(404);
  });
  it("2/11) payments/[saleId]/status sem capability → 404", async () => {
    const res = await payStatusBySaleGET(makeReq("http://x"), { params: P({ saleId: ids.saleB }) });
    expect(res.status).toBe(404);
  });
  it("payments/by-id/[paymentId]/status sem capability → 404", async () => {
    const res = await payStatusByIdGET(makeReq("http://x"), { params: P({ paymentId: ids.paymentB }) });
    expect(res.status).toBe(404);
  });
  it("order-request/[id]/payment-status sem capability → 404", async () => {
    const res = await orderReqStatusGET(makeReq("http://x"), { params: P({ id: ids.orderReqB }) });
    expect(res.status).toBe(404);
  });
  it("12) reorder/[saleId] sem capability → 404", async () => {
    const res = await reorderGET(makeReq("http://x"), { params: P({ saleId: ids.saleB }) });
    expect(res.status).toBe(404);
  });
  it("10) initiate sem capability → 404 e ZERO chamadas Asaas", async () => {
    const res = await initiatePOST(makeReq("http://x", { method: "POST", body: { saleId: ids.saleB, billingType: "PIX" } }));
    expect(res.status).toBe(404);
    expect(asaas.createAsaasPayment).not.toHaveBeenCalled();
    expect(asaas.updateAsaasPaymentBillingType).not.toHaveBeenCalled();
  });
});

// ===================== capability inválida =====================
describe("PAY-09 · capability inválida negada", () => {
  it("1) resourceId sozinho (sem token) → negado", async () => {
    expect((await saleTrackingGET(makeReq("http://x"), { params: P({ id: ids.saleB }) })).status).toBe(404);
  });
  it("2) token aleatório errado → negado", async () => {
    const res = await saleTrackingGET(makeReq("http://x", { bearer: "token-aleatorio-invalido" }), { params: P({ id: ids.saleB }) });
    expect(res.status).toBe(404);
  });
  it("3) capability de Sale A apresentada em Sale B → negado", async () => {
    const tokA = await capFor("SALE", ids.saleA);
    const res = await saleTrackingGET(makeReq("http://x", { bearer: tokA }), { params: P({ id: ids.saleB }) });
    expect(res.status).toBe(404);
  });
  it("4) capability adulterada → negado", async () => {
    const tok = await capFor("SALE", ids.saleB);
    const tampered = tok.slice(0, -2) + (tok.endsWith("A") ? "B" : "A");
    const res = await saleTrackingGET(makeReq("http://x", { bearer: tampered }), { params: P({ id: ids.saleB }) });
    expect(res.status).toBe(404);
  });
  it("5) capability expirada → negado", async () => {
    const token = "tok-expirado-" + Math.random().toString(36).slice(2);
    await prisma.guestCapability.create({ data: { resourceType: "SALE", resourceId: ids.saleB, tokenHash: hashToken(token), expiresAt: new Date(Date.now() - 1000) } });
    const res = await saleTrackingGET(makeReq("http://x", { bearer: token }), { params: P({ id: ids.saleB }) });
    expect(res.status).toBe(404);
  });
  it("6) capability revogada → negado", async () => {
    const tok = await capFor("SALE", ids.saleB);
    await revokeCapabilitiesForResource("SALE", ids.saleB);
    const res = await saleTrackingGET(makeReq("http://x", { bearer: tok }), { params: P({ id: ids.saleB }) });
    expect(res.status).toBe(404);
  });
});

// ===================== concessões legítimas =====================
describe("PAY-09 · acesso legítimo", () => {
  it("7) dono autenticado (sem capability) → funciona", async () => {
    authed.current = { id: ids.customerB };
    const res = await saleTrackingGET(makeReq("http://x"), { params: P({ id: ids.saleB }) });
    expect(res.status).toBe(200);
  });
  it("8) autenticado NÃO-dono sem capability → negado", async () => {
    authed.current = { id: ids.customerC };
    const res = await saleTrackingGET(makeReq("http://x"), { params: P({ id: ids.saleB }) });
    expect(res.status).toBe(404);
  });
  it("9) guest com capability correta (Bearer) → permitido", async () => {
    const tok = await capFor("SALE", ids.saleB);
    const res = await saleTrackingGET(makeReq("http://x", { bearer: tok }), { params: P({ id: ids.saleB }) });
    expect(res.status).toBe(200);
  });
  it("9b) guest com capability correta (Cookie de sessão) → permitido", async () => {
    const cookie = await sessionCookieFor("SALE", ids.saleB, "full");
    const res = await reorderGET(makeReq("http://x", { cookie }), { params: P({ saleId: ids.saleB }) });
    expect(res.status).toBe(200);
  });
});

// ===================== legado / bootstrap =====================
describe("PAY-09 · legado / bootstrap por prova de posse", () => {
  it("13) legacy saleId sozinho (sem capability emitida) → negado", async () => {
    // saleA não teve capability emitida neste teste; guest só com id → negado
    const res = await saleTrackingGET(makeReq("http://x"), { params: P({ id: ids.saleA }) });
    expect(res.status).toBe(404);
  });
  it("14) legacy após prova de posse (sessão do dono) → claim emite capability", async () => {
    const before = await prisma.guestCapability.count({ where: { resourceId: ids.saleB } });
    authed.current = { id: ids.customerB }; // dono (sessão via OTP)
    const res = await claimPOST(makeReq("http://x", { method: "POST", body: { resourceType: "SALE", resourceId: ids.saleB } }));
    expect(res.status).toBe(200);
    const after = await prisma.guestCapability.count({ where: { resourceId: ids.saleB } });
    expect(after).toBe(before + 1);
  });
  it("14b) claim SEM sessão → negado (não existe saleId→token)", async () => {
    authed.current = null;
    const res = await claimPOST(makeReq("http://x", { method: "POST", body: { resourceType: "SALE", resourceId: ids.saleB } }));
    expect(res.status).toBe(404);
  });
  it("14c) claim com sessão de NÃO-dono → negado", async () => {
    authed.current = { id: ids.customerC };
    const res = await claimPOST(makeReq("http://x", { method: "POST", body: { resourceType: "SALE", resourceId: ids.saleB } }));
    expect(res.status).toBe(404);
  });
});

// ===================== persistência / não-vazamento =====================
describe("PAY-09 · token nunca em claro / não vaza", () => {
  it("15) capability persistida SÓ como hash (nunca plaintext)", async () => {
    const tok = await capFor("SALE", ids.saleB);
    const rows = await prisma.guestCapability.findMany({ where: { resourceId: ids.saleB }, select: { tokenHash: true } });
    expect(rows.some((r) => r.tokenHash === tok), "token em claro NÃO pode estar no banco").toBe(false);
    expect(rows.some((r) => r.tokenHash === hashToken(tok)), "hash do token deve estar").toBe(true);
  });
  it("16) resposta autorizada NÃO devolve a capability", async () => {
    const tok = await capFor("SALE", ids.saleB);
    const res = await saleTrackingGET(makeReq("http://x", { bearer: tok }), { params: P({ id: ids.saleB }) });
    const blob = JSON.stringify(await res.json());
    expect(blob.includes(tok)).toBe(false);
    expect(blob.includes(hashToken(tok))).toBe(false);
  });
  it("PII minimizada mantida (PAY-04) mesmo com acesso concedido", async () => {
    const tok = await capFor("SALE", ids.saleB);
    const res = await saleTrackingGET(makeReq("http://x", { bearer: tok }), { params: P({ id: ids.saleB }) });
    const blob = JSON.stringify(await res.json());
    expect(blob).not.toContain("Vitima B");
    expect(blob).not.toContain("5514900000030");
    expect(blob).not.toContain("39053344705");
  });
});

// ===================== idempotência + rate-limit =====================
describe("PAY-09 · invariantes de escrita + anti-abuso", () => {
  it("17) 2 initiate concorrentes com a MESMA capability → sem cobrança duplicada", async () => {
    const tok = await capFor("SALE", ids.saleB);
    const ip = nextIp();
    const [r1, r2] = await Promise.all([
      initiatePOST(makeReq("http://x", { method: "POST", ip, body: { saleId: ids.saleB, billingType: "PIX" } })),
      initiatePOST(makeReq("http://x", { method: "POST", ip, body: { saleId: ids.saleB, billingType: "PIX" }, bearer: tok })),
    ]);
    // pelo menos o autorizado passa; nenhuma cobrança nova é criada (retorna a PENDENTE existente)
    const b1 = await r1.json(); const b2 = await r2.json();
    void b1; void b2;
    const count = await prisma.onlinePayment.count({ where: { saleId: ids.saleB } });
    expect(count, "continua 1 cobrança (idempotente)").toBe(1);
    expect(asaas.createAsaasPayment, "não cria cobrança nova no Asaas").not.toHaveBeenCalled();
    // o request com capability é autorizado (200)
    expect([r1.status, r2.status]).toContain(200);
  });

  it("18) burst de tokens inválidos → 429 no IP do atacante; dono NÃO é bloqueado", async () => {
    const attackerIp = nextIp();
    let got429 = false;
    for (let i = 0; i < 40; i++) {
      const res = await saleTrackingGET(makeReq("http://x", { ip: attackerIp, bearer: `lixo-${i}` }), { params: P({ id: ids.saleB }) });
      if (res.status === 429) { got429 = true; break; }
    }
    expect(got429, "IP do atacante é rate-limited").toBe(true);
    // Dono autenticado (outro caminho, não passa pelo branch de inválido) segue OK
    authed.current = { id: ids.customerB };
    const owner = await saleTrackingGET(makeReq("http://x", { ip: nextIp() }), { params: P({ id: ids.saleB }) });
    expect(owner.status, "dono não é bloqueado pelo rate-limit de tentativas inválidas").toBe(200);
  });
});
