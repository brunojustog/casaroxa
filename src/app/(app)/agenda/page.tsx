import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarCheck2, CalendarDays } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/ui/table";
import { auth } from "@/server/auth";
import { listAgenda, type OperationalActor } from "@/server/services/operational-order.service";
import { AgendaDayGroup } from "@/components/pedidos/AgendaDayGroup";

export const dynamic = "force-dynamic";

export default async function AgendaPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const actor: OperationalActor = { userId: session.user.id, role: session.user.role };
  const isAdmin = session.user.role === "ADMIN";

  const { days, totalOrders, itemTotal } = await listAgenda(actor);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Agenda"
        description="O que vem pela frente — encomendas e pré-vendas com data futura, dia a dia."
        actions={
          isAdmin ? (
            <Link
              href="/pre-vendas"
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <CalendarCheck2 className="h-3.5 w-3.5" /> Gerenciar pré-vendas
            </Link>
          ) : undefined
        }
      />

      {days.length === 0 ? (
        <EmptyState>
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <CalendarDays className="h-8 w-8 text-slate-400" />
            <p className="text-sm text-slate-600">Nenhum pedido agendado para os próximos dias.</p>
          </div>
        </EmptyState>
      ) : (
        <>
          {/* Resumo de capacidade — derivável sem N+1 (ponto 16) */}
          <div className="flex flex-wrap gap-4 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm shadow-sm">
            <span className="text-slate-500">
              <strong className="text-slate-900 tabular-nums">{totalOrders}</strong> {totalOrders === 1 ? "pedido" : "pedidos"} agendados
            </span>
            <span className="text-slate-500">
              <strong className="text-slate-900 tabular-nums">{itemTotal}</strong> {itemTotal === 1 ? "item" : "itens"} no total
            </span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-500 tabular-nums">{days.length} {days.length === 1 ? "dia" : "dias"}</span>
          </div>

          <div className="space-y-5">
            {days.map((day) => <AgendaDayGroup key={day.dayKey} day={day} />)}
          </div>
        </>
      )}
    </div>
  );
}
