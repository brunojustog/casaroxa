/**
 * POST /api/public/capability/claim  { resourceType, resourceId }
 *
 * PAY-09.1 — bootstrap LEGADO / prova de posse. NÃO existe endpoint que troque
 * `saleId` por token. Para obter acesso a um recurso legado (sem capability), o
 * cliente prova posse via SESSÃO de cliente legítima (derivada de OTP). Se a
 * sessão é do dono, emitimos uma capability vinculada à sessão guest e setamos o
 * cookie. Caso contrário, 404 indistinguível.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAuthedCustomer } from "@/server/services/customer-session.service";
import { assertSameOrigin, guestAccessDeniedStatus } from "@/server/services/guest-access.service";
import { establishAccess, GUEST_SESSION_COOKIE, guestSessionCookieOptions } from "@/server/services/guest-session.service";
import type { CapabilityResourceType } from "@/server/services/capability.service";

const schema = z.object({ resourceType: z.enum(["SALE", "ORDER_REQUEST"]), resourceId: z.string().min(1) });

async function ownerOf(rt: CapabilityResourceType, id: string): Promise<string | null> {
  if (rt === "SALE") return (await prisma.sale.findUnique({ where: { id }, select: { customerId: true } }))?.customerId ?? null;
  return (await prisma.orderRequest.findUnique({ where: { id }, select: { customerId: true } }))?.customerId ?? null;
}

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Dados inválidos." }, { status: 400 });
  const { resourceType, resourceId } = parsed.data;
  const notFound = () => NextResponse.json({ ok: false, error: "Recurso não encontrado." }, { status: 404 });

  try {
    assertSameOrigin(req);
  } catch (e) {
    return NextResponse.json({ ok: false, error: "Origem não permitida." }, { status: guestAccessDeniedStatus(e) });
  }

  // Prova de posse: sessão de cliente (OTP) que É o dono do recurso.
  const me = await getAuthedCustomer();
  if (!me) return notFound();
  const owner = await ownerOf(resourceType, resourceId);
  if (!owner || owner !== me.id) return notFound();

  const { sessionToken } = await establishAccess(req, resourceType, resourceId);
  const res = NextResponse.json({ ok: true });
  if (sessionToken) res.cookies.set(GUEST_SESSION_COOKIE, sessionToken, guestSessionCookieOptions());
  return res;
}
