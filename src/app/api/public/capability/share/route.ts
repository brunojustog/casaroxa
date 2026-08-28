/**
 * POST /api/public/capability/share  { resourceType, resourceId }
 *
 * PAY-09.1 — o dono (prova de posse via sessão OTP OU capability na sessão guest)
 * gera um LINK de bootstrap para abrir o pedido em OUTRO dispositivo. Retorna um
 * BOOTSTRAP TOKEN (curto TTL, uso único) — nunca a capability permanente. É o
 * único token que pode viajar em link.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAuthedCustomer } from "@/server/services/customer-session.service";
import { assertSameOrigin, guestAccessDeniedStatus, requireSaleAccess, requireOrderRequestAccess } from "@/server/services/guest-access.service";
import { issueBootstrapToken, type CapabilityResourceType } from "@/server/services/capability.service";

const schema = z.object({ resourceType: z.enum(["SALE", "ORDER_REQUEST"]), resourceId: z.string().min(1) });

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Dados inválidos." }, { status: 400 });
  const { resourceType, resourceId } = parsed.data as { resourceType: CapabilityResourceType; resourceId: string };

  try {
    assertSameOrigin(req);
    // Só quem JÁ tem acesso (dono autenticado OU capability na sessão) pode gerar link.
    if (resourceType === "SALE") await requireSaleAccess(req, resourceId, "read");
    else await requireOrderRequestAccess(req, resourceId, "read");
  } catch (e) {
    return NextResponse.json({ ok: false, error: "Recurso não encontrado." }, { status: guestAccessDeniedStatus(e) });
  }

  const { token, expiresAt } = await issueBootstrapToken(prisma, resourceType, resourceId);
  return NextResponse.json({
    ok: true,
    bootstrapPath: `/api/public/capability/bootstrap?t=${encodeURIComponent(token)}`,
    expiresAt: expiresAt.toISOString(),
  });
}
