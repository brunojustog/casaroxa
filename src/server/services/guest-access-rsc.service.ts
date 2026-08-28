/**
 * PAY-09.2 — gate de autorização guest para SERVER COMPONENTS (páginas). As
 * páginas de tracking/comprovante/pagamento renderizavam o recurso lendo direto do
 * Prisma, contornando o gate da API. Aqui reusamos a MESMA política central
 * (`guest-access.service`) construindo uma Request sintética a partir do
 * `next/headers` (cookie de sessão guest + IP). Módulo separado porque importa
 * `next/headers` (só válido em RSC).
 */
import { cookies, headers } from "next/headers";
import { requireSaleAccess, requireOrderRequestAccess } from "@/server/services/guest-access.service";
import type { CapabilityAction } from "@/server/services/capability.service";

async function synthRequest(): Promise<Request> {
  const c = await cookies();
  const cookieHeader = c.getAll().map((x) => `${x.name}=${x.value}`).join("; ");
  const h = await headers();
  const init: Record<string, string> = {};
  if (cookieHeader) init.cookie = cookieHeader;
  const xff = h.get("x-forwarded-for");
  if (xff) init["x-forwarded-for"] = xff;
  return new Request("http://rsc.local", { headers: init });
}

export async function hasSaleAccessRSC(saleId: string, action: CapabilityAction = "read"): Promise<boolean> {
  try {
    await requireSaleAccess(await synthRequest(), saleId, action);
    return true;
  } catch {
    return false;
  }
}

export async function hasOrderRequestAccessRSC(orderRequestId: string, action: CapabilityAction = "read"): Promise<boolean> {
  try {
    await requireOrderRequestAccess(await synthRequest(), orderRequestId, action);
    return true;
  } catch {
    return false;
  }
}
