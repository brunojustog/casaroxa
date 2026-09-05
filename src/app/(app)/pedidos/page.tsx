import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus, Inbox, SearchX } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/ui/table";
import { auth } from "@/server/auth";
import {
  listOperationalOrders, type OperationalActor, type OperationalOrderFilters,
} from "@/server/services/operational-order.service";
import {
  OPERATIONAL_ORDER_STATUSES, OPERATIONAL_ORDER_ORIGINS, OPERATIONAL_PAYMENT_STATUSES,
  type OperationalOrderStatus, type OperationalOrderOrigin, type OperationalPaymentStatus,
} from "@/domain/operational-order";
import type { DayBucket } from "@/lib/operational-day";
import { OrderList } from "@/components/pedidos/OrderList";
import { PedidosFilters } from "./PedidosFilters";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 25;

type SP = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const pick = <T extends string>(v: string | undefined, allowed: readonly T[]): T | undefined =>
  v && (allowed as readonly string[]).includes(v) ? (v as T) : undefined;

export default async function PedidosPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const actor: OperationalActor = { userId: session.user.id, role: session.user.role };
  const isAdmin = session.user.role === "ADMIN";

  const sp = await searchParams;
  const bucket = pick(first(sp.periodo), ["today", "future", "history"] as const) as DayBucket | undefined;
  const status = pick(first(sp.status), OPERATIONAL_ORDER_STATUSES) as OperationalOrderStatus | undefined;
  const origin = pick(first(sp.origem), OPERATIONAL_ORDER_ORIGINS) as OperationalOrderOrigin | undefined;
  const payment = pick(first(sp.pagamento), OPERATIONAL_PAYMENT_STATUSES) as OperationalPaymentStatus | undefined;
  const search = first(sp.q)?.trim() || undefined;
  const page = Math.max(1, Number.parseInt(first(sp.page) ?? "1", 10) || 1);

  const filters: OperationalOrderFilters = {
    bucket,
    status: status ? [status] : undefined,
    origin: origin ? [origin] : undefined,
    payment: payment ? [payment] : undefined,
    search,
  };
  const hasFilters = !!(bucket || status || origin || payment || search);

  const { items, total } = await listOperationalOrders(
    filters, { offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE }, actor,
  );

  const qs = (p: number) => {
    const u = new URLSearchParams();
    if (search) u.set("q", search);
    if (bucket) u.set("periodo", bucket);
    if (status) u.set("status", status);
    if (payment) u.set("pagamento", payment);
    if (origin) u.set("origem", origin);
    if (p > 1) u.set("page", String(p));
    const s = u.toString();
    return s ? `/pedidos?${s}` : "/pedidos";
  };
  const hasNext = items.length === PAGE_SIZE;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Pedidos"
        description="Todos os atendimentos num só lugar — balcão, site, encomendas e pré-vendas."
        actions={
          <Link
            href="/pdv"
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-roxa-700 px-3 text-sm font-semibold text-white hover:bg-roxa-800"
          >
            <Plus className="h-3.5 w-3.5" /> Nova venda
          </Link>
        }
      />

      <PedidosFilters />

      {items.length === 0 ? (
        <EmptyState>
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            {hasFilters ? <SearchX className="h-8 w-8 text-slate-400" /> : <Inbox className="h-8 w-8 text-slate-400" />}
            <p className="text-sm text-slate-600">
              {hasFilters ? "Nenhum pedido corresponde aos filtros." : "Nenhum pedido encontrado."}
            </p>
            {hasFilters && (
              <Link href="/pedidos" className="text-sm font-medium text-roxa-700 hover:text-roxa-900">
                Limpar filtros
              </Link>
            )}
          </div>
        </EmptyState>
      ) : (
        <>
          <OrderList items={items} isAdmin={isAdmin} />
          <div className="flex items-center justify-between text-sm text-slate-500">
            <span className="tabular-nums">{total} {total === 1 ? "pedido" : "pedidos"} no total</span>
            <div className="flex items-center gap-2">
              {page > 1 ? (
                <Link href={qs(page - 1)} className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50">Anterior</Link>
              ) : (
                <span className="rounded-md border border-slate-200 px-3 py-1.5 text-slate-300">Anterior</span>
              )}
              <span className="tabular-nums">Página {page}</span>
              {hasNext ? (
                <Link href={qs(page + 1)} className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50">Próxima</Link>
              ) : (
                <span className="rounded-md border border-slate-200 px-3 py-1.5 text-slate-300">Próxima</span>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
