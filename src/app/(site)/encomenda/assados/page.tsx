import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Clock, Package } from "lucide-react";
import { EncomendaClient } from "@/components/public/encomenda/EncomendaClient";
import { prisma } from "@/lib/prisma";
import { leadTimeMinimumText } from "@/domain/lead-time";
import { encomendaAssadosCatalog } from "@/domain/merchandising";
import { PRODUTOS_DE_MONTADOR } from "@/domain/montadores";
import { getPublicMenu, getSiteSettings } from "@/server/services/public-menu.service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Encomendar carnes e assados",
  description:
    "Escolha vários itens, a data e se prefere retirar ou receber. Ideal para almoço de família, aniversário e pedidos maiores.",
};

/**
 * FLUXO AVANÇADO de encomenda (RC3-A §7).
 *
 * É a página que antes morava em `/encomenda`; o componente é o MESMO
 * (`EncomendaClient`, nada copiado). Todas as capacidades continuam aqui: vários itens,
 * quantidade, data, PICKUP/DELIVERY/PONTO, CEP, endereço, nome, telefone, observações,
 * `submissionId` e o aviso de antecedência.
 *
 * O catálogo agora vem de `encomendaAssadosCatalog` (§8/§9): assados + acompanhamentos
 * da cozinha. Congelados/Empório/Casa & Churrasco ficam de fora porque o RC2 deu a eles
 * uma casa comercial só — o Empório —, e marmitas e combos prontos ficam de fora porque
 * têm montador guiado próprio no Hub.
 *
 * NOTA (§3): esta página NÃO tem cupom, e isso é proposital. O cupom estrutural do RC1
 * (P3) vive no `/checkout`; adicioná-lo aqui seria escopo novo, não preservação.
 */
export default async function EncomendaAssadosPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const pontoSlug = typeof sp.ponto === "string" ? sp.ponto : null;

  const [menu, settings, pickupPoints, settingsRow] = await Promise.all([
    getPublicMenu(),
    getSiteSettings(),
    prisma.pickupPoint.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, slug: true, name: true, schedule: true },
    }),
    prisma.settings.findUnique({ where: { id: 1 }, select: { orderLeadTimeHours: true } }),
  ]);

  const catalogo = encomendaAssadosCatalog(menu, PRODUTOS_DE_MONTADOR);
  const catalog = catalogo.itens.map((i) => ({
    kind: i.kind,
    id: i.id,
    name: i.name,
    description: i.description,
    imageUrl: i.imageUrl,
    priceCents: Math.round(i.price * 100),
    category: i.category,
  }));

  // Antecedência mínima global (admin configura em Settings)
  const leadHours = settingsRow?.orderLeadTimeHours ?? 48;

  return (
    <div className="space-y-6">
      <header className="space-y-3 rounded-xl border-2 border-roxa-200 bg-roxa-50/60 p-5">
        <Link
          href="/encomenda"
          className="inline-flex items-center gap-1 text-xs font-semibold text-roxa-700 hover:text-roxa-900"
        >
          <ArrowLeft className="h-3 w-3" aria-hidden />
          Outras formas de encomendar
        </Link>
        <div className="inline-flex items-center gap-1.5 rounded-full bg-roxa-700 px-3 py-0.5 text-xs font-bold uppercase tracking-wider text-white">
          <Package className="h-3 w-3" />
          Encomenda
        </div>
        <h1 className="font-serif text-2xl font-bold text-roxa-900">Carnes e assados</h1>
        <p className="text-sm text-slate-700">
          Escolha quantos itens quiser, a data e se prefere retirar ou receber em casa.
        </p>
        {leadTimeMinimumText(leadHours) && (
          <p className="inline-flex items-center gap-1 text-xs text-roxa-800">
            <Clock className="h-3 w-3" />
            Pedido com <strong>{leadTimeMinimumText(leadHours)}</strong> de antecedência.
          </p>
        )}
      </header>

      <EncomendaClient
        catalog={catalog}
        leadHours={leadHours}
        deliveryEnabled={settings.deliveryEnabled}
        pickupEnabled={settings.pickupEnabled}
        deliveryFee={settings.deliveryFee}
        pickupPoints={pickupPoints}
        defaultPointSlug={pontoSlug}
      />
    </div>
  );
}
