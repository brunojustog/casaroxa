import Link from "next/link";
import { Clock } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatBRL } from "@/lib/format";
import { fmtTime, fmtDayHeading } from "@/lib/pedido-format";
import { pedidoPathFromCanonicalId } from "@/lib/operational-order-url";
import { OPERATIONAL_STATUS, OPERATIONAL_PAYMENT, originLabel } from "@/lib/operational-registry";
import type { AgendaDay } from "@/server/services/operational-order.service";

/**
 * Um dia da Agenda (B2 / doc 97). Cabeçalho "Sábado, 5 de setembro" + cards cronológicos.
 * Itens com horário primeiro; "Sem horário definido" ao fim do dia (ponto 15). Mesmo card
 * em desktop e mobile — legível sem scroll horizontal (ponto 24). Read-only.
 */
export function AgendaDayGroup({ day }: { day: AgendaDay }) {
  return (
    <section className="space-y-2">
      <h2 className="sticky top-0 z-[1] bg-slate-50/80 py-1 text-sm font-semibold text-slate-700 backdrop-blur">
        {fmtDayHeading(day.dayKey)}
        <span className="ml-2 font-normal text-slate-400">
          {day.items.length} {day.items.length === 1 ? "pedido" : "pedidos"}
        </span>
      </h2>
      <ul className="space-y-2">
        {day.items.map((it) => (
          <li key={it.canonicalId}>
            <Link
              href={pedidoPathFromCanonicalId(it.canonicalId)}
              className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-3 shadow-sm hover:border-roxa-200 active:bg-slate-50"
            >
              <div className="flex w-14 shrink-0 flex-col items-center justify-center rounded-md bg-roxa-50 py-1 text-roxa-800">
                {it.hasScheduledTime ? (
                  <span className="text-sm font-bold tabular-nums">{fmtTime(it.fulfillmentAt!)}</span>
                ) : (
                  <Clock className="h-4 w-4 text-roxa-300" aria-label="Sem horário" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-slate-900">{it.customer.name ?? "Sem cliente"}</p>
                <p className="font-mono text-xs text-slate-500">
                  {it.displayNumber}<span className="mx-1.5">·</span>{originLabel(it.origin)}
                  {!it.hasScheduledTime && <span className="ml-1.5 text-slate-400">· sem horário</span>}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <StatusBadge registry={OPERATIONAL_STATUS} value={it.status} />
                  <StatusBadge registry={OPERATIONAL_PAYMENT} value={it.paymentStatus} />
                </div>
              </div>
              <div className="shrink-0 text-right">
                <p className="font-semibold tabular-nums text-slate-900">{formatBRL(it.totalAmount)}</p>
                <p className="text-xs text-slate-400 tabular-nums">{it.itemCount} {it.itemCount === 1 ? "item" : "itens"}</p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
