import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { ArrowRight, Clock, MapPin, MessageCircle, ChefHat, CalendarClock, Flame, UtensilsCrossed } from "lucide-react";
import {
  getEmporioMenu, getPublicMenu, getSiteSettings, listGoogleReviews,
  getPublicCommerceContext, type PublicCommerceContext,
} from "@/server/services/public-menu.service";
import { getActiveSalesEvent } from "@/server/services/sales-event.service";
import { listOpenRaffles } from "@/server/services/raffle.service";
import { FAMILY_OF_CATEGORY, type CommercialFamily } from "@/domain/public-commerce";
import { whatsappLink } from "@/lib/whatsapp";
import { GoogleReviewsCarousel } from "@/components/public/GoogleReviewsCarousel";
import { RaffleHomeBanner } from "@/components/public/RaffleHomeBanner";

export const dynamic = "force-dynamic";

/**
 * Home contextual (Fase C, validada em browser na E-B) portada para o RC E-B (doc 111).
 * Diferença deliberada vs a branch UX: os CTAs do builder (/monte-seu-combo, Fase D) NÃO existem nesta release —
 * apontam para rotas que já estão em produção (/cardapio?familia=ASSADOS e /encomenda).
 */
export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSiteSettings();
  const ogImage = settings.heroPromoImageUrl ?? "/logo.png";
  return {
    title: { absolute: settings.businessName },
    description: settings.siteSlogan ?? "Frangos assados, costelas e suínos. Sabor de domingo feito em família.",
    openGraph: { title: settings.businessName, description: settings.siteSlogan ?? "Sabor de domingo feito em família.", images: [{ url: ogImage, alt: settings.businessName }] },
    twitter: { images: [ogImage] },
  };
}

const FAMILY_META: Record<CommercialFamily, { label: string; description: string; href: string }> = {
  ASSADOS: { label: "Assados & Combos", description: "Frango, costela e acompanhamentos", href: "/cardapio?familia=ASSADOS" },
  CONGELADOS: { label: "Congelados", description: "Prontos para assar ou fritar", href: "/cardapio?familia=CONGELADOS" },
  EMPORIO: { label: "Empório", description: "Sabores selecionados para sua casa", href: "/emporio" },
  CASA_CHURRASCO: { label: "Casa & Churrasco", description: "Panelas de ferro, utensílios e acessórios", href: "/cardapio?familia=CASA_CHURRASCO" },
};

export default async function HomePage() {
  const [menu, settings, emporio, googleReviews, openRaffles] = await Promise.all([
    getPublicMenu(), getSiteSettings(), getEmporioMenu(), listGoogleReviews(), listOpenRaffles(),
  ]);
  // Contexto e pré-venda são best-effort: falha NÃO derruba a Home.
  const ctx: PublicCommerceContext | null = await getPublicCommerceContext().catch(() => null);
  const preSale = await getActiveSalesEvent().catch(() => null);
  const activeRaffle = openRaffles[0] ?? null;
  const wa = whatsappLink(settings.whatsappNumber, "Olá! Vim pelo site e quero fazer um pedido.");

  // Famílias (4) derivadas ESTRUTURALMENTE do catálogo (nunca por nome). Card só com produto público válido.
  const assadosCats = menu.filter((c) => FAMILY_OF_CATEGORY[String(c.category)] === "ASSADOS");
  const cover = (cats: typeof menu) => cats.find((c) => c.coverImageUrl)?.coverImageUrl ?? cats.flatMap((c) => c.items).find((i) => i.imageUrl)?.imageUrl ?? null;
  const congeladosCat = menu.find((c) => c.category === "CONGELADOS");
  const casaCat = menu.find((c) => c.category === "CASA_CHURRASCO");
  const counts: Record<CommercialFamily, number> = {
    ASSADOS: assadosCats.reduce((a, c) => a + c.items.length, 0),
    CONGELADOS: congeladosCat?.items.length ?? 0,
    EMPORIO: emporio.length,
    CASA_CHURRASCO: casaCat?.items.length ?? 0,
  };
  const covers: Record<CommercialFamily, string | null> = {
    ASSADOS: cover(assadosCats), CONGELADOS: congeladosCat?.coverImageUrl ?? congeladosCat?.items.find((i) => i.imageUrl)?.imageUrl ?? null,
    EMPORIO: emporio.find((i) => i.imageUrl)?.imageUrl ?? null,
    CASA_CHURRASCO: casaCat?.coverImageUrl ?? casaCat?.items.find((i) => i.imageUrl)?.imageUrl ?? null,
  };
  const primary = ctx?.primaryFamily ?? "ASSADOS";
  // ordem: família primária primeiro (prioridade contextual da Fase C); só famílias com itens. CC nunca é hero automático.
  const familyOrder: CommercialFamily[] = (primary === "CONGELADOS"
    ? (["CONGELADOS", "ASSADOS", "EMPORIO", "CASA_CHURRASCO"] as CommercialFamily[])
    : (["ASSADOS", "CONGELADOS", "EMPORIO", "CASA_CHURRASCO"] as CommercialFamily[])).filter((f) => counts[f] > 0);

  const roastsPrimary = ctx == null || ctx.primaryFamily === "ASSADOS";

  return (
    <div className="space-y-12">
      {/* HERO CONTEXTUAL */}
      <section className="relative overflow-hidden rounded-3xl border border-roxa-100 bg-gradient-to-br from-roxa-50 via-white to-roxa-100/50 px-6 py-10 md:px-12 md:py-14">
        <div className="grid gap-8 md:grid-cols-2 md:items-center">
          <div className="space-y-4">
            <KitchenChip ctx={ctx} hoursSummary={settings.kitchenHoursSummary ?? settings.openingHours ?? null} />
            <h1 className="font-serif text-3xl font-bold leading-tight text-roxa-900 md:text-5xl">
              {roastsPrimary ? "Assados fresquinhos na Casa Roxa" : "Praticidade pra sua semana"}
            </h1>
            <p className="text-base text-roxa-700 md:text-lg">
              {ctx == null ? (settings.siteSlogan ?? "Sabor de domingo feito em família.")
                : ctx.operationalState === "ABERTA" ? "Frango, costela e combos prontos hoje — escolha o seu do jeito que gosta."
                : ctx.operationalState === "PAUSADA" ? (ctx.pausedMessage ?? "Pedidos de hoje pausados no momento — mas você já pode encomendar para outro dia.")
                : `Hoje a cozinha está fechada${ctx.nextKitchenDateLabel ? `, voltamos ${ctx.nextKitchenDateLabel}` : ""}. Enquanto isso: congelados, empório e encomendas.`}
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              {roastsPrimary ? (
                <>
                  <PrimaryCta href="/cardapio?familia=ASSADOS">Ver assados & combos</PrimaryCta>
                  <SecondaryCta href="/encomenda">Encomendar</SecondaryCta>
                </>
              ) : (
                <>
                  {counts.CONGELADOS > 0 && <PrimaryCta href="/cardapio?familia=CONGELADOS">Ver congelados</PrimaryCta>}
                  <SecondaryCta href="/encomenda">Encomendar assados</SecondaryCta>
                </>
              )}
              {wa && (
                <a href={wa} target="_blank" rel="noopener noreferrer" data-umami-event="clique-whatsapp" data-umami-event-origem="home-hero"
                  className="inline-flex items-center gap-2 rounded-md border border-green-600 bg-white px-5 py-3 text-sm font-semibold text-green-700 transition hover:bg-green-50">
                  <MessageCircle className="h-4 w-4" /> WhatsApp
                </a>
              )}
            </div>
          </div>
          <div className="flex items-center justify-center"><HeroSidePanel settings={settings} /></div>
        </div>
      </section>

      {/* Pré-venda contextual (só se houver SalesEvent OPEN agora) */}
      {preSale && (
        <Link href="/pre-venda" className="flex flex-wrap items-center gap-3 rounded-2xl border border-roxa-200 bg-roxa-700 px-5 py-4 text-white shadow-sm transition hover:bg-roxa-800">
          <CalendarClock className="h-5 w-5 shrink-0" />
          <span className="font-semibold">Encomendas abertas: {preSale.name}</span>
          <span className="text-roxa-100">Reserve o seu — vagas limitadas.</span>
          <ArrowRight className="ml-auto h-4 w-4" />
        </Link>
      )}

      {activeRaffle && <RaffleHomeBanner raffle={activeRaffle} />}

      {/* FAMÍLIAS (o "totem" — poucas decisões, imagem grande, família evidente) */}
      {familyOrder.length > 0 && (
        <section className="space-y-4">
          <h2 className="font-serif text-2xl font-bold text-roxa-900 md:text-3xl">O que você procura hoje?</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {familyOrder.map((f, i) => (
              <FamilyCard key={f} family={f} count={counts[f]} cover={covers[f]} highlight={i === 0} />
            ))}
          </div>
        </section>
      )}

      {/* Encomenda futura — contextual */}
      <section className="rounded-2xl border border-sky-200 bg-gradient-to-br from-sky-50 to-white px-6 py-6 md:px-10">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="font-serif text-xl font-bold text-roxa-900 md:text-2xl">
              {roastsPrimary ? "Quer para outro dia?" : "Peça seu assado para o fim de semana"}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {ctx?.nextKitchenDateLabel ? `Encomende com antecedência — próximo dia de cozinha: ${ctx.nextKitchenDateLabel}.` : "Encomende com antecedência e retire no dia que combinar melhor pra você."}
            </p>
          </div>
          <Link href="/encomenda" className="inline-flex shrink-0 items-center gap-2 rounded-md bg-roxa-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-roxa-800">
            <Flame className="h-4 w-4" /> Encomendar
          </Link>
        </div>
      </section>

      <GoogleReviewsCarousel reviews={googleReviews} />

      {/* Info prática (slim) */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <InfoCard icon={<MapPin className="h-5 w-5 text-roxa-700" />} title="Onde encontrar" lines={[settings.address, settings.addressNeighborhood].filter(Boolean) as string[]} fallback="Endereço em breve" />
        <InfoCard icon={<Clock className="h-5 w-5 text-roxa-700" />} title="Horário da cozinha" lines={settings.kitchenHoursSummary ? [settings.kitchenHoursSummary] : settings.openingHours ? [settings.openingHours] : []} fallback="Aos finais de semana" />
        <InfoCard icon={<UtensilsCrossed className="h-5 w-5 text-roxa-700" />} title="Como pedir" lines={[settings.pickupEnabled ? "Retirada no local" : null, settings.deliveryEnabled ? "Delivery na região" : null].filter(Boolean) as string[]} fallback="Pelo WhatsApp ou no balcão" />
      </section>
    </div>
  );
}

function KitchenChip({ ctx, hoursSummary }: { ctx: PublicCommerceContext | null; hoursSummary: string | null }) {
  if (ctx == null) {
    return <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600"><ChefHat className="h-3.5 w-3.5" /> Cardápio Casa Roxa</div>;
  }
  const map = {
    ABERTA: { cls: "bg-emerald-100 text-emerald-800", label: "Cozinha aberta hoje" },
    PAUSADA: { cls: "bg-amber-100 text-amber-800", label: "Pedidos de hoje pausados" },
    FECHADA: { cls: "bg-slate-200 text-slate-700", label: "Cozinha fechada hoje" },
  }[ctx.operationalState];
  return (
    <div className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${map.cls}`}>
      <ChefHat className="h-3.5 w-3.5" aria-hidden />
      <span>{map.label}</span>
      {hoursSummary && <span className="hidden font-normal opacity-80 sm:inline">· {hoursSummary}</span>}
    </div>
  );
}

function PrimaryCta({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} data-umami-event="home-primary-cta" className="inline-flex items-center gap-2 rounded-md bg-roxa-700 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-roxa-800">{children}<ArrowRight className="h-4 w-4" /></Link>;
}
function SecondaryCta({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className="inline-flex items-center gap-2 rounded-md border border-roxa-300 bg-white px-5 py-3 text-sm font-semibold text-roxa-800 transition hover:bg-roxa-50">{children}</Link>;
}

function FamilyCard({ family, count, cover, highlight }: { family: CommercialFamily; count: number; cover: string | null; highlight: boolean }) {
  const meta = FAMILY_META[family];
  return (
    <Link href={meta.href} data-umami-event="category_click" data-umami-event-familia={family}
      className={`group flex flex-col overflow-hidden rounded-2xl border bg-white shadow-sm transition hover:shadow-md ${highlight ? "border-roxa-300 ring-1 ring-roxa-200" : "border-roxa-100"}`}>
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-roxa-100">
        {cover ? (
          <Image src={cover} alt={meta.label} fill sizes="(max-width:640px) 100vw, (max-width:1024px) 50vw, 33vw" className="object-cover transition group-hover:scale-105" unoptimized />
        ) : (
          <div className="grid h-full place-items-center text-roxa-300"><UtensilsCrossed className="h-10 w-10" /></div>
        )}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-roxa-900/85 via-roxa-900/40 to-transparent p-4">
          <h3 className="font-serif text-2xl font-semibold text-white">{meta.label}</h3>
          <p className="text-sm text-roxa-100">{meta.description}</p>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 p-4">
        <p className="text-sm text-slate-600">{count} {count === 1 ? "item" : "itens"}</p>
        <span className="text-sm font-medium text-roxa-700 group-hover:underline">Ver →</span>
      </div>
    </Link>
  );
}

function HeroSidePanel({ settings }: { settings: { businessName: string; heroPromoTitle: string | null; heroPromoText: string | null; heroPromoImageUrl: string | null; heroPromoLinkLabel: string | null; heroPromoLinkHref: string | null } }) {
  const hasPromo = !!settings.heroPromoTitle || !!settings.heroPromoText || !!settings.heroPromoImageUrl;
  if (!hasPromo) {
    return <div className="relative hidden h-64 w-64 md:block"><Image src="/logo.png" alt={settings.businessName} fill className="object-contain" priority /></div>;
  }
  return (
    <div className="relative w-full max-w-md overflow-hidden rounded-2xl border border-roxa-200 bg-white shadow-lg">
      {settings.heroPromoImageUrl && (
        <div className="relative aspect-[4/3] w-full overflow-hidden bg-roxa-100">
          <Image src={settings.heroPromoImageUrl} alt={settings.heroPromoTitle ?? "Promoção"} fill sizes="(max-width:768px) 100vw, 400px" className="object-cover" unoptimized />
          <span className="absolute left-3 top-3 rounded-full bg-roxa-700 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-white shadow">Promoção</span>
        </div>
      )}
      <div className="space-y-2 p-5">
        {settings.heroPromoTitle && <h3 className="font-serif text-2xl font-bold text-roxa-900">{settings.heroPromoTitle}</h3>}
        {settings.heroPromoText && <p className="text-sm text-slate-700">{settings.heroPromoText}</p>}
        {settings.heroPromoLinkLabel && settings.heroPromoLinkHref && (
          <Link href={settings.heroPromoLinkHref} className="mt-2 inline-flex items-center gap-2 rounded-md bg-roxa-700 px-4 py-2 text-sm font-semibold text-white hover:bg-roxa-800">{settings.heroPromoLinkLabel}<ArrowRight className="h-4 w-4" /></Link>
        )}
      </div>
    </div>
  );
}

function InfoCard({ icon, title, lines, fallback }: { icon: React.ReactNode; title: string; lines: string[]; fallback: string }) {
  return (
    <div className="rounded-xl border border-roxa-100 bg-white p-5 shadow-sm">
      <div className="flex items-center gap-2">{icon}<h3 className="text-sm font-semibold uppercase tracking-wider text-roxa-700">{title}</h3></div>
      <div className="mt-2 space-y-0.5 text-sm text-slate-700">{lines.length === 0 ? <p className="text-slate-400">{fallback}</p> : lines.map((l, i) => <p key={i}>{l}</p>)}</div>
    </div>
  );
}
