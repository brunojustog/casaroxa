import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus, Inbox, ChefHat, Settings as SettingsIcon } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/ui/table";
import { auth } from "@/server/auth";
import { prisma } from "@/lib/prisma";
import { listToday, type OperationalActor } from "@/server/services/operational-order.service";
import { spDayKey } from "@/lib/operational-day";
import { fmtDayHeading } from "@/lib/pedido-format";
import { TodayCard } from "@/components/pedidos/TodayCard";
import { RefreshButton } from "@/components/pedidos/RefreshButton";

export const dynamic = "force-dynamic";

export default async function HojePage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const actor: OperationalActor = { userId: session.user.id, role: session.user.role };
  const isAdmin = session.user.role === "ADMIN";

  const now = new Date();
  const [result, settings] = await Promise.all([
    listToday(actor, now),
    prisma.settings.findUnique({ where: { id: 1 }, select: { cardapioClosed: true, cardapioClosedMessage: true } }),
  ]);
  const { today, overdue, review, completedTodayCount, counts, totalOrders, itemTotal } = result;
  const kitchenClosed = settings?.cardapioClosed ?? false;

  const Metric = ({ label, value, tone = "slate" }: { label: string; value: number; tone?: "slate" | "amber" | "roxa" }) => (
    <div className={`rounded-lg border px-3 py-2 ${tone === "amber" ? "border-amber-200 bg-amber-50" : tone === "roxa" ? "border-roxa-200 bg-roxa-50" : "border-slate-200 bg-white"}`}>
      <p className={`text-xl font-bold tabular-nums ${tone === "amber" ? "text-amber-700" : "text-slate-900"}`}>{value}</p>
      <p className="text-xs text-slate-500">{label}</p>
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Hoje"
        description={fmtDayHeading(spDayKey(now))}
        actions={
          <div className="flex items-center gap-2">
            <RefreshButton />
            <Link href="/pdv" className="inline-flex h-9 items-center gap-1.5 rounded-md bg-roxa-700 px-3 text-sm font-semibold text-white hover:bg-roxa-800">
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
          <Link href="/configuracoes" className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-roxa-700 hover:text-roxa-900">
            <SettingsIcon className="h-3 w-3" /> Gerenciar
          </Link>
        )}
      </div>

      {/* Resumo operacional (derivado do mesmo conjunto, sem query extra) */}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-7">
        <Metric label="Aguardando" value={counts.aguardando} />
        <Metric label="Em produção" value={counts.emProducao} />
        <Metric label="Prontos" value={counts.prontos} tone="roxa" />
        <Metric label="Em entrega" value={counts.emEntrega} />
        <Metric label="Atrasados" value={counts.atrasados} tone={counts.atrasados > 0 ? "amber" : "slate"} />
        <Metric label="Concluídos" value={completedTodayCount} />
        <Metric label="Revisão" value={counts.revisao} tone={counts.revisao > 0 ? "amber" : "slate"} />
      </div>

      {/* Revisão necessária (F1.1-UX / doc 131): registros com estados divergentes — diagnóstico humano, sem ação automática.
          Ficam FORA da fila ativa e dos concluídos (não somem, não duplicam). */}
      {review.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-amber-700">Revisão necessária ({review.length})</h2>
          <p className="text-xs text-slate-500">Registros com estados divergentes. Abra o pedido para ver o diagnóstico; nenhuma ação automática é oferecida.</p>
          <ul className="space-y-2">{review.map((it) => <TodayCard key={it.canonicalId} item={it} />)}</ul>
        </section>
      )}

      {/* Atrasados (destacado, topo — não somem) */}
      {overdue.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-amber-700">Atrasados ({overdue.length})</h2>
          <ul className="space-y-2">{overdue.map((it) => <TodayCard key={it.canonicalId} item={it} overdue />)}</ul>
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
                {overdue.length > 0 ? "Nenhum pedido para hoje além dos atrasados acima." : "Nenhum pedido para hoje."}
              </p>
              <Link href="/pdv" className="text-sm font-medium text-roxa-700 hover:text-roxa-900">Abrir o PDV</Link>
            </div>
          </EmptyState>
        ) : (
          <ul className="space-y-2">{today.map((it) => <TodayCard key={it.canonicalId} item={it} />)}</ul>
        )}
      </section>

      {totalOrders > 0 && (
        <p className="text-xs text-slate-400 tabular-nums">
          {totalOrders} {totalOrders === 1 ? "pedido ativo" : "pedidos ativos"} · {itemTotal} {itemTotal === 1 ? "item" : "itens"}
        </p>
      )}
    </div>
  );
}
