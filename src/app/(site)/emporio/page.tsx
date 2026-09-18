import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Bus, Flame, MessageCircle, Snowflake, Store, UtensilsCrossed } from "lucide-react";
import { MenuItemCard } from "@/components/public/MenuItemCard";
import {
  getEmporioMenu,
  getPublicMenu,
  getSiteSettings,
  type PublicMenuItem,
} from "@/server/services/public-menu.service";
import { listOpenSupplyTrips } from "@/server/services/supply-trip.service";
import { emporioMerchandising } from "@/domain/merchandising";

export const dynamic = "force-dynamic";

/**
 * Empório (RC2 — Slice D): responde "o que posso levar para casa agora?".
 *
 * Reúne tudo que é de prateleira — congelados da casa, sabores de Minas à pronta
 * entrega, Casa & Churrasco — que antes disputava atenção com refeição no cardápio.
 *
 * INVARIANTE (RC2 §11): isto é MERCHANDISING. Nenhum `kind`, `requiresKitchen`, regra
 * de data ou semântica de pedido muda por um item aparecer aqui — o congelado continua
 * operacionalmente o que sempre foi.
 */
export async function generateMetadata(): Promise<Metadata> {
  const [settings, emporio] = await Promise.all([getSiteSettings(), getEmporioMenu()]);
  const ogImage = emporio.find((i) => i.imageUrl)?.imageUrl ?? "/logo.png";
  return {
    title: "Empório",
    description: `Congelados da casa, queijos e doces de Minas, panelas de ferro e utensílios no Empório ${settings.businessName}.`,
    alternates: { canonical: "/emporio" },
    openGraph: {
      title: `Empório · ${settings.businessName}`,
      description: "Tudo que você leva para casa: congelados, sabores de Minas e Casa & Churrasco.",
      images: [{ url: ogImage, alt: `Empório ${settings.businessName}` }],
    },
    twitter: { images: [ogImage] },
  };
}

export default async function EmporioPage() {
  const [menu, emporio, trips, settings] = await Promise.all([
    getPublicMenu(),
    getEmporioMenu(),
    listOpenSupplyTrips(2),
    getSiteSettings(),
  ]);

  const loja = emporioMerchandising(menu, emporio);
  const nextTrip = trips[0] ?? null;
  const fmtTrip = (d: Date) =>
    new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" }).format(d);
  const fmtCutoff = (d: Date) =>
    new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d);

  const secoes: Array<{ id: string; titulo: string; descricao: string; icone: React.ReactNode; itens: PublicMenuItem[] }> = [
    {
      id: "congelados",
      titulo: "Congelados da casa",
      descricao: "Salgados, quibes e tortas por peso — prontos para assar ou fritar quando der vontade.",
      icone: <Snowflake className="h-5 w-5" />,
      itens: loja.congelados,
    },
    {
      id: "minas",
      titulo: "Sabores de Minas",
      descricao: "Queijos, doces e quitutes que já estão na loja, prontos para levar.",
      icone: <Store className="h-5 w-5" />,
      itens: loja.minasProntaEntrega,
    },
    {
      id: "casa-churrasco",
      titulo: "Casa & Churrasco",
      descricao: "Panelas de ferro, utensílios e acessórios para a sua cozinha.",
      icone: <Flame className="h-5 w-5" />,
      itens: loja.casaChurrasco,
    },
    {
      id: "outros",
      titulo: "Outros de pronta entrega",
      descricao: "O que mais está disponível para levar na hora.",
      icone: <UtensilsCrossed className="h-5 w-5" />,
      itens: loja.outrosProntaEntrega,
    },
  ].filter((s) => s.itens.length > 0); // seção vazia não existe (§16)

  const total = secoes.reduce((a, s) => a + s.itens.length, 0);

  return (
    <div className="space-y-10">
      <header className="relative overflow-hidden rounded-3xl border border-amber-200 bg-gradient-to-br from-amber-50 via-white to-roxa-50 px-6 py-9 md:px-10">
        <div className="max-w-2xl space-y-3">
          <div className="inline-flex items-center gap-2 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-amber-800">
            <Store className="h-3.5 w-3.5" aria-hidden />
            Empório
          </div>
          <h1 className="font-serif text-4xl font-bold text-roxa-900 md:text-5xl">Para levar para casa</h1>
          <p className="text-base text-slate-700">
            Congelados da casa, queijos e doces de Minas, panelas de ferro e utensílios — tudo que
            você leva junto com o assado ou para ter em casa.
          </p>
        </div>
      </header>

      {/* Atalhos das seções (só as que existem) */}
      {secoes.length > 1 && (
        <nav aria-label="Seções do empório" className="flex flex-wrap gap-2">
          {secoes.map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              className="inline-flex items-center gap-2 rounded-full border border-roxa-200 bg-white px-4 py-2 text-sm font-medium text-roxa-800 transition hover:bg-roxa-50"
            >
              <span className="text-roxa-700" aria-hidden>{s.icone}</span>
              {s.titulo}
              <span className="rounded-full bg-roxa-50 px-1.5 py-0.5 text-[10px] font-semibold text-roxa-700">
                {s.itens.length}
              </span>
            </a>
          ))}
        </nav>
      )}

      {total === 0 ? (
        <div className="rounded-xl border border-dashed border-roxa-200 bg-white p-10 text-center text-sm text-slate-600">
          O empório está sendo abastecido. Volte em breve!
        </div>
      ) : (
        secoes.map((s) => (
          <section key={s.id} id={s.id} className="scroll-mt-24 space-y-4">
            <div className="space-y-1">
              <h2 className="inline-flex items-center gap-2 font-serif text-2xl font-bold text-roxa-900">
                <span className="text-roxa-700" aria-hidden>{s.icone}</span>
                {s.titulo}
                <span className="align-middle rounded-full bg-roxa-100 px-2 py-0.5 text-xs font-semibold text-roxa-700">
                  {s.itens.length}
                </span>
              </h2>
              <p className="text-sm text-slate-600">{s.descricao}</p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {s.itens.map((item) => (
                <MenuItemCard key={`${item.kind}-${item.id}`} item={item} viagemAberta={!!nextTrip} />
              ))}
            </div>
          </section>
        ))
      )}

      {/* Sob encomenda de Minas: só aparece quando DÁ para encomendar (viagem aberta).
          Sem viagem, esses itens não viram vitrine morta — voltam junto com a próxima viagem. */}
      {nextTrip && loja.minasSobEncomenda.length > 0 && (
        <section id="sob-encomenda" className="scroll-mt-24 space-y-4">
          <div className="space-y-1">
            <h2 className="inline-flex items-center gap-2 font-serif text-2xl font-bold text-roxa-900">
              <span className="text-amber-700" aria-hidden><Bus className="h-5 w-5" /></span>
              Sob encomenda de Minas
              <span className="align-middle rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                {loja.minasSobEncomenda.length}
              </span>
            </h2>
            <p className="text-sm text-slate-600">
              Chegam na viagem de <strong className="capitalize">{fmtTrip(nextTrip.tripDate)}</strong> —
              peça até {fmtCutoff(nextTrip.cutoffAt)}.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {loja.minasSobEncomenda.map((item) => (
              <MenuItemCard key={`${item.kind}-${item.id}`} item={item} viagemAberta={!!nextTrip} />
            ))}
          </div>
        </section>
      )}

      {/* Viagem a Minas: só existe quando há viagem aberta — nada de CTA morto (§15) */}
      {nextTrip && (
        <section className="rounded-xl border-2 border-amber-300 bg-white p-5 shadow-sm">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="flex items-start gap-3">
              <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-700">
                <Bus className="h-5 w-5" aria-hidden />
              </div>
              <div>
                <h2 className="font-serif text-xl font-bold text-roxa-900">
                  Não encontrou o que queria?
                </h2>
                <p className="text-sm text-slate-700">
                  Encomende para a nossa próxima viagem a Minas —{" "}
                  <strong className="capitalize">{fmtTrip(nextTrip.tripDate)}</strong>. Pedidos até{" "}
                  {fmtCutoff(nextTrip.cutoffAt)}
                  {trips[1] && ` · viagem seguinte: ${fmtTrip(trips[1].tripDate)}`}.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link
                href="/emporio/encomenda"
                className="inline-flex items-center gap-2 rounded-md bg-amber-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-amber-700"
              >
                Encomendar de Minas
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
              {settings.emporioWhatsappGroupUrl && (
                <a
                  href={settings.emporioWhatsappGroupUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-umami-event="clique-whatsapp"
                  data-umami-event-origem="emporio-grupo"
                  className="inline-flex items-center gap-2 rounded-md border border-green-600 bg-white px-5 py-3 text-sm font-semibold text-green-700 hover:bg-green-50"
                >
                  <MessageCircle className="h-4 w-4" aria-hidden />
                  Grupo do empório
                </a>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Sem viagem aberta: o grupo do WhatsApp continua sendo um caminho REAL (não é CTA morto) */}
      {!nextTrip && settings.emporioWhatsappGroupUrl && (
        <section className="flex flex-col gap-3 rounded-xl border border-green-200 bg-green-50/60 p-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-slate-700">
            Quer ser avisado quando marcarmos a próxima viagem a Minas?
          </p>
          <a
            href={settings.emporioWhatsappGroupUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-umami-event="clique-whatsapp"
            data-umami-event-origem="emporio-grupo"
            className="inline-flex shrink-0 items-center gap-2 rounded-md border border-green-600 bg-white px-5 py-3 text-sm font-semibold text-green-700 hover:bg-green-50"
          >
            <MessageCircle className="h-4 w-4" aria-hidden />
            Entrar no grupo
          </a>
        </section>
      )}

      <p className="text-center text-sm text-slate-600">
        Procurando refeição pronta?{" "}
        <Link href="/cardapio" className="font-semibold text-roxa-700 underline">
          Ver o cardápio
        </Link>
      </p>
    </div>
  );
}
