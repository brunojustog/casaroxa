import Link from "next/link";
import { Gift, Sparkles, ArrowRight, Users, CalendarClock } from "lucide-react";

export type OpenRaffleBanner = {
  id: string;
  name: string;
  closesAt: Date;
  ticketPriceCents: number;
  prizes: { position: number; description: string }[];
  _count: { entries: number };
};

const fmtWhen = (d: Date) =>
  new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);

/**
 * Faixa de divulgação do sorteio ABERTO na Home. Puxa automaticamente o
 * primeiro sorteio OPEN (via listOpenRaffles) — não some/aparece por código,
 * só pela existência de um sorteio aberto. Some sozinho quando fecha.
 */
export function RaffleHomeBanner({ raffle }: { raffle: OpenRaffleBanner }) {
  const mainPrize = raffle.prizes[0]?.description;
  const free = raffle.ticketPriceCents === 0;

  return (
    <section>
      <Link
        href={`/sorteio/${raffle.id}`}
        className="group relative block overflow-hidden rounded-3xl border border-roxa-200 bg-gradient-to-br from-roxa-600 via-roxa-700 to-roxa-900 px-6 py-8 text-white shadow-lg transition hover:shadow-xl md:px-10 md:py-10"
      >
        {/* brilho decorativo */}
        <Sparkles className="pointer-events-none absolute -right-4 -top-4 h-28 w-28 text-white/10" />
        <Gift className="pointer-events-none absolute -bottom-6 right-8 h-24 w-24 text-white/10" />

        <div className="relative flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold uppercase tracking-wider">
              <Sparkles className="h-3.5 w-3.5" />
              {free ? "Sorteio grátis" : "Sorteio"}
            </span>
            <h2 className="font-serif text-2xl font-bold md:text-3xl">
              {raffle.name}
            </h2>
            {mainPrize && (
              <p className="flex items-start gap-2 text-sm text-roxa-50 md:text-base">
                <Gift className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{mainPrize}</span>
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-roxa-100">
              <span className="inline-flex items-center gap-1">
                <CalendarClock className="h-3.5 w-3.5" />
                Encerra {fmtWhen(raffle.closesAt)}
              </span>
              {raffle._count.entries > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Users className="h-3.5 w-3.5" />
                  {raffle._count.entries} participando
                </span>
              )}
            </div>
          </div>

          <span className="inline-flex shrink-0 items-center gap-2 self-start rounded-full bg-white px-5 py-2.5 text-sm font-bold text-roxa-800 shadow transition group-hover:gap-3 md:self-center">
            Quero participar
            <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
          </span>
        </div>
      </Link>
    </section>
  );
}
