import type { Metadata } from "next";
import Link from "next/link";
import { Gift, Sparkles, ArrowRight, Trophy, CalendarClock, Users } from "lucide-react";
import { listRafflesPublic } from "@/server/services/raffle.service";
import { getSiteSettings } from "@/server/services/public-menu.service";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Sorteios",
    description:
      "Sorteios da Casa Roxa Assados — todo domingo tem prêmio pra quem tem o app. Veja os ganhadores e participe do próximo!",
  };
}

const fmtWhen = (d: Date) =>
  new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);

const fmtDay = (d: Date) =>
  new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(d);

/** Preserva a privacidade: primeiro nome + inicial do sobrenome. */
function maskName(name: string | null | undefined): string {
  if (!name) return "Cliente";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

export default async function SorteiosPage() {
  const [raffles, settings] = await Promise.all([
    listRafflesPublic(),
    getSiteSettings(),
  ]);

  const open = raffles.filter((r) => r.status === "OPEN");
  const past = raffles.filter((r) => r.status !== "OPEN");

  return (
    <div className="space-y-10">
      {/* Cabeçalho */}
      <header className="text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-roxa-100 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-roxa-800">
          <Sparkles className="h-3.5 w-3.5" /> Sorteios Casa Roxa
        </span>
        <h1 className="mt-3 font-serif text-3xl font-bold text-roxa-900 md:text-4xl">
          Todo domingo tem prêmio! 🎁
        </h1>
        <p className="mx-auto mt-2 max-w-xl text-sm text-slate-600">
          Sorteios exclusivos pra quem tem o app da Casa Roxa. Instale, ative as
          notificações e pegue seu número da sorte — é grátis!
        </p>
      </header>

      {/* Sorteio aberto */}
      {open.length > 0 ? (
        <section className="space-y-4">
          {open.map((r) => {
            const prize = r.prizes[0]?.description;
            return (
              <Link
                key={r.id}
                href={`/sorteio/${r.id}`}
                className="group relative block overflow-hidden rounded-3xl border border-roxa-200 bg-gradient-to-br from-roxa-600 via-roxa-700 to-roxa-900 px-6 py-8 text-white shadow-lg transition hover:shadow-xl md:px-10 md:py-10"
              >
                <Sparkles className="pointer-events-none absolute -right-4 -top-4 h-28 w-28 text-white/10" />
                <Gift className="pointer-events-none absolute -bottom-6 right-8 h-24 w-24 text-white/10" />
                <div className="relative flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                  <div className="space-y-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold uppercase tracking-wider">
                      <Sparkles className="h-3.5 w-3.5" /> Aberto agora
                    </span>
                    <h2 className="font-serif text-2xl font-bold md:text-3xl">
                      {r.name}
                    </h2>
                    {prize && (
                      <p className="flex items-start gap-2 text-sm text-roxa-50 md:text-base">
                        <Gift className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{prize}</span>
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-roxa-100">
                      <span className="inline-flex items-center gap-1">
                        <CalendarClock className="h-3.5 w-3.5" />
                        Encerra {fmtWhen(r.closesAt)}
                      </span>
                      {r._count.entries > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3.5 w-3.5" />
                          {r._count.entries} participando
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
            );
          })}
        </section>
      ) : (
        <section className="rounded-2xl border border-dashed border-roxa-200 bg-roxa-50/50 px-6 py-8 text-center">
          <Gift className="mx-auto h-8 w-8 text-roxa-400" />
          <p className="mt-2 text-sm font-medium text-slate-700">
            Nenhum sorteio aberto neste momento.
          </p>
          <p className="text-xs text-slate-500">
            Fique de olho — todo domingo tem um novo! Instale o app pra não
            perder.
          </p>
        </section>
      )}

      {/* Sorteios já realizados */}
      {past.length > 0 && (
        <section className="space-y-4">
          <h2 className="flex items-center gap-2 font-serif text-xl font-bold text-roxa-900">
            <Trophy className="h-5 w-5 text-amber-500" /> Ganhadores anteriores
          </h2>
          <ul className="space-y-3">
            {past.map((r) => {
              const winners = r.prizes.filter((p) => p.winnerEntry);
              return (
                <li
                  key={r.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold text-slate-900">{r.name}</h3>
                    <span className="text-xs text-slate-400">
                      {r.drawnAt ? `Sorteado em ${fmtDay(r.drawnAt)}` : "Encerrado"}
                    </span>
                  </div>
                  {r.prizes[0]?.description && (
                    <p className="mt-1 text-sm text-slate-600">
                      🎁 {r.prizes[0].description}
                    </p>
                  )}
                  {winners.length > 0 ? (
                    <div className="mt-2 space-y-1">
                      {winners.map((p) => (
                        <p
                          key={p.position}
                          className="flex items-center gap-2 text-sm font-medium text-roxa-800"
                        >
                          <Trophy className="h-4 w-4 text-amber-500" />
                          {maskName(p.winnerEntry!.customer?.name)} — número{" "}
                          <span className="tabular-nums font-bold">
                            {p.winnerEntry!.number}
                          </span>
                        </p>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs italic text-slate-400">
                      Aguardando sorteio
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
