// PAY-12/DATA-030 (schema61, doc 182 §23/§24) — backfill idempotente de PaymentReconciliationCase.
// NÃO roda no boot/seed. Invocação explícita: `tsx scripts/backfill-reconciliation.ts [--apply]` (default = dry-run).
// Idempotente (createMany skipDuplicates); rerun → 0 novos. NÃO fabrica refund/prova; NÃO cria #37 (ambiguidade).
import { prisma } from "@/lib/prisma";
import { computeBasePayable } from "@/domain/payable";
import { isOverpayment } from "@/domain/payment-reconciliation";
import {
  ensureCancelledLocalReceiptCase,
  ensureCancelledProviderReceiptCase,
  ensureManualUnverifiedCase,
  ensureOverpaymentCase,
} from "@/server/services/payment-reconciliation.service";

const APPLY = process.argv.includes("--apply");
type Plan = { sale: number; type: string; anchor: string; observed?: string; expected?: string; note?: string };

async function main() {
  const sales = await prisma.sale.findMany({
    select: {
      id: true, number: true, status: true, totalRevenue: true, couponDiscount: true, cancelledAt: true,
      payments: { select: { id: true, method: true, amount: true, createdAt: true }, orderBy: { createdAt: "asc" } },
      onlinePayment: { select: { id: true, status: true, value: true, paidAt: true } },
    },
  });
  const plan: Plan[] = [];
  const doIt: Array<() => Promise<boolean>> = [];

  for (const s of sales) {
    const base = computeBasePayable({ totalRevenue: s.totalRevenue, couponDiscount: s.couponDiscount });
    const localTotal = s.payments.reduce((a, p) => a + Number(p.amount), 0);
    const onlineReceived = s.onlinePayment && (s.onlinePayment.status === "RECEIVED" || s.onlinePayment.status === "CONFIRMED");
    const occurredCancel = s.cancelledAt ?? new Date();

    if (s.status === "CANCELADA") {
      if (localTotal > 0) {
        plan.push({ sale: s.number, type: "CANCELLED_SALE_WITH_RECEIPT", anchor: "CANCELLATION_SNAPSHOT", observed: localTotal.toFixed(2), expected: base.toFixed(2) });
        doIt.push(() => ensureCancelledLocalReceiptCase(prisma, { saleId: s.id, observedLocalReceipts: localTotal.toFixed(2), settlementTarget: base, occurredAt: occurredCancel, origin: "BACKFILL", trigger: "BACKFILL" }));
      }
      if (onlineReceived && s.onlinePayment) {
        plan.push({ sale: s.number, type: "CANCELLED_SALE_WITH_RECEIPT", anchor: "ONLINE_PAYMENT", observed: String(s.onlinePayment.value) });
        const op = s.onlinePayment;
        doIt.push(() => ensureCancelledProviderReceiptCase(prisma, { saleId: s.id, onlinePaymentId: op.id, observed: op.value, occurredAt: op.paidAt ?? occurredCancel, origin: "BACKFILL" }));
      }
      continue; // cancelada já coberta; não aplica MANUAL/OVERPAYMENT (recibos congelados no case CANCELLED)
    }

    // OVERPAYMENT (local-only; historical — o cap DATA-034 impede novos ao vivo). Ex.: #127.
    if (localTotal > 0 && isOverpayment(localTotal, base)) {
      const trigger = s.payments[s.payments.length - 1];
      plan.push({ sale: s.number, type: "OVERPAYMENT", anchor: "SALE_PAYMENT", observed: localTotal.toFixed(2), expected: base.toFixed(2) });
      doIt.push(() => ensureOverpaymentCase(prisma, { saleId: s.id, triggerSalePaymentId: trigger.id, observedAggregate: localTotal.toFixed(2), settlementTarget: base, occurredAt: trigger.createdAt, origin: "BACKFILL" }));
    }

    // MANUAL_RECEIPT_UNVERIFIED: PIX manual SEM online RECEIVED (evita #37 = ambiguidade de representação).
    if (!onlineReceived) {
      for (const p of s.payments) {
        if (p.method === "PIX") {
          plan.push({ sale: s.number, type: "MANUAL_RECEIPT_UNVERIFIED", anchor: `SALE_PAYMENT(${p.id.slice(-6)})`, observed: String(p.amount) });
          doIt.push(() => ensureManualUnverifiedCase(prisma, { saleId: s.id, salePaymentId: p.id, observed: p.amount, occurredAt: p.createdAt, origin: "BACKFILL" }));
        }
      }
    } else {
      const hasPix = s.payments.some((p) => p.method === "PIX");
      if (hasPix) plan.push({ sale: s.number, type: "(skip MANUAL)", anchor: "AMBIGUITY", note: "PIX manual + OnlinePayment RECEIVED = #37-like; NÃO cria case (RECEIPT-IDENTITY-01)" });
    }
  }

  console.log(`=== BACKFILL PLAN (${APPLY ? "APPLY" : "DRY-RUN"}) — ${plan.length} linhas ===`);
  for (const p of plan) console.log(JSON.stringify(p));
  if (!APPLY) { console.log("=== dry-run: nada aplicado (use --apply) ==="); return; }
  let created = 0;
  for (const fn of doIt) { if (await fn()) created++; }
  console.log(`=== APPLIED: created=${created} skipped(existing)=${doIt.length - created} ===`);
}
main().then(() => prisma.$disconnect()).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
