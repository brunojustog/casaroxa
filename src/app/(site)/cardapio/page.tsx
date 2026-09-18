import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { CalendarDays, ArrowRight, Clock, Gift, Store } from "lucide-react";
import { MenuItemCard } from "@/components/public/MenuItemCard";
import { CommerceEntryCard } from "@/components/public/CommerceEntryCard";
import { cardapioMerchandising, tituloAcompanhamentos } from "@/domain/merchandising";
import { MSC_CARNES } from "@/domain/monte-seu-combo";
import { MARMITA_PRODUTOS } from "@/domain/monte-sua-marmita";
import { PRODUTOS_DE_MONTADOR } from "@/domain/montadores";
import type { MscTipo } from "@/domain/monte-seu-combo";
import { avisoDeDias, diaLabel, diasDisponiveis } from "@/domain/kitchen-copy";
import { kitchenConfigFromSettings } from "@/lib/kitchen-schedule";
import { formatBRL } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import {
  getPublicMenu,
  getSiteSettings,
  type PublicMenuItem,
} from "@/server/services/public-menu.service";
import { listOpenRaffles } from "@/server/services/raffle.service";
import { getActiveSalesEvent } from "@/server/services/sales-event.service";

export const dynamic = "force-dynamic";

/**
 * Cardápio (RC2 — Slice C): deixa de ser catálogo geral e passa a ser REFEIÇÃO.
 *
 *   1. Monte seu Combo      (montadores — a decisão que mais fatura)
 *   2. Monte sua Marmita    (montador, disponibilidade derivada do dado)
 *   3. Encomende seu assado (frango, costela, suínos à la carte)
 *   4. Acompanhamentos (e bebidas, se houver)
 *
 * Congelados, Casa & Churrasco e Empório saíram daqui e vivem em `/emporio` — os
 * deep links antigos por família são redirecionados pra lá, sem link quebrado.
 */

/** Famílias que mudaram de casa: o link antigo leva ao Empório, sem 404 e sem loop. */
const FAMILIA_NO_EMPORIO: Record<string, string> = {
  CONGELADOS: "/emporio#congelados",
  CASA_CHURRASCO: "/emporio#casa-churrasco",
  EMPORIO: "/emporio",
};

export async function generateMetadata(): Promise<Metadata> {
  const [settings, menu] = await Promise.all([getSiteSettings(), getPublicMenu()]);
  const m = cardapioMerchandising(menu, PRODUTOS_DE_MONTADOR);
  const ogImage =
    [...m.combosProntos, ...m.assados].find((i) => i.imageUrl)?.imageUrl ??
    menu.find((c) => c.coverImageUrl)?.coverImageUrl ??
    "/logo.png";
  return {
    title: "Cardápio",
    description: `Combos, marmitas e assados da ${settings.businessName} — monte do seu jeito e agende a retirada ou entrega.`,
    alternates: { canonical: "/cardapio" },
    openGraph: {
      title: `Cardápio · ${settings.businessName}`,
      description: settings.siteSlogan ?? "Monte seu combo, sua marmita ou encomende seu assado.",
      images: [{ url: ogImage, alt: `Cardápio ${settings.businessName}` }],
    },
    twitter: { images: [ogImage] },
  };
}

/** Preço de entrada do montador de combo, derivado do catálogo real. */
function aPartirDeCombo(itens: PublicMenuItem[], tipo: MscTipo): number | null {
  const cents = Object.entries(MSC_CARNES)
    .filter(([nome, cfg]) => cfg.tipo === tipo && itens.some((i) => i.name === nome))
    .map(([, cfg]) => cfg.comboCents);
  return cents.length > 0 ? Math.min(...cents) : null;
}

export default async function CardapioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;

  // Deep links antigos (?familia=CONGELADOS, ?cat=CASA_CHURRASCO…) continuam funcionando:
  // agora levam ao Empório, onde essas famílias passaram a morar. Sem 404 e sem loop —
  // as famílias que continuam no cardápio (ASSADOS) simplesmente seguem aqui.
  const familia = typeof sp.familia === "string" ? sp.familia.toUpperCase() : null;
  const categoria = typeof sp.cat === "string" ? sp.cat.toUpperCase() : null;
  const destinoNoEmporio = FAMILIA_NO_EMPORIO[familia ?? ""] ?? FAMILIA_NO_EMPORIO[categoria ?? ""];
  if (destinoNoEmporio) redirect(destinoNoEmporio);

  const [menu, settings, openRaffles, activeEvent, kitchenSettings] = await Promise.all([
    getPublicMenu(),
    getSiteSettings(),
    listOpenRaffles(),
    getActiveSalesEvent(),
    prisma.settings.findUnique({
      where: { id: 1 },
      select: { kitchenHours: true, kitchenScheduleEnabled: true, kitchenSlotStepMinutes: true, kitchenScheduleWeeksAhead: true, kitchenCutoffHours: true },
    }),
  ]);

  const m = cardapioMerchandising(menu, PRODUTOS_DE_MONTADOR);
  const todosItens = menu.flatMap((c) => c.items);
  const fotoDe = (nome: string) => todosItens.find((i) => i.name === nome)?.imageUrl ?? null;

  // 1 — MONTE SEU COMBO (só Costela e Frango; Coxa/Sobrecoxa não é publicada ainda)
  const costelaCents = aPartirDeCombo(todosItens, "costela");
  const frangoCents = aPartirDeCombo(todosItens, "frango");
  const coxaCents = aPartirDeCombo(todosItens, "coxa");
  const montadoresCombo = [
    costelaCents !== null && {
      href: "/encomenda/combos?combo=costela",
      familia: "costela",
      titulo: "Combo Costela",
      descricao: "Costela assada + arroz, mandioca, farofa e maionese — você escolhe cada item.",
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
    coxaCents !== null && {
      href: "/encomenda/combos?combo=coxa",
      familia: "coxa",
      titulo: "Combo Coxa e Sobrecoxa",
      descricao: "Monte com 4 ou 6 unidades e escolha os acompanhamentos.",
      preco: `A partir de ${formatBRL(coxaCents / 100)}`,
      imagem: fotoDe("Coxa e Sobrecoxa — 6 un."),
    },
  ].filter(Boolean) as Array<{ href: string; familia: string; titulo: string; descricao: string; preco: string; imagem: string | null }>;

  // 2 — MONTE SUA MARMITA: existência e dia vêm do catálogo + horários da cozinha.
  const marmitas = m.resolvidosPorMontador.filter((i) => (MARMITA_PRODUTOS as readonly string[]).includes(i.name));
  const config = kitchenConfigFromSettings(kitchenSettings ?? {});
  const diasDaMarmita = diasDisponiveis(config.hours, marmitas);
  const labelDiaMarmita = diaLabel(diasDaMarmita);
  const avisoMarmita = avisoDeDias(diasDaMarmita);
  const precoMarmita = marmitas.length > 0 ? Math.min(...marmitas.map((i) => i.price)) : null;

  // 4 — acompanhamentos (título honesto: só cita bebida se houver bebida)
  const tituloSecao4 = tituloAcompanhamentos(m.acompanhamentos);

  return (
    <div className="space-y-10">
      <header className="space-y-2">
        <h1 className="font-serif text-4xl font-bold text-roxa-900">Cardápio</h1>
        <p className="text-sm text-slate-600">
          Como você quer resolver sua refeição?
          {settings.minimumOrderValue != null && settings.minimumOrderValue > 0 && (
            <> Pedido mínimo: <strong>{formatBRL(settings.minimumOrderValue)}</strong>.</>
          )}
        </p>
      </header>

      {/* Cozinha fechada agora: cardápio segue visível, pedido vira agendamento */}
      {settings.cardapioClosed && (
        <div className="flex items-start gap-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-amber-200 text-amber-700">
            <Clock className="h-5 w-5" aria-hidden />
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-serif text-base font-semibold text-amber-900">
              Cozinha fechada agora — mas você já pode montar seu pedido
            </p>
            <p className="mt-0.5 text-sm text-amber-800">
              {settings.cardapioClosedMessage ??
                "Escolha os itens normalmente. No fim, você agenda a data e o horário de retirada ou entrega."}
              {settings.kitchenHoursSummary && (<> Cozinha: <strong>{settings.kitchenHoursSummary}</strong>.</>)}
            </p>
          </div>
        </div>
      )}

      {/* Pré-venda ativa */}
      {activeEvent && (
        <Link href="/pre-venda" className="flex items-start gap-3 rounded-xl border-2 border-roxa-300 bg-roxa-50 p-4 transition hover:bg-roxa-100">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-roxa-200 text-roxa-700">
            <CalendarDays className="h-5 w-5" aria-hidden />
          </div>
          <div className="flex-1 min-w-0">
            <div className="inline-flex items-center rounded-full bg-roxa-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
              Pré-venda
            </div>
            <p className="mt-1 font-serif text-base font-semibold text-roxa-900">{activeEvent.name}</p>
            <p className="mt-0.5 text-[11px] text-roxa-700">
              Fecha em{" "}
              <strong>
                {new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(activeEvent.closesAt)}
              </strong>
            </p>
          </div>
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-roxa-700 px-3 py-1.5 text-xs font-semibold text-white">
            Ver pré-venda <ArrowRight className="h-3 w-3" aria-hidden />
          </span>
        </Link>
      )}

      {/* 1 — MONTE SEU COMBO */}
      {montadoresCombo.length > 0 && (
        <section aria-labelledby="monte-seu-combo" className="space-y-4">
          <div className="space-y-1">
            <h2 id="monte-seu-combo" className="font-serif text-2xl font-bold text-roxa-900">Monte seu combo</h2>
            <p className="text-sm text-slate-600">Escolha a carne e cada acompanhamento — o preço vai somando na hora.</p>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {montadoresCombo.map((c) => (
              <CommerceEntryCard key={c.familia} {...c} origem="cardapio" />
            ))}
          </div>

          {/* Combos prontos (SKU): quem não quer montar leva do jeito que já vem */}
          {m.combosProntos.length > 0 && (
            <div className="space-y-3 pt-2">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-roxa-700">Prefere o combo pronto?</h3>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {m.combosProntos.map((item) => (
                  <MenuItemCard key={`${item.kind}-${item.id}`} item={item} kitchenDaysLabel={settings.kitchenDaysLabel} />
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 2 — MONTE SUA MARMITA */}
      {marmitas.length > 0 && (
        <section aria-labelledby="monte-sua-marmita" className="space-y-4">
          <div className="space-y-1">
            <h2 id="monte-sua-marmita" className="font-serif text-2xl font-bold text-roxa-900">Monte sua marmita</h2>
            <p className="text-sm text-slate-600">
              Escolha a mistura e o que vai no pote — arroz, maionese, mandioca e farofa, do seu jeito.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <CommerceEntryCard
              href="/encomenda/marmitas"
              familia="marmita"
              origem="cardapio"
              titulo="Monte a sua marmita"
              descricao={`Mistura + acompanhamentos, preço fechado. Agende o seu ${labelDiaMarmita}.`}
              preco={precoMarmita !== null ? `A partir de ${formatBRL(precoMarmita)}` : null}
              imagem={marmitas[0]?.imageUrl ?? null}
              cta="Montar minha marmita"
              aviso={avisoMarmita}
            />
          </div>
        </section>
      )}

      {/* 3 — ENCOMENDE SEU ASSADO */}
      {m.assados.length > 0 && (
        <section aria-labelledby="assados" className="space-y-4">
          <div className="space-y-1">
            <h2 id="assados" className="font-serif text-2xl font-bold text-roxa-900">Encomende seu assado</h2>
            <p className="text-sm text-slate-600">Frango, costela e suínos à la carte — retirada ou entrega na data que você escolher.</p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {m.assados.map((item) => (
              <MenuItemCard key={`${item.kind}-${item.id}`} item={item} kitchenDaysLabel={settings.kitchenDaysLabel} />
            ))}
          </div>
        </section>
      )}

      {/* 4 — ACOMPANHAMENTOS (E BEBIDAS) */}
      {m.acompanhamentos.length > 0 && (
        <section aria-labelledby="acompanhamentos" className="space-y-4">
          <div className="space-y-1">
            <h2 id="acompanhamentos" className="font-serif text-2xl font-bold text-roxa-900">{tituloSecao4}</h2>
            <p className="text-sm text-slate-600">Para completar o pedido — ou levar só o que faltou.</p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {m.acompanhamentos.map((item) => (
              <MenuItemCard key={`${item.kind}-${item.id}`} item={item} kitchenDaysLabel={settings.kitchenDaysLabel} />
            ))}
          </div>
        </section>
      )}

      {/* Vitrine vazia (catálogo em preparação) */}
      {montadoresCombo.length === 0 && m.assados.length === 0 && m.acompanhamentos.length === 0 && (
        <div className="rounded-xl border border-dashed border-roxa-200 bg-white p-10 text-center text-sm text-slate-600">
          Cardápio em preparação. Volte em breve!
        </div>
      )}

      {/* Sorteios/rifas em andamento (só quando há) */}
      {openRaffles.length > 0 && (
        <section className="space-y-2">
          {openRaffles.map((r) => {
            const isPaid = r.ticketPriceCents > 0;
            const available = r.totalNumbers - r._count.entries;
            return (
              <Link key={r.id} href={`/sorteio/${r.id}`} className="flex items-center gap-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-4 transition hover:bg-amber-100">
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-amber-200 text-amber-700">
                  <Gift className="h-5 w-5" aria-hidden />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="inline-flex items-center rounded-full bg-amber-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                    {isPaid ? "Rifa" : "Sorteio grátis"}
                  </span>
                  <p className="mt-1 font-serif text-base font-semibold text-amber-900">{r.name}</p>
                  <p className="mt-0.5 text-[11px] text-amber-700">
                    {available} de {r.totalNumbers} {available === 1 ? "número disponível" : "números disponíveis"}
                  </p>
                </div>
                <span className="whitespace-nowrap rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white">
                  {isPaid ? "Comprar números →" : "Participar →"}
                </span>
              </Link>
            );
          })}
        </section>
      )}

      {/* Ponte para o Empório — onde mora o "levar para casa" */}
      <section className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50/60 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-700" aria-hidden>
            <Store className="h-5 w-5" />
          </span>
          <div>
            <h2 className="font-serif text-lg font-bold text-roxa-900">Procurando itens para ter em casa?</h2>
            <p className="text-sm text-slate-600">Congelados, queijos e doces de Minas, panelas de ferro e utensílios.</p>
          </div>
        </div>
        <Link
          href="/emporio"
          data-umami-event="category_click"
          data-umami-event-familia="EMPORIO"
          className="inline-flex shrink-0 items-center gap-2 rounded-md bg-amber-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-amber-700"
        >
          Ir para o Empório <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </section>
    </div>
  );
}
