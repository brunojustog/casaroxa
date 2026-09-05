import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ArrowUpRight, AlertTriangle, CalendarClock, User } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { formatBRL } from "@/lib/format";
import { fmtDateTimeFull } from "@/lib/pedido-format";
import { auth } from "@/server/auth";
import { getOperationalOrder, type OperationalActor } from "@/server/services/operational-order.service";
import { canonicalIdFromPedidoPath, atendimentoHrefFromCanonicalId } from "@/lib/operational-order-url";
import { OPERATIONAL_STATUS, OPERATIONAL_PAYMENT, originLabel } from "@/lib/operational-registry";
import { deriveCapabilities } from "@/domain/operational-capabilities";
import { OrderActions } from "@/components/pedidos/OrderActions";

export const dynamic = "force-dynamic";

const DELIVERY_LABEL: Record<string, string> = { PICKUP: "Retirada no balcão", DELIVERY: "Entrega" };
const TIMELINE_LABEL: Record<string, string> = {
  criado: "Recebido", aprovado: "Aprovado", producao_atualizada: "Produção atualizada",
  concluido: "Concluído", cancelado: "Cancelado",
};

export default async function PedidoDetailPage({ params }: { params: Promise<{ kind: string; id: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const actor: OperationalActor = { userId: session.user.id, role: session.user.role };
  const isAdmin = session.user.role === "ADMIN";

  const { kind, id } = await params;
  const canonicalId = canonicalIdFromPedidoPath(kind, id);
  if (!canonicalId) notFound();

  const order = await getOperationalOrder(canonicalId, actor);
  if (!order) notFound();

  const atendimentoHref = atendimentoHrefFromCanonicalId(order.canonicalId);
  const capabilities = deriveCapabilities({
    status: order.status,
    kind: order.links.orderRequestId ? "orderRequest" : "sale",
    deliveryMode: order.deliveryMode,
    consistency: order.consistency,
    role: actor.role,
  });

  return (
    <div className="space-y-5">
      <Link href="/pedidos" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" /> Voltar aos pedidos
      </Link>

      <PageHeader
        title={`Pedido ${order.displayNumber}`}
        description={
          <span className="flex flex-wrap items-center gap-1.5">
            <StatusBadge registry={OPERATIONAL_STATUS} value={order.status} />
            <StatusBadge registry={OPERATIONAL_PAYMENT} value={order.paymentStatus} />
            <span className="text-slate-400">·</span>
            <span className="text-slate-500">{originLabel(order.origin)}</span>
          </span>
        }
        actions={
          <Link
            href={atendimentoHref}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-roxa-700 px-3 text-sm font-semibold text-white hover:bg-roxa-800"
          >
            Abrir atendimento <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        }
      />

      {/* Divergência — só ADMIN, discreto, sem jargão técnico (ponto 10) */}
      {isAdmin && order.consistency === "DIVERGENT" && (
        <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{order.divergence?.message ?? "Há uma inconsistência entre os registros deste pedido. Confira no atendimento antes de concluir."}</span>
        </div>
      )}

      {/* Barra de ações operacionais (B3) — via orchestrator; capabilities server-side */}
      {(capabilities.actions.length > 0 || (capabilities.blockedByDivergence && isAdmin)) && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <OrderActions canonicalId={order.canonicalId} capabilities={capabilities} variant="detail" />
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        {/* Coluna principal: itens */}
        <div className="space-y-4 md:col-span-2">
          <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="mb-3 text-sm font-semibold text-slate-900">Itens</h2>
            {order.items.length === 0 ? (
              <p className="text-sm text-slate-500">Sem itens registrados.</p>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Item</TH>
                    <TH className="text-center">Qtd</TH>
                    <TH className="text-right">Unit.</TH>
                    <TH className="text-right">Total</TH>
                  </TR>
                </THead>
                <TBody>
                  {order.items.map((it, i) => (
                    <TR key={i}>
                      <TD className="font-medium text-slate-900">
                        {it.description}
                        {it.notes && <p className="text-xs font-normal text-slate-500">{it.notes}</p>}
                      </TD>
                      <TD className="text-center tabular-nums">{it.quantity}</TD>
                      <TD className="text-right tabular-nums">{formatBRL(it.unitPrice)}</TD>
                      <TD className="text-right font-medium tabular-nums">{formatBRL(it.lineTotal)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
            <div className="mt-3 flex justify-end border-t border-slate-100 pt-3 text-sm">
              <span className="text-slate-500">Total&nbsp;</span>
              <span className="font-semibold tabular-nums text-slate-900">{formatBRL(order.totalAmount)}</span>
            </div>
          </section>

          {order.notes && (
            <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="mb-1 text-sm font-semibold text-slate-900">Observações</h2>
              <p className="whitespace-pre-wrap text-sm text-slate-600">{order.notes}</p>
            </section>
          )}
        </div>

        {/* Coluna lateral: cliente / entrega / pagamento / histórico */}
        <div className="space-y-4">
          <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <User className="h-4 w-4 text-slate-400" /> Cliente
            </h2>
            <p className="text-sm font-medium text-slate-900">{order.customer.name ?? "Sem cliente"}</p>
            {order.customer.phone && <p className="text-sm text-slate-500">{order.customer.phone}</p>}
          </section>

          <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <CalendarClock className="h-4 w-4 text-slate-400" /> Retirada / entrega
            </h2>
            <p className="text-sm text-slate-700">
              {order.fulfillmentAt ? fmtDateTimeFull(order.fulfillmentAt) : "Sem data definida"}
            </p>
            {order.deliveryMode && (
              <p className="mt-0.5 text-sm text-slate-500">{DELIVERY_LABEL[order.deliveryMode] ?? order.deliveryMode}</p>
            )}
          </section>

          <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="mb-2 text-sm font-semibold text-slate-900">Pagamento</h2>
            <StatusBadge registry={OPERATIONAL_PAYMENT} value={order.paymentStatus} />
            <p className="mt-2 text-sm text-slate-500">
              Total <span className="font-medium tabular-nums text-slate-900">{formatBRL(order.totalAmount)}</span>
            </p>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="mb-2 text-sm font-semibold text-slate-900">Histórico</h2>
            <ol className="space-y-2">
              {order.timeline.map((e, i) => (
                <li key={i} className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="text-slate-700">{TIMELINE_LABEL[e.key] ?? e.key}</span>
                  <span className="shrink-0 text-xs text-slate-400 tabular-nums">{fmtDateTimeFull(e.at)}</span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}
