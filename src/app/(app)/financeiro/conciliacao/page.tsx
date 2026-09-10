import { redirect } from "next/navigation";
import Link from "next/link";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/table";
import { auth } from "@/server/auth";
import { listReconciliationCases } from "@/server/services/payment-reconciliation.service";
import { formatBRL, formatDateTime } from "@/lib/format";
import { ReviewCaseButton } from "@/components/financeiro/ReviewCaseButton";

export const dynamic = "force-dynamic";

const TYPE_LABEL: Record<string, string> = {
  CANCELLED_SALE_WITH_RECEIPT: "Venda cancelada com recibo",
  PROVIDER_AMOUNT_MISMATCH: "Valor divergente do provedor",
  MANUAL_RECEIPT_UNVERIFIED: "Recibo manual sem comprovação",
  OVERPAYMENT: "Pagamento acima do devido",
};
const ACTION_LABEL: Record<string, string> = {
  REVIEW: "Revisar",
  VERIFY_EVIDENCE: "Verificar comprovante",
  DECIDE_DISPOSITION: "Decidir tratamento",
};

// PAY-12/DATA-030 (schema61, doc 182) — Financeiro → Pendências de conciliação. Slice v1: SÓ leitura + marcar em
// análise (ADMIN). Nenhuma ação move dinheiro; nada aqui afirma "devolvido/aceito" (refund é slice futuro).
export default async function ConciliacaoPage() {
  const session = await auth();
  const isAdmin = session?.user?.role === "ADMIN";
  if (!session?.user) redirect("/login");

  const cases = await listReconciliationCases();
  const open = cases.filter((c) => c.status === "OPEN");
  const review = cases.filter((c) => c.status === "UNDER_REVIEW");

  return (
    <div className="space-y-5">
      <PageHeader
        title="Conciliação financeira"
        description="Pendências onde um recebimento existe mas não é uma liquidação normal da venda. Registrar aqui NÃO devolve dinheiro nem aceita pagamento — apenas acompanha a pendência."
      />

      {cases.length === 0 && (
        <Card><CardContent className="py-10"><EmptyState>Nenhuma pendência de conciliação.</EmptyState></CardContent></Card>
      )}

      {open.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-slate-700">Abertas ({open.length})</h2>
          <div className="space-y-2">{open.map((c) => <CaseRow key={c.id} c={c} isAdmin={isAdmin} />)}</div>
        </section>
      )}
      {review.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-slate-700">Em análise ({review.length})</h2>
          <div className="space-y-2">{review.map((c) => <CaseRow key={c.id} c={c} isAdmin={isAdmin} />)}</div>
        </section>
      )}
    </div>
  );
}

type CaseItem = Awaited<ReturnType<typeof listReconciliationCases>>[number];

function CaseRow({ c, isAdmin }: { c: CaseItem; isAdmin: boolean }) {
  const expected = c.expectedAmountAtDetection;
  const observed = c.observedAmountAtDetection;
  const delta = expected != null && observed != null ? Number(observed) - Number(expected) : null;
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-slate-900">{TYPE_LABEL[c.type] ?? c.type}</span>
            <Link href={`/vendas/${c.sale.id}`} className="text-sm text-purple-700 hover:underline">Venda #{c.sale.number}</Link>
            <Badge tone={c.status === "OPEN" ? "warning" : "neutral"}>{c.status === "OPEN" ? "Aberta" : "Em análise"}</Badge>
            {c.origin === "BACKFILL" && <Badge tone="neutral">histórico</Badge>}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Ação: {ACTION_LABEL[c.requiredAction] ?? c.requiredAction}
            {observed != null && ` · recebido ${formatBRL(Number(observed))}`}
            {expected != null && ` · esperado ${formatBRL(Number(expected))}`}
            {delta != null && delta !== 0 && ` · diferença ${formatBRL(delta)}`}
            {" · detectado "}{formatDateTime(c.detectedAt)}
          </p>
          {c.reviewNote && <p className="mt-1 text-xs italic text-slate-500">Nota: {c.reviewNote}</p>}
        </div>
        {isAdmin && c.status === "OPEN" && <ReviewCaseButton caseId={c.id} />}
      </CardContent>
    </Card>
  );
}
