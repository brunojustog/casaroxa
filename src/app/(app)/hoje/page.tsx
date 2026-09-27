import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus, Inbox, ChefHat, Settings as SettingsIcon, X } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/ui/table";
import { auth } from "@/server/auth";
import { prisma } from "@/lib/prisma";
import { listToday, type OperationalActor } from "@/server/services/operational-order.service";
import { spDayKey } from "@/lib/operational-day";
import { fmtDayHeading } from "@/lib/pedido-format";
import { TodayCard } from "@/components/pedidos/TodayCard";
import { RefreshButton } from "@/components/pedidos/RefreshButton";
import {
  contarHoje,
  filtrarHoje,
  lerFiltro,
  ROTULO_DO_FILTRO,
  type FiltroDeHoje,
} from "@/domain/hoje-filtro";

export const dynamic = "force-dynamic";

/**
 * Cockpit HOJE.
 *
 * Os sete cartões do topo são FILTRO, não só placar: clicar mostra exatamente os pedidos
 * daquele número, clicar de novo limpa.
 *
 * O filtro vive na URL (`/hoje?status=prontos`) em vez de em estado de cliente, e isso é
 * decisão, não acaso: a tela é usada em dias de pico, às vezes em mais de um aparelho, e
 * um link que abre já filtrado vale mais que um clique que se perde no refresh. Também
 * funciona sem JavaScript — a página é server component e já era `force-dynamic`.
 */
export default async function HojePage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const actor: OperationalActor = { userId: session.user.id, role: session.user.role };
  const isAdmin = session.user.role === "ADMIN";

  const { status } = await searchParams;
  const filtro = lerFiltro(status);

  const now = new Date();
  const [result, settings] = await Promise.all([
    listToday(actor, now),
    prisma.settings.findUnique({
      where: { id: 1 },
      select: { cardapioClosed: true, cardapioClosedMessage: true },
    }),
  ]);
  const { today, overdue, review, completedToday, totalOrders, itemTotal } = result;
  const kitchenClosed = settings?.cardapioClosed ?? false;

  const listas = { today, overdue, review, completedToday };
  const filtrados = filtro ? filtrarHoje(listas, filtro) : [];

  const Metric = ({
    chave,
    tone = "slate",
  }: {
    chave: FiltroDeHoje;
    tone?: "slate" | "amber" | "roxa";
  }) => {
    const valor = contarHoje(listas, chave);
    const ativo = filtro === chave;
    // Clicar no cartão ativo limpa o filtro — o mesmo gesto liga e desliga.
    const href = ativo ? "/hoje" : `/hoje?status=${chave}`;
    const alerta = tone === "amber" && valor > 0;
    return (
      <Link
        href={href}
        aria-current={ativo ? "true" : undefined}
        title={ativo ? `Mostrar todos (limpar filtro de ${ROTULO_DO_FILTRO[chave]})` : `Ver só: ${ROTULO_DO_FILTRO[chave]}`}
        className={`block rounded-lg border px-3 py-2 transition hover:border-roxa-400 hover:shadow-sm ${
          ativo
            ? "border-roxa-600 bg-roxa-50 ring-2 ring-roxa-600"
            : alerta
              ? "border-amber-200 bg-amber-50"
              : tone === "roxa"
                ? "border-roxa-200 bg-roxa-50"
                : "border-slate-200 bg-white"
        }`}
      >
        <p className={`text-xl font-bold tabular-nums ${alerta ? "text-amber-700" : "text-slate-900"}`}>
          {valor}
        </p>
        <p className="text-xs text-slate-500">{ROTULO_DO_FILTRO[chave]}</p>
      </Link>
    );
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Hoje"
        description={fmtDayHeading(spDayKey(now))}
        actions={
          <div className="flex items-center gap-2">
            <RefreshButton />
            <Link
              href="/pdv"
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-roxa-700 px-3 text-sm font-semibold text-white hover:bg-roxa-800"
            >
              <Plus className="h-3.5 w-3.5" /> Nova venda
            </Link>
          </div>
        }
      />

      {/* Status da cozinha (read-only) + gerenciar (ADMIN) */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm shadow-sm">
        <ChefHat className={`h-4 w-4 ${kitchenClosed ? "text-red-500" : "text-emerald-600"}`} />
        <span className={`font-semibold ${kitchenClosed ? "text-red-700" : "text-emerald-700"}`}>
          {kitchenClosed ? "Cozinha fechada" : "Cozinha aberta"}
        </span>
        {kitchenClosed && settings?.cardapioClosedMessage && (
          <span className="text-slate-500">— {settings.cardapioClosedMessage}</span>
        )}
        {isAdmin && (
          <Link
            href="/configuracoes"
            className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-roxa-700 hover:text-roxa-900"
          >
            <SettingsIcon className="h-3 w-3" /> Gerenciar
          </Link>
        )}
      </div>

      {/* Resumo operacional — cada cartão é um filtro. Contador e lista saem da MESMA
          função (`src/domain/hoje-filtro.ts`), então não podem discordar. */}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-7">
        <Metric chave="aguardando" />
        <Metric chave="producao" />
        <Metric chave="prontos" tone="roxa" />
        <Metric chave="entrega" />
        <Metric chave="atrasados" tone="amber" />
        <Metric chave="concluidos" />
        <Metric chave="revisao" tone="amber" />
      </div>

      {filtro ? (
        /* ---- Com filtro: UMA lista, e uma saída sempre visível ---- */
        <section className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-roxa-200 bg-roxa-50 px-3 py-2">
            <span className="text-sm font-semibold text-roxa-900">
              {ROTULO_DO_FILTRO[filtro]} ({filtrados.length})
            </span>
            <Link
              href="/hoje"
              className="ml-auto inline-flex items-center gap-1 rounded-md border border-roxa-300 bg-white px-2 py-1 text-xs font-medium text-roxa-800 hover:bg-roxa-100"
            >
              <X className="h-3 w-3" /> Limpar filtro
            </Link>
          </div>

          {filtrados.length === 0 ? (
            <EmptyState>
              <div className="flex flex-col items-center gap-3 py-6 text-center">
                <Inbox className="h-8 w-8 text-slate-400" />
                <p className="text-sm text-slate-600">
                  Nenhum pedido em “{ROTULO_DO_FILTRO[filtro]}” agora.
                </p>
                <Link href="/hoje" className="text-sm font-medium text-roxa-700 hover:text-roxa-900">
                  Ver todos os pedidos de hoje
                </Link>
              </div>
            </EmptyState>
          ) : (
            <ul className="space-y-2">
              {filtrados.map((it) => (
                <TodayCard
                  key={it.canonicalId}
                  item={it}
                  overdue={filtro === "atrasados" || overdue.some((o) => o.canonicalId === it.canonicalId)}
                />
              ))}
            </ul>
          )}
        </section>
      ) : (
        /* ---- Sem filtro: exatamente a tela de antes ---- */
        <>
          {/* Revisão necessária (F1.1-UX / doc 131): registros com estados divergentes — diagnóstico humano, sem ação automática.
              Ficam FORA da fila ativa e dos concluídos (não somem, não duplicam). */}
          {review.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold text-amber-700">Revisão necessária ({review.length})</h2>
              <p className="text-xs text-slate-500">
                Registros com estados divergentes. Abra o pedido para ver o diagnóstico; nenhuma ação automática é oferecida.
              </p>
              <ul className="space-y-2">
                {review.map((it) => (
                  <TodayCard key={it.canonicalId} item={it} />
                ))}
              </ul>
            </section>
          )}

          {/* Atrasados (destacado, topo — não somem) */}
          {overdue.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold text-amber-700">Atrasados ({overdue.length})</h2>
              <ul className="space-y-2">
                {overdue.map((it) => (
                  <TodayCard key={it.canonicalId} item={it} overdue />
                ))}
              </ul>
            </section>
          )}

          {/* Fila de hoje */}
          <section className="space-y-2">
            {overdue.length > 0 && <h2 className="text-sm font-semibold text-slate-700">Hoje ({today.length})</h2>}
            {today.length === 0 ? (
              <EmptyState>
                <div className="flex flex-col items-center gap-3 py-6 text-center">
                  <Inbox className="h-8 w-8 text-slate-400" />
                  <p className="text-sm text-slate-600">
                    {overdue.length > 0
                      ? "Nenhum pedido para hoje além dos atrasados acima."
                      : "Nenhum pedido para hoje."}
                  </p>
                  <Link href="/pdv" className="text-sm font-medium text-roxa-700 hover:text-roxa-900">
                    Abrir o PDV
                  </Link>
                </div>
              </EmptyState>
            ) : (
              <ul className="space-y-2">
                {today.map((it) => (
                  <TodayCard key={it.canonicalId} item={it} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {totalOrders > 0 && (
        <p className="text-xs text-slate-400 tabular-nums">
          {totalOrders} {totalOrders === 1 ? "pedido ativo" : "pedidos ativos"} · {itemTotal}{" "}
          {itemTotal === 1 ? "item" : "itens"}
        </p>
      )}
    </div>
  );
}
