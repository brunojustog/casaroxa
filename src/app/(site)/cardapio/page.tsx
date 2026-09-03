import type { Metadata } from "next";
import Link from "next/link";
import { Gift, CalendarDays, ArrowRight, Clock } from "lucide-react";
import { MenuItemCard } from "@/components/public/MenuItemCard";
import { SubcategorySelect } from "@/components/public/SubcategorySelect";
import {
  groupBySubcategory,
  hasNamedSubcategories,
  pluralizeItens,
  subcategoryFilterOptions,
  subcategoryKey,
  SUBCATEGORY_CHIPS_MAX,
} from "@/domain/catalog-taxonomy";
import {
  COMMERCIAL_FAMILY_LABEL,
  COMMERCIAL_FAMILY_ORDER,
  FAMILY_OF_CATEGORY,
  isCommercialFamily,
  type CommercialFamily,
} from "@/domain/public-commerce";
import { getEmporioMenu, getPublicMenu, getSiteSettings, type PublicMenuCategory } from "@/server/services/public-menu.service";
import { listOpenRaffles } from "@/server/services/raffle.service";
import { getActiveSalesEvent } from "@/server/services/sales-event.service";

export const dynamic = "force-dynamic";

/** Família de uma categoria do cardápio (estrutural; "COMBOS" → ASSADOS). Nunca por nome. */
function familyOf(cat: PublicMenuCategory): CommercialFamily {
  return FAMILY_OF_CATEGORY[String(cat.category)] ?? "ASSADOS";
}

function parseParams(sp: Record<string, string | string[] | undefined>, menu: PublicMenuCategory[]) {
  const catParam = typeof sp.cat === "string" ? sp.cat : null;
  const famParam = typeof sp.familia === "string" ? sp.familia : null;
  const subParam = typeof sp.sub === "string" ? sp.sub : null;
  const catEntry = catParam ? menu.find((c) => String(c.category) === catParam) ?? null : null;
  // Deep-link legado `?cat=X` continua válido: a família é derivada da categoria.
  const family: CommercialFamily | null = isCommercialFamily(famParam) ? famParam : catEntry ? familyOf(catEntry) : null;
  const selectedCat = catEntry && family && familyOf(catEntry) === family ? String(catEntry.category) : null;
  return { family, selectedCat, subParam };
}

function hrefFor(family: CommercialFamily | null, cat: string | null, sub: string | null): string {
  const q = new URLSearchParams();
  if (family) q.set("familia", family);
  if (cat) q.set("cat", cat);
  if (sub) q.set("sub", sub);
  const s = q.toString();
  return s ? `/cardapio?${s}` : "/cardapio";
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const [settings, menu, sp] = await Promise.all([getSiteSettings(), getPublicMenu(), searchParams]);
  const { family } = parseParams(sp, menu);
  const total = menu.reduce((acc, c) => acc + c.items.length, 0);
  const ogImage = menu.find((c) => c.coverImageUrl)?.coverImageUrl ?? "/logo.png";
  const title = family ? `${COMMERCIAL_FAMILY_LABEL[family]} · Cardápio` : "Cardápio";
  return {
    title,
    description: `${pluralizeItens(total)} no cardápio da ${settings.businessName}.`,
    openGraph: {
      title: `${title} · ${settings.businessName}`,
      description: settings.siteSlogan ?? `${total} itens prontos para pedir.`,
      images: [{ url: ogImage, alt: `Cardápio ${settings.businessName}` }],
    },
    twitter: { images: [ogImage] },
  };
}

export default async function CardapioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;

  const [menu, settings, openRaffles, activeEvent, emporio] = await Promise.all([
    getPublicMenu(),
    getSiteSettings(),
    listOpenRaffles(),
    getActiveSalesEvent(),
    getEmporioMenu(),
  ]);

  const { family, selectedCat, subParam } = parseParams(sp, menu);

  // Famílias com produto público válido (zero aba vazia). Empório tem página própria (/emporio).
  const familyCounts: Record<CommercialFamily, number> = { ASSADOS: 0, CONGELADOS: 0, EMPORIO: emporio.length, CASA_CHURRASCO: 0 };
  for (const c of menu) familyCounts[familyOf(c)] += c.items.length;
  const familiesPresent = COMMERCIAL_FAMILY_ORDER.filter((f) => familyCounts[f] > 0);

  const familyCats = family ? menu.filter((c) => familyOf(c) === family) : menu;
  const catsInView = selectedCat ? familyCats.filter((c) => String(c.category) === selectedCat) : familyCats;

  // Filtro de subcategoria: só existe com ≥ 2 opções no recorte atual (E-B §20).
  const subOptions = subcategoryFilterOptions(catsInView.flatMap((c) => c.items));
  const selectedSubKey = subParam ? subcategoryKey(subParam) : null;
  const selectedSub = selectedSubKey ? subOptions.find((o) => subcategoryKey(o) === selectedSubKey) ?? null : null;
  const filtered = (selectedSub
    ? catsInView.map((c) => ({ ...c, items: c.items.filter((i) => subcategoryKey(i.subcategory) === selectedSubKey) }))
    : catsInView
  ).filter((c) => c.items.length > 0);
  const totalItems = filtered.reduce((acc, c) => acc + c.items.length, 0);
  const baseHref = hrefFor(family, selectedCat, null);

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <h1 className="font-serif text-4xl font-bold text-roxa-900">
          {family ? COMMERCIAL_FAMILY_LABEL[family] : "Cardápio"}
        </h1>
        <p className="text-sm text-slate-600">
          {totalItems > 0 ? `${pluralizeItens(totalItems)}.` : "Cardápio em preparação."}
          {settings.minimumOrderValue != null && settings.minimumOrderValue > 0 && (
            <>
              {" "}Pedido mínimo:{" "}
              <strong>
                {new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(settings.minimumOrderValue)}
              </strong>
              .
            </>
          )}
        </p>
      </header>

      {/* Cozinha fechada agora: cardápio segue visível, pedido vira agendamento */}
      {settings.cardapioClosed && (
        <div className="flex items-start gap-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-amber-200 text-amber-700">
            <Clock className="h-5 w-5" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-serif text-base font-semibold text-amber-900">
              Cozinha fechada agora — mas você já pode montar seu pedido
            </p>
            <p className="text-sm text-amber-800 mt-0.5">
              {settings.cardapioClosedMessage ??
                "Escolha os itens normalmente. No fim, você agenda a data e o horário de retirada ou entrega."}
              {settings.kitchenHoursSummary && (
                <> Cozinha: <strong>{settings.kitchenHoursSummary}</strong>.</>
              )}
            </p>
          </div>
        </div>
      )}

      {/* Banner de pré-venda ativa */}
      {activeEvent && (
        <Link
          href="/pre-venda"
          className="flex items-start gap-3 rounded-xl border-2 border-roxa-300 bg-roxa-50 p-4 hover:bg-roxa-100 transition"
        >
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-roxa-200 text-roxa-700">
            <CalendarDays className="h-5 w-5" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="inline-flex items-center rounded-full bg-roxa-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
              📅 Pré-venda
            </div>
            <p className="font-serif text-base font-semibold text-roxa-900 mt-1">{activeEvent.name}</p>
            {activeEvent.description && <p className="text-xs text-roxa-800 line-clamp-2">{activeEvent.description}</p>}
            <p className="text-[11px] text-roxa-700 mt-0.5">
              Fecha em{" "}
              <strong>
                {new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(activeEvent.closesAt)}
              </strong>
            </p>
          </div>
          <span className="rounded-md bg-roxa-700 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap inline-flex items-center gap-1">
            Ver pré-venda <ArrowRight className="h-3 w-3" />
          </span>
        </Link>
      )}

      {/* Banner de rifas/sorteios em andamento */}
      {openRaffles.length > 0 && (
        <section className="space-y-2">
          {openRaffles.map((r) => {
            const isPaid = r.ticketPriceCents > 0;
            const priceFmt = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(r.ticketPriceCents / 100);
            const label = isPaid ? "Rifa" : "Sorteio grátis";
            const available = r.totalNumbers - r._count.entries;
            return (
              <Link
                key={r.id}
                href={`/sorteio/${r.id}`}
                className="flex items-center gap-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-4 hover:bg-amber-100 transition"
              >
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-amber-200 text-amber-700">
                  <Gift className="h-5 w-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center rounded-full bg-amber-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                      🎟️ {label}
                    </span>
                    {isPaid && <span className="text-[11px] font-semibold text-amber-900">{priceFmt} / número</span>}
                  </div>
                  <p className="font-serif text-base font-semibold text-amber-900 mt-1">{r.name}</p>
                  {r.prizes.length > 0 && (
                    <p className="text-xs text-amber-800 line-clamp-1">
                      🎁 {r.prizes.length === 1 ? r.prizes[0].description : `${r.prizes.length} prêmios — 1º: ${r.prizes[0].description}`}
                    </p>
                  )}
                  <p className="text-[11px] text-amber-700 mt-0.5">
                    {available} de {r.totalNumbers} {available === 1 ? "número disponível" : "números disponíveis"} · até{" "}
                    {new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit" }).format(r.closesAt)}
                  </p>
                </div>
                <span className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap">
                  {isPaid ? "Comprar números →" : "Participar →"}
                </span>
              </Link>
            );
          })}
        </section>
      )}

      {/* Navegação por FAMÍLIA (E-B §13–§15): abas com deep-link; só famílias com produto público válido */}
      {familiesPresent.length > 1 && (
        <nav aria-label="Famílias" className="flex flex-wrap gap-2">
          <Chip href="/cardapio" active={!family}>
            Tudo
          </Chip>
          {familiesPresent.map((f) => (
            <Chip key={f} href={f === "EMPORIO" ? "/emporio" : hrefFor(f, null, null)} active={family === f}>
              {COMMERCIAL_FAMILY_LABEL[f]}
              <Count n={familyCounts[f]} />
            </Chip>
          ))}
        </nav>
      )}

      {/* Categorias DENTRO da família (só quando a família tem mais de uma) */}
      {family && familyCats.length > 1 && (
        <nav aria-label="Categorias" className="flex flex-wrap gap-2">
          <SubChip href={hrefFor(family, null, null)} active={!selectedCat}>
            Todos
          </SubChip>
          {familyCats.map((cat) => (
            <SubChip key={cat.category} href={hrefFor(family, String(cat.category), null)} active={selectedCat === String(cat.category)}>
              {cat.label}
              <Count n={cat.items.length} />
            </SubChip>
          ))}
        </nav>
      )}

      {/* Subcategorias (E-B §17–§21): só com ≥ 2 opções reais; chips quando poucas, select compacto quando muitas */}
      {subOptions.length > 0 &&
        (subOptions.length <= SUBCATEGORY_CHIPS_MAX ? (
          <nav aria-label="Subcategorias" className="flex flex-wrap gap-2">
            <SubChip href={baseHref} active={!selectedSub}>
              Todas
            </SubChip>
            {subOptions.map((o) => (
              <SubChip key={o} href={hrefFor(family, selectedCat, o)} active={selectedSub === o}>
                {o}
              </SubChip>
            ))}
          </nav>
        ) : (
          <SubcategorySelect options={subOptions} value={selectedSub} baseHref={baseHref} />
        ))}

      {/* Cards agrupados por categoria (e por subcategoria quando há alguma nomeada) */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-roxa-200 bg-white p-10 text-center text-sm text-slate-600">
          Nada por aqui ainda. Volte em breve!
        </div>
      ) : (
        filtered.map((cat) => (
          <section key={cat.category} className="space-y-4">
            <h2 className="font-serif text-2xl font-bold text-roxa-900">{cat.label}</h2>
            {(hasNamedSubcategories(cat.items) && !selectedSub
              ? groupBySubcategory(cat.items)
              : [{ subcategory: selectedSub, label: selectedSub ?? "", items: cat.items }]
            ).map((g) => (
              <div key={g.subcategory ?? "__all__"} className="space-y-3">
                {g.label && <h3 className="text-sm font-semibold uppercase tracking-wider text-roxa-700">{g.label}</h3>}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {g.items.map((item) => (
                    <MenuItemCard key={`${item.kind}-${item.id}`} item={item} kitchenDaysLabel={settings.kitchenDaysLabel} />
                  ))}
                </div>
              </div>
            ))}
          </section>
        ))
      )}
    </div>
  );
}

function Count({ n }: { n: number }) {
  return <span className="ml-1.5 rounded-full bg-roxa-50 px-1.5 py-0.5 text-[10px] font-semibold text-roxa-700">{n}</span>;
}

function Chip({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={
        active
          ? "inline-flex items-center rounded-full bg-roxa-700 px-4 py-2 text-sm font-medium text-white"
          : "inline-flex items-center rounded-full border border-roxa-200 bg-white px-4 py-2 text-sm font-medium text-roxa-800 hover:bg-roxa-50"
      }
    >
      {children}
    </Link>
  );
}

function SubChip({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={
        active
          ? "inline-flex items-center rounded-full bg-roxa-100 px-3 py-1.5 text-xs font-semibold text-roxa-900 ring-1 ring-roxa-300"
          : "inline-flex items-center rounded-full bg-white px-3 py-1.5 text-xs font-medium text-roxa-800 ring-1 ring-roxa-200 hover:bg-roxa-50"
      }
    >
      {children}
    </Link>
  );
}
