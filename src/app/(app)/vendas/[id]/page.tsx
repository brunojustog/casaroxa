import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { SaleStatus } from "@prisma/client";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SaleHeaderEditor } from "@/components/sales/SaleHeaderEditor";
import { SaleItemsEditor } from "@/components/sales/SaleItemsEditor";
import { SalePaymentsEditor } from "@/components/sales/SalePaymentsEditor";
import { SaleStatusBar } from "@/components/sales/SaleStatusBar";
import { SaleProgressBar } from "@/components/sales/SaleProgressBar";
import { SendNpsButton } from "@/components/sales/SendNpsButton";
import { ReprintCupomButton } from "@/components/sales/ReprintCupomButton";
import { PrintPedidoButton } from "@/components/sales/PrintPedidoButton";
import {
  getSaleById,
  listActiveCombosForSale,
  listActiveProductsForSale,
} from "@/server/services/sales.service";
import { getSettings } from "@/server/services/settings.service";
import { getOnlinePaymentBySaleId } from "@/server/services/payment.service";
import { getNonTerminalOperation } from "@/server/services/payment-operation.service";
import { SALE_STATUS_LABEL } from "@/lib/enums";
import { formatBRL, formatDateTime } from "@/lib/format";
import { toDecimal } from "@/lib/decimal";
import { classifyCancelledReceipt, isStalePayableCharge } from "@/domain/payable";
import { auth } from "@/server/auth";
import { prisma } from "@/lib/prisma";
import { ChargeSyncPanel } from "@/components/sales/ChargeSyncPanel";

export const dynamic = "force-dynamic";

function statusTone(status: SaleStatus) {
  switch (status) {
    case "CONCLUIDA":
      return "success" as const;
    case "ABERTA":
      return "info" as const;
    case "CANCELADA":
      return "neutral" as const;
  }
}

export default async function VendaPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [sale, products, combos, settings, onlinePayment, session] = await Promise.all([
    getSaleById(id),
    listActiveProductsForSale(),
    listActiveCombosForSale(),
    getSettings(),
    getOnlinePaymentBySaleId(id),
    auth(),
  ]);
  if (!sale) notFound();
  const isAdmin = session?.user?.role === "ADMIN";
  // PAY-13b1 (schema59, docs 171/172): operação externa não-terminal aberta + elegibilidade de sync in-place.
  const openOperation = onlinePayment ? await getNonTerminalOperation(prisma, onlinePayment.id) : null;
  // PAY-10 (doc 114): exceção de reconciliação derivada — pagamento online recebido em venda cancelada (nunca só no banco).
  const paymentReceived = onlinePayment != null && (onlinePayment.status === "RECEIVED" || onlinePayment.status === "CONFIRMED");
  const lateAfterCancel = paymentReceived && sale.status === SaleStatus.CANCELADA;
  // PAY-13 (doc 149): compara OnlinePayment.value com o basePayable ATUAL (Decimal). PENDING divergente = cobrança
  // desatualizada (não reutilizável); RECEIVED/CONFIRMED com venda ainda ABERTA = exceção financeira (webhook não concluiu).
  const currentPayable = toDecimal(sale.totalRevenue).minus(toDecimal(sale.couponDiscount));
  const chargeMismatch = onlinePayment != null && !toDecimal(onlinePayment.value).eq(currentPayable);
  const stalePendingCharge = onlinePayment?.status === "PENDING" && chargeMismatch;
  const receivedUnderReview = paymentReceived && sale.status === SaleStatus.ABERTA;
  // PAY-13b1 (docs 171/172): elegível a sync in-place = ACTIVE ∧ PIX ∧ status∈{PENDING,OVERDUE} ∧ value≠payable ∧ Sale ABERTA.
  const staleEligible =
    onlinePayment != null &&
    onlinePayment.billingType === "PIX" &&
    sale.status === SaleStatus.ABERTA &&
    isStalePayableCharge({
      initiationState: onlinePayment.initiationState,
      providerStatus: onlinePayment.status,
      value: onlinePayment.value,
      currentPayable,
    });

  // PAY-12 (doc 163): venda CANCELADA com recebimento registrado e sem devolução
  // representada no sistema. Deriva de Σ SalePayment (Sale.totalPaid) e do status
  // do provedor — read-only, sem schema. O caso online-recebido já tem o banner
  // PAY-10 acima; aqui cobrimos o recebimento LOCAL (dinheiro/cartão/PIX manual),
  // antes invisível na venda.
  const cancelledReceipt = classifyCancelledReceipt({
    saleStatus: sale.status,
    totalPaid: sale.totalPaid,
    onlinePaymentStatus: onlinePayment?.status ?? null,
  });
  const cancelledWithLocalReceipt =
    cancelledReceipt.flagged && cancelledReceipt.reasons.includes("LOCAL_PAYMENT");

  const readOnly = sale.status !== SaleStatus.ABERTA;
  const tone = statusTone(sale.status);

  const catalog = [
    ...products.map((p) => ({
      kind: "PRODUTO" as const,
      id: p.id,
      name: p.name,
      salePrice: Number(p.salePrice ?? 0),
      scaleCode: p.scaleCode,
      barcode: p.barcode,
    })),
    ...combos.map((c) => ({
      kind: "COMBO" as const,
      id: c.id,
      name: c.name,
      salePrice: Number(c.salePrice ?? 0),
      scaleCode: null,
      barcode: null,
    })),
  ];

  const itemRows = sale.items.map((it) => ({
    id: it.id,
    productId: it.productId,
    comboId: it.comboId,
    productName: it.product?.name ?? null,
    comboName: it.combo?.name ?? null,
    quantity: Number(it.quantity),
    unitPrice: Number(it.unitPrice),
    unitCost: Number(it.unitCost),
    totalPrice: Number(it.totalPrice),
    totalCost: Number(it.totalCost),
    notes: it.notes,
  }));

  const paymentRows = sale.payments.map((p) => ({
    id: p.id,
    method: p.method,
    amount: Number(p.amount),
    feePercent: Number(p.feePercent),
    feeAmount: Number(p.feeAmount),
    netAmount: Number(p.netAmount),
  }));

  return (
    <div className="space-y-5">
      <Link
        href="/vendas"
        className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700"
      >
        <ChevronLeft className="h-3 w-3" />
        Voltar para vendas
      </Link>

      <PageHeader
        title={`Venda #${sale.number}`}
        description={
          <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
            <span className="text-slate-500">{formatDateTime(sale.occurredAt)}</span>
            {sale.customerName && (
              <span className="text-slate-600">· {sale.customerName}</span>
            )}
            {sale.closedAt && (
              <span className="text-slate-500">
                · concluída {formatDateTime(sale.closedAt)}
                {sale.closedBy?.name ? ` por ${sale.closedBy.name}` : ""}
              </span>
            )}
            {sale.cancelledAt && (
              <span className="text-red-600">
                · cancelada {formatDateTime(sale.cancelledAt)}
                {sale.cancelReason ? ` — "${sale.cancelReason}"` : ""}
              </span>
            )}
          </span>
        }
        actions={
          <span className="flex items-center gap-2">
            {sale.status !== SaleStatus.CANCELADA && (
              <>
                <PrintPedidoButton saleId={sale.id} />
                <ReprintCupomButton saleId={sale.id} />
              </>
            )}
            <Badge tone={tone}>{SALE_STATUS_LABEL[sale.status]}</Badge>
          </span>
        }
      />

      {cancelledWithLocalReceipt && (
        <div className="rounded-xl border-2 border-red-400 bg-red-50 p-4 text-sm text-red-900" data-testid="pay12-cancelled-receipt">
          <p className="font-semibold">⚠ Venda cancelada com pagamento registrado.</p>
          <p className="mt-1">
            Recebimento de {formatBRL(Number(sale.totalPaid))} continua registrado nesta venda e
            não há devolução registrada no sistema. Confira a devolução/reconciliação financeira
            (dinheiro na gaveta, estorno no cartão ou PIX de volta) — o sistema não registra a
            devolução automaticamente.
          </p>
        </div>
      )}
      {lateAfterCancel && onlinePayment && (
        <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">⚠ Pagamento online recebido em venda cancelada — requer reconciliação (PAY-10).</p>
          <p className="mt-1">
            {formatBRL(Number(onlinePayment.value))} via {onlinePayment.billingType}
            {onlinePayment.paidAt ? ` recebido em ${formatDateTime(onlinePayment.paidAt)}` : ""}
            {sale.cancelledAt ? ` · venda cancelada em ${formatDateTime(sale.cancelledAt)}` : ""}. A venda permanece cancelada: estoque,
            fidelidade e pedido NÃO foram acionados. Estorno ou reativação é decisão administrativa (não automática).
          </p>
        </div>
      )}
      {receivedUnderReview && onlinePayment && (
        <div className="rounded-xl border-2 border-red-400 bg-red-50 p-4 text-sm text-red-900" data-testid="pay13-received-mismatch">
          <p className="font-semibold">⚠ Exceção financeira — pagamento online recebido com valor divergente (PAY-13).</p>
          <p className="mt-1">
            Cobrança {formatBRL(Number(onlinePayment.value))} via {onlinePayment.billingType}
            {onlinePayment.paidAt ? ` recebida em ${formatDateTime(onlinePayment.paidAt)}` : ""} · valor atual da venda{" "}
            {formatBRL(Number(currentPayable))}. A venda <strong>não</strong> foi concluída automaticamente: estoque, fidelidade e
            pedido NÃO foram acionados e o cliente vê &quot;em conferência&quot;. Ajuste a venda ou decida estorno/complemento antes de
            concluir (decisão administrativa, não automática).
          </p>
        </div>
      )}
      {onlinePayment && onlinePayment.initiationState !== "ACTIVE" && (
        <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 text-sm text-amber-900" data-testid="pay13a-initiation">
          <p className="font-semibold">
            {onlinePayment.initiationState === "RECONCILE_REQUIRED"
              ? "⚠ Cobrança online com resultado incerto — requer reconciliação (PAY-13a)."
              : onlinePayment.initiationState === "FAILED_BEFORE_CREATE"
                ? "Cobrança online não foi criada no provedor (falha definitiva) — o cliente pode tentar de novo."
                : "Cobrança online em criação (claim registrada, aguardando o provedor)."}
          </p>
          <p className="mt-1">
            Tentativa {onlinePayment.id} · {formatBRL(Number(onlinePayment.value))} via {onlinePayment.billingType} · claim em{" "}
            {formatDateTime(onlinePayment.claimedAt)}
            {onlinePayment.initiationError ? ` · ${onlinePayment.initiationError}` : ""}. Referência no Asaas = id da tentativa. Não crie
            cobrança manual antes de conferir no painel do provedor.
          </p>
        </div>
      )}
      {onlinePayment && (staleEligible || openOperation) && (
        <ChargeSyncPanel
          saleId={sale.id}
          operationId={openOperation?.id ?? null}
          operationState={openOperation?.state ?? null}
          staleEligible={staleEligible}
          isAdmin={isAdmin}
        />
      )}
      {stalePendingCharge && onlinePayment && !staleEligible && !openOperation && (
        <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 text-sm text-amber-900" data-testid="pay13-stale-pending">
          <p className="font-semibold">⚠ Cobrança online desatualizada (PAY-13).</p>
          <p className="mt-1">
            Cobrança pendente de {formatBRL(Number(onlinePayment.value))} via {onlinePayment.billingType}, mas a venda vale{" "}
            {formatBRL(Number(currentPayable))} agora. Esta cobrança <strong>não é mais reutilizável</strong>: o site recusa o QR/link
            antigo e um pagamento dela não conclui a venda.
          </p>
        </div>
      )}
      {onlinePayment && !lateAfterCancel && !receivedUnderReview && !stalePendingCharge && (
        <p className="text-xs text-slate-500">
          Pagamento online: {onlinePayment.status} · {formatBRL(Number(onlinePayment.value))} via {onlinePayment.billingType}
          {onlinePayment.paidAt ? ` · recebido em ${formatDateTime(onlinePayment.paidAt)}` : ""}
        </p>
      )}
      <SaleStatusBar
        saleId={sale.id}
        status={sale.status}
        itemCount={sale.items.length}
        linkedOrderRequest={
          sale.orderRequest
            ? { id: sale.orderRequest.id, number: sale.orderRequest.number }
            : null
        }
      />

      {sale.status !== "CANCELADA" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Andamento do pedido</CardTitle>
          </CardHeader>
          <CardContent>
            <SaleProgressBar
              saleId={sale.id}
              current={sale.progress}
              estimateMinutes={sale.progressEstimateMinutes}
            />
          </CardContent>
        </Card>
      )}

      {/* NPS — só pra Sales não-canceladas que já foram entregues */}
      {sale.status !== "CANCELADA" &&
        (sale.progress === "ENTREGUE" || sale.status === "CONCLUIDA") && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Avaliação do cliente</CardTitle>
            </CardHeader>
            <CardContent>
              {sale.review ? (
                <p className="text-sm">
                  Cliente já avaliou: <strong>{sale.review.score}/10</strong>{" "}
                  <span className="text-xs text-slate-500">
                    ({sale.review.category})
                  </span>
                </p>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm text-slate-600">
                    Manda um link pra esse cliente avaliar o pedido.{" "}
                    {sale.npsSentAt && (
                      <span className="text-xs">
                        (Último envio:{" "}
                        {formatDateTime(sale.npsSentAt)})
                      </span>
                    )}
                  </p>
                  <SendNpsButton
                    saleId={sale.id}
                    alreadySent={!!sale.npsSentAt}
                  />
                </div>
              )}
            </CardContent>
          </Card>
        )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>Cabeçalho</CardTitle>
            </CardHeader>
            <CardContent>
              <SaleHeaderEditor
                saleId={sale.id}
                initial={{
                  occurredAt: sale.occurredAt,
                  source: sale.source,
                  customerName: sale.customerName,
                  notes: sale.notes,
                }}
                readOnly={readOnly}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Itens vendidos</CardTitle>
            </CardHeader>
            <CardContent>
              <SaleItemsEditor
                saleId={sale.id}
                items={itemRows}
                catalog={catalog}
                readOnly={readOnly}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Pagamentos</CardTitle>
            </CardHeader>
            <CardContent>
              <SalePaymentsEditor
                saleId={sale.id}
                payments={paymentRows}
                defaultFees={{
                  card: Number(settings.cardFeePercent),
                  app: Number(settings.appFeePercent),
                }}
                readOnly={readOnly}
                basePayable={Number(sale.totalRevenue) - Number(sale.couponDiscount)}
              />
            </CardContent>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Resumo</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <Row label="Bruto" value={formatBRL(sale.totalRevenue)} bold />
              <Row label="Custo (CMV)" value={formatBRL(sale.totalCost)} muted />
              <Row label="Pago" value={formatBRL(sale.totalPaid)} />
              <Row label="Taxas" value={formatBRL(sale.totalFees)} muted />
              <Row label="Desconto" value={formatBRL(sale.totalDiscount)} muted />
              <div className="border-t border-slate-200 pt-2 mt-2">
                <Row label="Líquido" value={formatBRL(sale.totalNet)} bold large />
              </div>
              {Number(sale.totalRevenue) > 0 && (
                <p className="text-xs text-slate-500 pt-1">
                  CMV real:{" "}
                  <span className="font-medium text-slate-700">
                    {((Number(sale.totalCost) / Number(sale.totalRevenue)) * 100).toFixed(1)}%
                  </span>
                </p>
              )}
            </CardContent>
          </Card>

          {sale.status === SaleStatus.ABERTA && (
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-slate-600">
                  Esta venda <strong>está em aberto</strong>. Adicione itens e pagamentos,
                  depois clique em <strong>Concluir venda</strong> no topo da página
                  para descontar o estoque automaticamente.
                </p>
              </CardContent>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}

function Row({
  label,
  value,
  muted,
  bold,
  large,
}: {
  label: string;
  value: string;
  muted?: boolean;
  bold?: boolean;
  large?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className={muted ? "text-slate-500 text-xs" : "text-slate-600"}>
        {label}
      </span>
      <span
        className={`tabular-nums ${large ? "text-base " : ""}${bold ? "font-semibold text-slate-900" : "text-slate-700"}`}
      >
        {value}
      </span>
    </div>
  );
}
