import Link from "next/link";
import { AlertTriangle, CalendarClock } from "lucide-react";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatBRL } from "@/lib/format";
import { fmtDateTime } from "@/lib/pedido-format";
import { pedidoPathFromCanonicalId } from "@/lib/operational-order-url";
import { OPERATIONAL_STATUS, OPERATIONAL_PAYMENT, originLabel } from "@/lib/operational-registry";
import type { OperationalOrderListItem } from "@/server/services/operational-order.service";

/**
 * Lista de Pedidos (B2 / doc 97). Read-only. O usuário vê "Pedido #.../ER-..." e status
 * humanos — nunca Sale/OrderRequest. Desktop: tabela; mobile: cards com área de toque
 * confortável (ponto 23). Divergência é sinalizada discretamente só p/ ADMIN (ponto 10).
 */
export function OrderList({ items, isAdmin }: { items: OperationalOrderListItem[]; isAdmin: boolean }) {
  return (
    <>
      {/* Desktop */}
      <div className="hidden md:block">
        <Table>
          <THead>
            <TR>
              <TH>Pedido</TH>
              <TH>Cliente</TH>
              <TH>Quando</TH>
              <TH className="text-center">Itens</TH>
              <TH className="text-right">Total</TH>
              <TH>Status</TH>
              <TH>Pagamento</TH>
              <TH>Origem</TH>
            </TR>
          </THead>
          <TBody>
            {items.map((it) => (
              <TR key={it.canonicalId}>
                <TD className="font-mono text-xs">
                  <Link href={pedidoPathFromCanonicalId(it.canonicalId)} className="font-semibold text-roxa-700 hover:text-roxa-900">
                    {it.displayNumber}
                  </Link>
                  {isAdmin && it.consistency === "DIVERGENT" && (
                    <AlertTriangle className="ml-1 inline h-3.5 w-3.5 text-amber-500" aria-label="Inconsistência entre registros" />
                  )}
                </TD>
                <TD className="font-medium text-slate-900">
                  {it.customer.name ?? <span className="text-slate-400">Sem cliente</span>}
                </TD>
                <TD className="whitespace-nowrap text-xs text-slate-600 tabular-nums">
                  {it.fulfillmentAt ? fmtDateTime(it.fulfillmentAt) : <span className="text-slate-400">Sem data</span>}
                </TD>
                <TD className="text-center tabular-nums">{it.itemCount}</TD>
                <TD className="text-right font-medium tabular-nums">{formatBRL(it.totalAmount)}</TD>
                <TD><StatusBadge registry={OPERATIONAL_STATUS} value={it.status} /></TD>
                <TD><StatusBadge registry={OPERATIONAL_PAYMENT} value={it.paymentStatus} /></TD>
                <TD className="text-xs text-slate-500">{originLabel(it.origin)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>

      {/* Mobile */}
      <ul className="space-y-2 md:hidden">
        {items.map((it) => (
          <li key={it.canonicalId}>
            <Link
              href={pedidoPathFromCanonicalId(it.canonicalId)}
              className="block rounded-lg border border-slate-200 bg-white p-3 shadow-sm active:bg-slate-50"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-slate-900">
                    {it.customer.name ?? "Sem cliente"}
                  </p>
                  <p className="font-mono text-xs text-slate-500">
                    {it.displayNumber}
                    {isAdmin && it.consistency === "DIVERGENT" && (
                      <AlertTriangle className="ml-1 inline h-3 w-3 text-amber-500" aria-label="Inconsistência" />
                    )}
                    <span className="mx-1.5">·</span>
                    {originLabel(it.origin)}
                  </p>
                </div>
                <span className="shrink-0 text-right font-semibold tabular-nums text-slate-900">
                  {formatBRL(it.totalAmount)}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <StatusBadge registry={OPERATIONAL_STATUS} value={it.status} />
                <StatusBadge registry={OPERATIONAL_PAYMENT} value={it.paymentStatus} />
              </div>
              <p className="mt-2 flex items-center gap-1 text-xs text-slate-500 tabular-nums">
                <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                {it.fulfillmentAt ? fmtDateTime(it.fulfillmentAt) : "Sem data definida"}
                <span className="mx-1">·</span>
                {it.itemCount} {it.itemCount === 1 ? "item" : "itens"}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
