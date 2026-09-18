import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { publicItemPath } from "@/domain/public-urls";
import { MenuItemDetail } from "@/components/public/MenuItemDetail";
import { listOpenSupplyTrips } from "@/server/services/supply-trip.service";
import {
  getPublicMenuItem,
  getSiteSettings,
} from "@/server/services/public-menu.service";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const [item, settings] = await Promise.all([
    getPublicMenuItem("PRODUTO", id),
    getSiteSettings(),
  ]);
  if (!item) return { title: "Produto não encontrado" };
  // P5/RC2 §29: URL canônica é sempre a do SLUG (o id continua acessível e
  // aponta pra cá) — sitemap, feeds e cards passam a falar a mesma língua.
  const canonical = publicItemPath(item);
  const ogImage = item.imageUrl ?? "/logo.png";
  return {
    title: item.name,
    alternates: { canonical },
    description:
      item.description ??
      item.ingredientsPublic ??
      `${item.name} no cardápio da ${settings.businessName}.`,
    openGraph: {
      title: `${item.name} · ${settings.businessName}`,
      description:
        item.description ??
        item.ingredientsPublic ??
        settings.siteSlogan ??
        item.name,
      images: [{ url: ogImage, alt: item.name }],
      type: "website",
    },
    twitter: { images: [ogImage] },
  };
}

export default async function ProdutoDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // Uma URL de item sob encomenda pode ser aberta direto (busca, link antigo) mesmo
  // quando ele não está na vitrine. O CTA precisa refletir a realidade de HOJE: sem
  // viagem de compra aberta, Minas não tem como ser encomendado (RC3-A.1 §8).
  const [item, viagens] = await Promise.all([
    getPublicMenuItem("PRODUTO", id),
    listOpenSupplyTrips(1),
  ]);
  if (!item) notFound();
  return <MenuItemDetail item={item} viagemAberta={viagens.length > 0} />;
}
