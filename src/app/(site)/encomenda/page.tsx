import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Beef, CalendarClock, Package, Snowflake, TreePine, UtensilsCrossed, Users } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getPublicMenu, getSiteSettings } from "@/server/services/public-menu.service";
import { kitchenConfigFromSettings } from "@/lib/kitchen-schedule";
import { MARMITA_PRODUTOS } from "@/domain/monte-sua-marmita";
import { PRODUTOS_DE_MONTADOR } from "@/domain/montadores";
import { avisoDeDias, diasDisponiveis } from "@/domain/kitchen-copy";
import { encomendaAssadosCatalog } from "@/domain/merchandising";
import { diaLegivel, prazoFechado, prazosDeNatal } from "@/domain/natal";
import { leadTimeMinimumText } from "@/domain/lead-time";
import { HubPortaCard } from "@/components/public/encomenda/HubPortaCard";
import { PedidoEventoForm } from "@/components/public/encomenda/PedidoEventoForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Fazer encomenda",
  description:
    "Escolha como quer encomendar: monte um combo, monte sua marmita, peça vários itens para outro dia ou fale com a gente sobre um pedido maior.",
};

/**
 * HUB de encomenda (RC3-A §4).
 *
 * Antes esta página era um SEGUNDO catálogo geral — 21 produtos, incluindo os 12
 * congelados que o RC2 mudou de endereço comercial para o Empório. Agora ela só faz
 * uma pergunta e oferece quatro caminhos; o catálogo avançado mudou para
 * `/encomenda/assados`, com as mesmas capacidades (§3).
 */
export default async function EncomendaHubPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;

  // Compatibilidade dura do link divulgado `/encomenda?ponto=lencois` (RC3-A.1 §1).
  //
  // O destino preserva a INTENÇÃO, não o formato antigo da rota: o modo PONTO sempre
  // vendeu só CONGELADOS (provado contra o código anterior — era literalmente
  // `catalog.filter(it => it.category === "CONGELADOS")`), e o RC2 mudou essa família
  // de casa comercial para o Empório. Mandar o cliente para `/encomenda/assados` seria
  // um pulo a mais até um catálogo inevitavelmente vazio; o fluxo que realmente atende
  // um ponto parceiro é o do Empório.
  const ponto = typeof sp.ponto === "string" ? sp.ponto : null;
  if (ponto) redirect(`/emporio/encomenda?ponto=${encodeURIComponent(ponto)}`);

  const [menu, settings, settingsRow] = await Promise.all([
    getPublicMenu(),
    getSiteSettings(),
    // Uma leitura só de Settings: horário da cozinha (aviso do dia da marmita) e
    // antecedência mínima vêm da mesma linha.
    prisma.settings.findUnique({
      where: { id: 1 },
      select: {
        kitchenHours: true,
        kitchenScheduleEnabled: true,
        kitchenSlotStepMinutes: true,
        kitchenScheduleWeeksAhead: true,
        kitchenCutoffHours: true,
        orderLeadTimeHours: true,
      },
    }),
  ]);

  const catalogo = encomendaAssadosCatalog(menu, PRODUTOS_DE_MONTADOR);
  const config = kitchenConfigFromSettings(settingsRow ?? {});
  const marmitas = catalogo.foraDoFluxo.montador.filter((i) =>
    (MARMITA_PRODUTOS as readonly string[]).includes(i.name),
  );
  const avisoMarmita = marmitas.length > 0 ? avisoDeDias(diasDisponiveis(config.hours, marmitas)) : null;
  const temCongelados = catalogo.foraDoFluxo.prateleira.length > 0;
  const antecedencia = leadTimeMinimumText(settingsRow?.orderLeadTimeHours ?? 0);

  // Porta do Natal: aparece só enquanto algum prazo do panfleto ainda está aberto. Depois
  // de 20/12 ela sai do hub sozinha — oferecer um caminho que só sabe dizer "encerrado"
  // é fazer o cliente clicar pra levar não.
  const ANO_NATAL = 2026;
  const prazosNatal = prazosDeNatal(ANO_NATAL);
  const natalAberto = prazosNatal.some((p) => !prazoFechado(p.chave, new Date(), ANO_NATAL));
  const avisoNatal = natalAberto
    ? `Encomende até ${prazosNatal
        .filter((p) => !prazoFechado(p.chave, new Date(), ANO_NATAL))
        .map((p) => `${diaLegivel(p.ate)} (${p.titulo.toLowerCase()})`)
        .join(" · ")}`
    : null;

  return (
    <div className="space-y-8">
      <header className="space-y-3 rounded-xl border-2 border-roxa-200 bg-roxa-50/60 p-5">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-roxa-700 px-3 py-0.5 text-xs font-bold uppercase tracking-wider text-white">
          <Package className="h-3 w-3" />
          Encomenda
        </div>
        <h1 className="font-serif text-2xl font-bold text-roxa-900">
          O que você quer encomendar?
        </h1>
        <p className="text-sm text-slate-700">
          Escolha por onde começar — cada caminho leva a um jeito diferente de montar o
          seu pedido.
        </p>
        {antecedencia && (
          <p className="inline-flex items-center gap-1 text-xs text-roxa-800">
            <CalendarClock className="h-3 w-3" />
            Pedido com <strong>{antecedencia}</strong> de antecedência.
          </p>
        )}
      </header>

      <div className="grid gap-4 md:grid-cols-2">
        {natalAberto && (
          <HubPortaCard
            href="/encomenda/natal"
            icone={TreePine}
            titulo="Encomendas de Natal"
            descricao="Tortas salgadas, doces na travessa, frangos desossados, rocamboles e a costela no bafo."
            destino="natal"
            cta="Ver o cardápio de Natal"
            aviso={avisoNatal}
          />
        )}
        <HubPortaCard
          href="/encomenda/combos"
          icone={UtensilsCrossed}
          titulo="Monte seu combo"
          descricao="Escolha a carne e personalize os acompanhamentos. Preço fechado."
          destino="combo"
          cta="Montar meu combo"
        />
        <HubPortaCard
          href="/encomenda/marmitas"
          icone={Package}
          titulo="Monte a sua marmita"
          descricao="Escolha a mistura e o que vai — ou não vai — em cada marmita."
          destino="marmita"
          cta="Montar minha marmita"
          aviso={avisoMarmita}
        />
        <HubPortaCard
          href="/encomenda/assados"
          icone={Beef}
          titulo="Carnes e assados"
          descricao="Para encomendar vários itens de uma vez, na data que você escolher."
          destino="assados"
          cta="Escolher os itens"
        />
        <HubPortaCard
          href="#evento"
          icone={Users}
          titulo="Pedido maior ou evento"
          descricao="Aniversário, confraternização, almoço grande — conte o que precisa e a gente combina."
          destino="evento"
          cta="Falar com a gente"
        />
      </div>

      {temCongelados && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
          <Snowflake className="h-4 w-4 shrink-0 text-slate-500" aria-hidden />
          Procurando congelados, queijos e doces?
          <Link
            href="/emporio#congelados"
            className="font-semibold text-roxa-700 underline underline-offset-2 hover:text-roxa-900"
          >
            Eles moram no Empório
          </Link>
        </p>
      )}

      <section id="evento" className="scroll-mt-24 space-y-4 rounded-xl border-2 border-roxa-200 bg-white p-5">
        <div className="space-y-1">
          <h2 className="font-serif text-xl font-bold text-roxa-900">
            Pedido maior ou evento
          </h2>
          <p className="text-sm text-slate-600">
            Preencha os dados e continue no WhatsApp — a conversa já começa com tudo o que
            precisamos saber.
          </p>
        </div>
        <PedidoEventoForm whatsappNumber={settings.whatsappNumber} />
      </section>
    </div>
  );
}
