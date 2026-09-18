import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import {
  ArrowRight,
  ChefHat,
  Clock,
  CalendarClock,
  Flame,
  MapPin,
  MessageCircle,
  Snowflake,
  Store,
  UtensilsCrossed,
} from "lucide-react";
import {
  getEmporioMenu, getPublicMenu, getSiteSettings, listGoogleReviews,
  getPublicCommerceContext, type PublicCommerceContext, type PublicMenuItem,
} from "@/server/services/public-menu.service";
import { getActiveSalesEvent } from "@/server/services/sales-event.service";
import { listOpenRaffles } from "@/server/services/raffle.service";
import { MSC_CARNES } from "@/domain/monte-seu-combo";
import { cardapioMerchandising, emporioMerchandising } from "@/domain/merchandising";
import { MARMITA_PRODUTOS } from "@/domain/monte-sua-marmita";
import { whatsappLink } from "@/lib/whatsapp";
import { formatBRL } from "@/lib/format";
import { GoogleReviewsCarousel } from "@/components/public/GoogleReviewsCarousel";
import { RaffleHomeBanner } from "@/components/public/RaffleHomeBanner";
import { CommerceEntryCard } from "@/components/public/CommerceEntryCard";

export const dynamic = "force-dynamic";

/**
 * Home (RC2 — Slice B). A primeira pergunta do site é "como você quer resolver sua
 * refeição?", não "qual dos dezenas de produtos você quer": o PRIMEIRO BLOCO COMERCIAL
 * são os dois montadores que mais faturam — Combo Costela e Combo Frango.
 *
 * O status da operação aparece, mas em hierarquia secundária e sempre derivado de
 * `getPublicCommerceContext()` (cardapioClosed + horários de cozinha) — nunca dia escrito
 * na mão. Descoberta secundária = poucos cartões de categoria; a Home não vira catálogo.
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

/** Preço de entrada do montador, derivado do catálogo real (só carnes que existem na vitrine). */
function aPartirDeCombo(menu: PublicMenuItem[], tipo: "costela" | "frango"): number | null {
  const cents = Object.entries(MSC_CARNES)
    .filter(([nome, cfg]) => cfg.tipo === tipo && menu.some((i) => i.name === nome))
    .map(([, cfg]) => cfg.comboCents);
  return cents.length > 0 ? Math.min(...cents) : null;
}

export default async function HomePage() {
  const [menu, settings, emporio, googleReviews, openRaffles] = await Promise.all([
    getPublicMenu(), getSiteSettings(), getEmporioMenu(), listGoogleReviews(), listOpenRaffles(),
  ]);
  // Contexto e pré-venda são best-effort: falha NÃO derruba a Home.
  const ctx: PublicCommerceContext | null = await getPublicCommerceContext().catch(() => null);
  const preSale = await getActiveSalesEvent().catch(() => null);
  const activeRaffle = openRaffles[0] ?? null;
  const wa = whatsappLink(settings.whatsappNumber, "Olá! Vim pelo site e quero fazer um pedido.");

  const todosItens = menu.flatMap((c) => c.items);
  const fotoDe = (nome: string) => todosItens.find((i) => i.name === nome)?.imageUrl ?? null;
  const cardapio = cardapioMerchandising(menu, MARMITA_PRODUTOS);
  const loja = emporioMerchandising(menu, emporio);

  // PRIMEIRO BLOCO COMERCIAL: exatamente Combo Costela + Combo Frango (decisão do Bruno).
  const costelaCents = aPartirDeCombo(todosItens, "costela");
  const frangoCents = aPartirDeCombo(todosItens, "frango");
  const montadores = [
    costelaCents !== null && {
      href: "/encomenda/combos?combo=costela",
      familia: "costela",
      titulo: "Combo Costela",
      descricao: "Costela assada + arroz, mandioca, farofa e maionese. Você escolhe cada acompanhamento.",
      preco: `A partir de ${formatBRL(costelaCents / 100)}`,
      imagem: fotoDe("Costela 1kg"),
    },
    frangoCents !== null && {
      href: "/encomenda/combos?combo=frango",
      familia: "frango",
      titulo: "Combo Frango",
      descricao: "Frango inteiro assado + os acompanhamentos, do seu jeito.",
      preco: formatBRL(frangoCents / 100),
      imagem: fotoDe("Frango Assado Inteiro"),
    },
  ].filter(Boolean) as Array<{ href: string; familia: string; titulo: string; descricao: string; preco: string; imagem: string | null }>;

  // Descoberta secundária: poucos cartões, sem virar catálogo.
  const atalhos = [
    { href: "/cardapio", titulo: "Cardápio", texto: "Assados, marmitas e acompanhamentos", icone: <UtensilsCrossed className="h-5 w-5" />, n: cardapio.assados.length + cardapio.acompanhamentos.length + cardapio.combosProntos.length },
    { href: "/emporio", titulo: "Empório", texto: "Queijos, doces e quitutes de Minas", icone: <Store className="h-5 w-5" />, n: loja.minasProntaEntrega.length },
    { href: "/emporio#congelados", titulo: "Congelados", texto: "Prontos para assar ou fritar", icone: <Snowflake className="h-5 w-5" />, n: loja.congelados.length },
    { href: "/emporio#casa-churrasco", titulo: "Casa & Churrasco", texto: "Panelas de ferro e utensílios", icone: <Flame className="h-5 w-5" />, n: loja.casaChurrasco.length },
  ].filter((a) => a.n > 0);

  return (
    <div className="space-y-10">
      {/* Faixa de apresentação — enxuta. O produto vende; o texto não compete. */}
      <section className="flex flex-col gap-3 rounded-2xl border border-roxa-100 bg-gradient-to-br from-roxa-50 via-white to-roxa-100/40 px-6 py-7 md:flex-row md:items-center md:justify-between md:px-10">
        <div className="space-y-2">
          <KitchenChip ctx={ctx} hoursSummary={settings.kitchenHoursSummary ?? settings.openingHours ?? null} />
          <h1 className="font-serif text-3xl font-bold leading-tight text-roxa-900 md:text-4xl">
            {settings.businessName}
          </h1>
          <p className="max-w-xl text-sm text-roxa-800 md:text-base">
            {settings.siteSlogan ?? "Sabor de domingo feito em família."}
          </p>
        </div>
        <div className="relative hidden h-28 w-28 shrink-0 md:block">
          <Image src="/logo.png" alt={settings.businessName} fill className="object-contain" priority />
        </div>
      </section>

      {/* PRIMEIRO BLOCO COMERCIAL — Combo Costela + Combo Frango */}
      {montadores.length > 0 && (
        <section aria-labelledby="monte-o-seu" className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="monte-o-seu" className="font-serif text-2xl font-bold text-roxa-900 md:text-3xl">
              Monte do seu jeito
            </h2>
            {ctx?.operationalState === "ABERTA" && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                <Clock className="h-3.5 w-3.5" aria-hidden /> Dá tempo de pedir pra hoje
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {montadores.map((m) => (
              <CommerceEntryCard key={m.familia} {...m} origem="home" destaque />
            ))}
          </div>
        </section>
      )}

      {/* Pré-venda contextual (só se houver SalesEvent OPEN agora) */}
      {preSale && (
        <Link href="/pre-venda" className="flex flex-wrap items-center gap-3 rounded-2xl border border-roxa-200 bg-roxa-700 px-5 py-4 text-white shadow-sm transition hover:bg-roxa-800">
          <CalendarClock className="h-5 w-5 shrink-0" aria-hidden />
          <span className="font-semibold">Encomendas abertas: {preSale.name}</span>
          <span className="text-roxa-100">Reserve o seu — vagas limitadas.</span>
          <ArrowRight className="ml-auto h-4 w-4" aria-hidden />
        </Link>
      )}

      {/* Descoberta secundária (visualmente menor que os combos) */}
      {atalhos.length > 0 && (
        <section aria-labelledby="mais" className="space-y-3">
          <h2 id="mais" className="font-serif text-xl font-bold text-roxa-900">Tem mais na Casa Roxa</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {atalhos.map((a) => (
              <Link
                key={a.href}
                href={a.href}
                data-umami-event="category_click"
                data-umami-event-familia={a.titulo}
                className="flex items-center gap-3 rounded-xl border border-roxa-100 bg-white p-4 shadow-sm transition hover:border-roxa-300 hover:shadow-md"
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-roxa-100 text-roxa-700" aria-hidden>
                  {a.icone}
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold text-roxa-900">{a.titulo}</span>
                  <span className="block text-xs text-slate-600">{a.texto}</span>
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {activeRaffle && <RaffleHomeBanner raffle={activeRaffle} />}

      {/* Encomenda para outro dia */}
      <section className="rounded-2xl border border-sky-200 bg-gradient-to-br from-sky-50 to-white px-6 py-6 md:px-10">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="font-serif text-xl font-bold text-roxa-900 md:text-2xl">Quer para outro dia?</h2>
            <p className="mt-1 text-sm text-slate-600">
              {ctx?.nextKitchenDateLabel
                ? `Encomende com antecedência — próximo dia de cozinha: ${ctx.nextKitchenDateLabel}.`
                : "Encomende com antecedência e retire no dia que combinar melhor pra você."}
            </p>
          </div>
          <Link href="/encomenda" className="inline-flex shrink-0 items-center gap-2 rounded-md bg-roxa-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-roxa-800">
            <Flame className="h-4 w-4" aria-hidden /> Encomendar
          </Link>
        </div>
      </section>

      <GoogleReviewsCarousel reviews={googleReviews} />

      {/* Info prática (slim) */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <InfoCard icon={<MapPin className="h-5 w-5 text-roxa-700" />} title="Onde encontrar" lines={[settings.address, settings.addressNeighborhood].filter(Boolean) as string[]} fallback="Endereço em breve" />
        <InfoCard icon={<Clock className="h-5 w-5 text-roxa-700" />} title="Horário da cozinha" lines={settings.kitchenHoursSummary ? [settings.kitchenHoursSummary] : settings.openingHours ? [settings.openingHours] : []} fallback="Aos finais de semana" />
        <InfoCard
          icon={<MessageCircle className="h-5 w-5 text-roxa-700" />}
          title="Falar com a gente"
          lines={[settings.pickupEnabled ? "Retirada no local" : null, settings.deliveryEnabled ? "Delivery na região" : null].filter(Boolean) as string[]}
          fallback="Pelo WhatsApp ou no balcão"
          action={wa ? { href: wa, label: "WhatsApp" } : null}
        />
      </section>
    </div>
  );
}

function KitchenChip({ ctx, hoursSummary }: { ctx: PublicCommerceContext | null; hoursSummary: string | null }) {
  if (ctx == null) {
    return <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600"><ChefHat className="h-3.5 w-3.5" aria-hidden /> Casa Roxa Assados</div>;
  }
  const map = {
    ABERTA: { cls: "bg-emerald-100 text-emerald-800", label: "Cozinha aberta hoje" },
    PAUSADA: { cls: "bg-amber-100 text-amber-800", label: "Pedidos de hoje pausados" },
    FECHADA: { cls: "bg-slate-200 text-slate-700", label: ctx.nextKitchenDateLabel ? `Cozinha volta ${ctx.nextKitchenDateLabel}` : "Cozinha fechada hoje" },
  }[ctx.operationalState];
  return (
    <div className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${map.cls}`}>
      <ChefHat className="h-3.5 w-3.5" aria-hidden />
      <span>{map.label}</span>
      {hoursSummary && <span className="hidden font-normal opacity-80 sm:inline">· {hoursSummary}</span>}
    </div>
  );
}

function InfoCard({
  icon, title, lines, fallback, action = null,
}: {
  icon: React.ReactNode; title: string; lines: string[]; fallback: string;
  action?: { href: string; label: string } | null;
}) {
  return (
    <div className="rounded-xl border border-roxa-100 bg-white p-5 shadow-sm">
      <div className="flex items-center gap-2">{icon}<h3 className="text-sm font-semibold uppercase tracking-wider text-roxa-700">{title}</h3></div>
      <div className="mt-2 space-y-0.5 text-sm text-slate-700">
        {lines.length === 0 ? <p className="text-slate-400">{fallback}</p> : lines.map((l, i) => <p key={i}>{l}</p>)}
      </div>
      {action && (
        <a
          href={action.href}
          target="_blank"
          rel="noopener noreferrer"
          data-umami-event="clique-whatsapp"
          data-umami-event-origem="home-info"
          className="mt-3 inline-flex items-center gap-2 rounded-md border border-green-600 bg-white px-4 py-2 text-sm font-semibold text-green-700 transition hover:bg-green-50"
        >
          <MessageCircle className="h-4 w-4" aria-hidden /> {action.label}
        </a>
      )}
    </div>
  );
}
