import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  getPublicSaleTracking,
} from "@/server/services/sales.service";
import { getSiteSettings } from "@/server/services/public-menu.service";
import { OrderTrackingClient } from "@/components/public/OrderTrackingClient";
import { hasSaleAccessRSC, shouldOfferLoginRSC } from "@/server/services/guest-access-rsc.service";
import { LegacyAccessPrompt } from "@/components/public/auth/LegacyAccessPrompt";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  // PAY-09.2: não revela nem o número do pedido sem capability válida.
  if (!(await hasSaleAccessRSC(id))) return { title: "Pedido não encontrado", robots: { index: false } };
  const sale = await getPublicSaleTracking(id);
  if (!sale) return { title: "Pedido não encontrado", robots: { index: false } };
  return {
    title: `Pedido #${sale.number}`,
    description: `Acompanhe o andamento do pedido #${sale.number}.`,
    robots: { index: false, follow: false }, // tracking é privado por natureza
  };
}

export default async function OrderTrackingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // PAY-09.2 (Opção A): guest sem sessão E sem capability → oferece login OTP de
  // recuperação (sem revelar existência). Dono autenticado/guest-com-capability
  // seguem pelo gate abaixo.
  if (await shouldOfferLoginRSC("SALE", id)) {
    return <LegacyAccessPrompt kind="pedido" returnTo={`/pedido/${id}`} />;
  }
  // Gate central (dono autenticado OU capability). Terceiro/inexistente → 404.
  if (!(await hasSaleAccessRSC(id))) notFound();
  const [sale, settings] = await Promise.all([
    getPublicSaleTracking(id),
    getSiteSettings(),
  ]);
  if (!sale) notFound();

  return (
    <OrderTrackingClient
      saleId={id}
      whatsappNumber={settings.whatsappNumber}
      initialData={{
        id: sale.id,
        number: sale.number,
        occurredAt: sale.occurredAt.toISOString(),
        status: sale.status,
        progress: sale.progress,
        progressUpdatedAt: sale.progressUpdatedAt?.toISOString() ?? null,
        progressEstimateMinutes: sale.progressEstimateMinutes,
        total: Number(sale.totalRevenue),
        cancelledAt: sale.cancelledAt?.toISOString() ?? null,
        cancelReason: sale.cancelReason,
        items: sale.items.map((it) => ({
          id: it.id,
          name: it.product?.name ?? it.combo?.name ?? "—",
          quantity: Number(it.quantity),
          unitPrice: Number(it.unitPrice),
          totalPrice: Number(it.totalPrice),
        })),
      }}
    />
  );
}
