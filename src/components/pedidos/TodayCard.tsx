import Link from "next/link";
import { Clock, AlertTriangle } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatBRL } from "@/lib/format";
import { fmtTime } from "@/lib/pedido-format";
import { pedidoPathFromCanonicalId } from "@/lib/operational-order-url";
import { OPERATIONAL_STATUS, OPERATIONAL_PAYMENT, originLabel } from "@/lib/operational-registry";
import type { TodayItem } from "@/server/services/operational-order.service";
import { OrderActions } from "./OrderActions";

const DELIVERY_SHORT: Record<string, string> = { PICKUP: "Retirada", DELIVERY: "Entrega" };

/**
 * Card do cockpit /hoje (B3 / doc 101). Mobile-first: info clicável (→ detalhe) + ação primária
 * destacada e com área de toque confortável. Nunca expõe Sale/OrderRequest. Read-model + capabilities.
 */
export function TodayCard({ item, overdue = false }: { item: TodayItem; overdue?: boolean }) {
  const ref = item.fulfillmentAt ?? item.createdAt;
  const delivery = item.deliveryMode ? DELIVERY_SHORT[item.deliveryMode] : null;

  return (
    <li className={`rounded-lg border bg-white p-3 shadow-sm ${overdue ? "border-amber-300" : "border-slate-200"}`}>
      <div className="flex items-start justify-between gap-3">
        <Link href={pedidoPathFromCanonicalId(item.canonicalId)} className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded bg-roxa-50 px-1.5 py-0.5 text-xs font-bold tabular-nums text-roxa-800">
              <Clock className="h-3 w-3" />{fmtTime(ref)}
            </span>
            {overdue && (
              <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                <AlertTriangle className="h-3 w-3" /> Atrasado
              </span>
            )}
            <p className="truncate font-semibold text-slate-900">{item.customer.name ?? "Sem cliente"}</p>
          </div>
          <p className="font-mono text-xs text-slate-500">
            {item.displayNumber}<span className="mx-1.5">·</span>{originLabel(item.origin)}
            {delivery && <><span className="mx-1.5">·</span>{delivery}</>}
          </p>
          <p className="mt-0.5 truncate text-sm text-slate-600">{item.itemSummary}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <StatusBadge registry={OPERATIONAL_STATUS} value={item.status} />
            <StatusBadge registry={OPERATIONAL_PAYMENT} value={item.paymentStatus} />
          </div>
        </Link>
        <span className="shrink-0 font-semibold tabular-nums text-slate-900">{formatBRL(item.totalAmount)}</span>
      </div>

      <div className="mt-3">
        <OrderActions canonicalId={item.canonicalId} capabilities={item.capabilities} variant="card" />
      </div>
    </li>
  );
}
