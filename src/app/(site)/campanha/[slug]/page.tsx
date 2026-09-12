import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Sparkles, Trophy, CalendarClock, Ticket, ShieldCheck, ArrowRight } from "lucide-react";
import { getRaffleCampaignBySlugPublic } from "@/server/services/raffle.service";

export const dynamic = "force-dynamic";

const fmtDay = (d: Date) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" }).format(d);
const brl = (cents: number) =>
  cents === 0 ? "Grátis" : `R$ ${(cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const campaign = await getRaffleCampaignBySlugPublic(slug);
  if (!campaign) return { title: "Campanha" };
  return {
    title: campaign.name,
    description: campaign.description ?? `Rifas da campanha ${campaign.name} — Casa Roxa Assados.`,
  };
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  OPEN: { label: "Aberta", cls: "bg-emerald-100 text-emerald-700" },
  CLOSED: { label: "Encerrada", cls: "bg-slate-100 text-slate-600" },
  DRAWN: { label: "Sorteada", cls: "bg-amber-100 text-amber-700" },
};

export default async function CampanhaPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const campaign = await getRaffleCampaignBySlugPublic(slug);
  if (!campaign) notFound();

  const openCount = campaign.raffles.filter((r) => r.status === "OPEN").length;

  return (
    <div className="space-y-10">
      {/* Hero */}
      <header className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-roxa-700 via-roxa-800 to-roxa-900 px-6 py-10 text-center text-white md:px-10 md:py-14">
        <div
          className="pointer-events-none absolute inset-0 opacity-20"
          style={{ backgroundImage: "radial-gradient(#fff6 1px, transparent 1.4px)", backgroundSize: "26px 26px" }}
        />
        <div className="relative">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold uppercase tracking-wider ring-1 ring-white/25">
            <Sparkles className="h-3.5 w-3.5" /> Campanha Casa Roxa
          </span>
          <h1 className="mt-4 font-serif text-3xl font-bold md:text-5xl">{campaign.name}</h1>
          {campaign.description && (
            <p className="mx-auto mt-3 max-w-xl text-roxa-100">{campaign.description}</p>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-8 gap-y-3 text-sm">
            <span className="inline-flex items-center gap-2">
              <Trophy className="h-4 w-4 text-amber-300" />
              <span>
                <strong className="font-serif text-lg">{campaign.raffles.length}</strong> rifa
                {campaign.raffles.length === 1 ? "" : "s"}
              </span>
            </span>
            <span className="inline-flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-amber-300" />
              <span>até {fmtDay(campaign.closesAt)}</span>
            </span>
            <Link
              href="/sorteio/como-funciona"
              className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-semibold ring-1 ring-white/25 hover:bg-white/25"
            >
              <ShieldCheck className="h-3.5 w-3.5" /> Como funciona o sorteio
            </Link>
          </div>
        </div>
      </header>

      {/* Rifas */}
      <section>
        <div className="mb-4 flex items-center gap-3">
          <h2 className="font-serif text-xl font-bold text-roxa-900">Rifas desta campanha</h2>
          {openCount > 0 && (
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
              {openCount} aberta{openCount === 1 ? "" : "s"}
            </span>
          )}
          <div className="h-px flex-1 bg-roxa-100" />
        </div>

        {campaign.raffles.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-roxa-200 bg-roxa-50 p-6 text-center text-sm text-slate-600">
            As rifas desta campanha aparecem aqui assim que forem abertas. 🎁
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {campaign.raffles.map((r) => {
              const sold = r._count.entries;
              const pct = r.totalNumbers > 0 ? Math.min(100, Math.round((sold / r.totalNumbers) * 100)) : 0;
              const badge = STATUS_BADGE[r.status] ?? STATUS_BADGE.CLOSED;
              const mainPrize = r.prizes[0];
              return (
                <article
                  key={r.id}
                  className="flex flex-col overflow-hidden rounded-2xl border border-roxa-100 bg-white shadow-sm"
                >
                  <div className="relative flex h-32 items-center justify-center bg-gradient-to-br from-roxa-50 to-amber-50">
                    {mainPrize?.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={mainPrize.imageUrl} alt={mainPrize.description} className="h-full w-full object-cover" />
                    ) : (
                      <Trophy className="h-10 w-10 text-roxa-300" />
                    )}
                    <span className="absolute left-2.5 bottom-2.5 rounded-full bg-white px-2.5 py-1 text-xs font-bold text-roxa-800 shadow-sm ring-1 ring-roxa-100">
                      {brl(r.ticketPriceCents)}
                      {r.ticketPriceCents > 0 && <span className="font-normal text-slate-400">/nº</span>}
                    </span>
                  </div>
                  <div className="flex flex-1 flex-col gap-3 p-4">
                    <span className={`w-max rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${badge.cls}`}>
                      {badge.label}
                    </span>
                    <h3 className="font-serif text-lg font-semibold text-roxa-900">{r.name}</h3>
                    {mainPrize && <p className="text-sm text-slate-600">🎁 {mainPrize.description}</p>}
                    <div className="mt-auto">
                      <div className="h-1.5 overflow-hidden rounded-full bg-roxa-50">
                        <div className="h-full rounded-full bg-gradient-to-r from-roxa-600 to-amber-400" style={{ width: `${pct}%` }} />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-xs text-slate-500">
                        <span>{sold} de {r.totalNumbers} vendidos</span>
                        <span>{fmtDay(r.closesAt)}</span>
                      </div>
                    </div>
                    <Link
                      href={`/sorteio/${r.id}`}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold ${
                        r.status === "OPEN"
                          ? "bg-roxa-700 text-white hover:bg-roxa-800"
                          : "border border-roxa-100 bg-white text-roxa-700 hover:bg-roxa-50"
                      }`}
                    >
                      {r.status === "OPEN" ? (
                        <>
                          <Ticket className="h-4 w-4" /> Escolher números
                        </>
                      ) : (
                        <>
                          Ver resultado <ArrowRight className="h-4 w-4" />
                        </>
                      )}
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
