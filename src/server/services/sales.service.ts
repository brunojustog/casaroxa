/**
 * Service de Vendas (PDV-light).
 *
 * Fluxo:
 *   ABERTA ──(addItem/addPayment, edit)──▶ ABERTA
 *          ──concludeSale──▶ CONCLUIDA  (gera SAIDA no estoque por explosão de fichas)
 *          ──cancelSale──▶ CANCELADA   (sem efeito estoque, era ABERTA)
 *   CONCLUIDA ──cancelSale──▶ CANCELADA (reverte com AJUSTE positivo)
 *
 * Snapshots: cada SaleItem grava unitPrice/unitCost no momento da inclusão;
 * reflete custo/preço atual mesmo se o produto for alterado depois.
 *
 * Cascata de estoque (ao CONCLUIR):
 *   item de produto → ficha técnica → ingredientes (qty * recipeItem.qty)
 *   item de combo   → produtos → fichas → ingredientes
 *   produto sem ficha (ou combo sem itens) → não gera SAIDA, mas a venda passa.
 */
import {
  Prisma,
  PaymentMethod,
  SaleProgress,
  SaleSource,
  SaleStatus,
  StockMovementType,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type Decimal from "decimal.js";
import { BusinessError } from "@/server/auth-helpers";
import { toDecimal, sumDecimal } from "@/lib/decimal";
import { computeBasePayable, computeSettlementTarget, computeRemaining, PayableError, formatPayableBRL as brl } from "@/domain/payable";
import { vendaEhEntrega, mensagemPedidoPronto } from "@/domain/venda-entrega";
import { applyEarnForSale, reverseLoyaltyForCancelledSale } from "./loyalty.service";
import { sendText } from "./whatsapp.service";
import { enqueueOutbound, OUTBOUND_PURPOSE } from "./outbound-notification.service";
import type {
  SaleHeaderFormData,
  SaleItemFormData,
  SaleItemUpdateData,
  SaleListFilters,
  SalePaymentFormData,
} from "@/schemas/sale.schema";

type Tx = Prisma.TransactionClient;

const REFERENCE_TYPE_SALE = "SALE";
const REFERENCE_TYPE_SALE_REVERT = "SALE_CANCEL";

// ---------- Listagem ----------

export async function listSales(filters: SaleListFilters, limit = 100) {
  const where: Prisma.SaleWhereInput = {};
  if (filters.status && filters.status !== "all") where.status = filters.status;
  if (filters.source && filters.source !== "all") where.source = filters.source;
  if (filters.payment && filters.payment !== "all") {
    where.payments = { some: { method: filters.payment } };
  }
  if (filters.from || filters.to) {
    where.occurredAt = {};
    if (filters.from) (where.occurredAt as Prisma.DateTimeFilter).gte = new Date(filters.from);
    if (filters.to) {
      const to = new Date(filters.to);
      to.setHours(23, 59, 59, 999);
      (where.occurredAt as Prisma.DateTimeFilter).lte = to;
    }
  }
  if (filters.search && filters.search.trim().length > 0) {
    where.OR = [
      { customerName: { contains: filters.search, mode: "insensitive" } },
      { notes: { contains: filters.search, mode: "insensitive" } },
    ];
  }

  return prisma.sale.findMany({
    where,
    orderBy: [{ occurredAt: "desc" }, { number: "desc" }],
    take: limit,
    include: {
      _count: { select: { items: true, payments: true } },
      // Itens resumidos pra expansão inline na listagem (cascata)
      items: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          quantity: true,
          unitPrice: true,
          totalPrice: true,
          product: { select: { name: true } },
          combo: { select: { name: true } },
        },
      },
      payments: { select: { method: true, amount: true } },
      // PAY-12 (doc 163): status do provedor por linha — a exceção derivada
      // "pagamento a reconciliar" numa venda CANCELADA inclui OnlinePayment
      // RECEIVED/CONFIRMED (além de Σ SalePayment via totalPaid).
      onlinePayment: { select: { status: true } },
    },
  });
}

/**
 * Total recebido por forma de pagamento — só vendas CONCLUÍDAS, respeitando
 * os filtros de origem/período da listagem. É o "fechamento de caixa":
 * filtre o dia e veja quanto entrou em dinheiro, PIX, cartão etc.
 */
export async function sumPaymentsByMethod(filters: SaleListFilters) {
  const saleWhere: Prisma.SaleWhereInput = { status: SaleStatus.CONCLUIDA };
  if (filters.source && filters.source !== "all") saleWhere.source = filters.source;
  if (filters.from || filters.to) {
    saleWhere.occurredAt = {};
    if (filters.from) (saleWhere.occurredAt as Prisma.DateTimeFilter).gte = new Date(filters.from);
    if (filters.to) {
      const to = new Date(filters.to);
      to.setHours(23, 59, 59, 999);
      (saleWhere.occurredAt as Prisma.DateTimeFilter).lte = to;
    }
  }
  const grouped = await prisma.salePayment.groupBy({
    by: ["method"],
    _sum: { amount: true },
    where: { sale: saleWhere },
  });
  return grouped
    .map((g) => ({ method: g.method, total: Number(g._sum.amount ?? 0) }))
    .filter((g) => g.total > 0)
    .sort((a, b) => b.total - a.total);
}

/**
 * Previsão de entrada: vendas ABERTAS (encomendas aprovadas, pedidos do site
 * aguardando pagamento) — soma do que FALTA receber (bruto − já pago).
 * Ignora o filtro de data de propósito: "a receber" é carteira acumulada,
 * não fluxo do dia. Respeita o filtro de origem.
 */
export async function sumOpenSalesForecast(filters: SaleListFilters) {
  const where: Prisma.SaleWhereInput = { status: SaleStatus.ABERTA };
  if (filters.source && filters.source !== "all") where.source = filters.source;
  const abertas = await prisma.sale.findMany({
    where,
    select: { totalRevenue: true, totalPaid: true },
  });
  let total = 0;
  for (const s of abertas) {
    total += Math.max(0, Number(s.totalRevenue) - Number(s.totalPaid));
  }
  return { total, count: abertas.length };
}

export async function getSaleById(id: string) {
  return prisma.sale.findUnique({
    where: { id },
    include: {
      items: {
        orderBy: { createdAt: "asc" },
        include: {
          product: { select: { id: true, name: true, salePrice: true, totalCost: true } },
          combo: { select: { id: true, name: true, salePrice: true, totalCost: true } },
        },
      },
      payments: { orderBy: { createdAt: "asc" } },
      createdBy: { select: { name: true } },
      closedBy: { select: { name: true } },
      cancelledBy: { select: { name: true } },
      // F1.2 (DATA-032): a página precisa saber se a venda pertence a uma encomenda
      // (a conclusão manual é negada no servidor; a UI só deixa de oferecer o botão).
      orderRequest: { select: { id: true, number: true, status: true } },
      review: { select: { id: true, score: true, category: true } },
    },
  });
}

/**
 * Venda atual do caixa (PDV): a venda LOJA em aberto mais recente.
 * O PDV trabalha com uma venda por vez; a tela do cliente acompanha a mesma.
 */
export async function getCurrentPdvSale() {
  // Só reaproveita venda aberta DE HOJE — venda retroativa (fechamento de
  // dias anteriores) esquecida aberta não pode virar a venda do caixa.
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  return prisma.sale.findFirst({
    where: {
      source: "LOJA",
      status: "ABERTA",
      openedInPdv: true,
      occurredAt: { gte: hoje },
    },
    orderBy: { updatedAt: "desc" },
    include: {
      items: {
        orderBy: { createdAt: "asc" },
        include: {
          product: { select: { name: true } },
          combo: { select: { name: true } },
        },
      },
      payments: { orderBy: { createdAt: "asc" } },
    },
  });
}

/**
 * KDS (Kitchen Display System) — fila de trabalho FÍSICO pendente (preparar/embalar/entregar).
 * Semântica adjudicada (UX-KDS-01.1, doc 137): elegibilidade e término são OPERACIONAIS, nunca o
 * lifecycle econômico. `Sale.status = CONCLUIDA` NÃO implica trabalho terminado (venda paga online ou
 * quitada antes da entrega continua devendo fulfillment) — regra "só ABERTA" REJEITADA.
 *   - ELEGÍVEL: venda não aberta no PDV (`openedInPdv = false`). A venda de balcão do PDV é entrega
 *     imediata por construção (checkout = pagamento + entrega no ato; nunca passa pela cozinha) —
 *     discriminador persistido explícito, sem inferência por status/horário.
 *   - TERMINAL (sai da fila): `progress = ENTREGUE` (eixo operacional, F1.1) ou, para venda vinculada a
 *     encomenda, `OrderRequest.status` terminal (ENTREGUE/CANCELADA/RECUSADA — DATA-018: a encomenda é a
 *     fonte operacional canônica). CANCELADA nunca entra.
 *   - Conclusão econômica (webhook PAY-10, `/vendas` manual) NÃO retira da fila: sem `progress = ENTREGUE`
 *     o dado persistido não prova entrega — a fila prefere mostrar a esconder trabalho.
 * Janela: occurredAt nos últimos 24h. Ordenado por occurredAt ASC. Somente leitura; 0 lifecycle/schema.
 */
export async function getKdsOrders() {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return prisma.sale.findMany({
    where: {
      openedInPdv: false,
      status: { not: "CANCELADA" },
      progress: { not: "ENTREGUE" },
      occurredAt: { gte: since },
      OR: [
        { orderRequest: { is: null } },
        { orderRequest: { status: { notIn: ["ENTREGUE", "CANCELADA", "RECUSADA"] } } },
      ],
    },
    orderBy: { occurredAt: "asc" },
    select: {
      id: true,
      number: true,
      occurredAt: true,
      progress: true,
      progressUpdatedAt: true,
      progressEstimateMinutes: true,
      customerName: true,
      notes: true,
      status: true,
      items: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          quantity: true,
          notes: true,
          product: { select: { name: true } },
          combo: { select: { name: true } },
        },
      },
      customer: { select: { name: true, phone: true } },
      onlinePayment: { select: { status: true } },
      // UX-KDS-02b: para venda vinculada, a encomenda é a fonte operacional (coluna e ação do card).
      openedInPdv: true,
      // `requestedFor` = hora COMBINADA com o cliente. Sem ela o painel so teria a hora de
      // entrada, e a fila da cozinha nao conseguiria distinguir compromisso de suposicao.
      orderRequest: { select: { id: true, status: true, deliveryMode: true, requestedFor: true } },
    },
  });
}

/**
 * Comprovante público da venda — agrega dados pra renderizar a página.
 * Não inclui custos (CMV, totalCost, totalNet) — esses são internos.
 */
export async function getSaleComprovante(id: string) {
  return prisma.sale.findUnique({
    where: { id },
    select: {
      id: true,
      number: true,
      status: true,
      occurredAt: true,
      closedAt: true,
      customerName: true,
      notes: true,
      totalRevenue: true,
      totalPaid: true,
      totalDiscount: true,
      couponCode: true,
      couponDiscount: true,
      progress: true,
      progressUpdatedAt: true,
      items: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          quantity: true,
          unitPrice: true,
          totalPrice: true,
          notes: true,
          product: { select: { name: true } },
          combo: { select: { name: true } },
        },
      },
      payments: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          method: true,
          amount: true,
          receivedAmount: true,
          createdAt: true,
        },
      },
      onlinePayment: {
        select: {
          status: true,
          billingType: true,
          paidAt: true,
          asaasPaymentId: true,
        },
      },
      customer: {
        select: {
          name: true,
          phone: true,
          address: true,
          addressNumber: true,
          addressComplement: true,
          neighborhood: true,
          reference: true,
        },
      },
      orderRequest: {
        select: {
          customerPhone: true,
          deliveryMode: true,
          requestedFor: true,
          address: true,
          addressNumber: true,
          addressComplement: true,
          neighborhood: true,
          reference: true,
          notes: true,
        },
      },
    },
  });
}

// ---------- Helpers internos ----------

function defaultFeePercentForMethod(
  method: PaymentMethod,
  settings: { cardFeePercent: Prisma.Decimal; appFeePercent: Prisma.Decimal },
): number {
  switch (method) {
    case "CARTAO_CREDITO":
    case "CARTAO_DEBITO":
      return Number(settings.cardFeePercent);
    case "APP_IFOOD":
    case "APP_OUTRO":
      return Number(settings.appFeePercent);
    case "DINHEIRO":
    case "PIX":
    case "OUTRO":
    default:
      return 0;
  }
}

async function recomputeSaleTotals(tx: Tx, saleId: string) {
  const [items, payments] = await Promise.all([
    tx.saleItem.findMany({
      where: { saleId },
      select: { totalPrice: true, totalCost: true },
    }),
    tx.salePayment.findMany({
      where: { saleId },
      select: { amount: true, feeAmount: true, netAmount: true },
    }),
  ]);

  const totalRevenue = sumDecimal(items.map((i) => i.totalPrice));
  const totalCost = sumDecimal(items.map((i) => i.totalCost));
  const totalPaid = sumDecimal(payments.map((p) => p.amount));
  // R1 (doc 191): feeAmount pode ser NULL (recibo do provedor com taxa desconhecida). No CACHE Sale.totalNet,
  // taxa desconhecida conta como 0 (aproximação de cache; totalPaid=Σ amount continua exato). A visão AUTORITATIVA
  // de taxa/líquido (relatório de formas de pagamento) trata NULL explicitamente como "não informado".
  const totalFees = sumDecimal(payments.map((p) => p.feeAmount ?? 0));
  const totalNet = totalPaid.minus(totalFees);
  const diff = totalRevenue.minus(totalPaid);
  const totalDiscount = diff.gt(0) ? diff : toDecimal(0);

  await tx.sale.update({
    where: { id: saleId },
    data: {
      totalRevenue: totalRevenue.toFixed(2),
      totalCost: totalCost.toFixed(4),
      totalPaid: totalPaid.toFixed(2),
      totalFees: totalFees.toFixed(2),
      totalNet: totalNet.toFixed(2),
      totalDiscount: totalDiscount.toFixed(2),
    },
  });
}

async function ensureEditable(tx: Tx, saleId: string) {
  const sale = await tx.sale.findUnique({ where: { id: saleId }, select: { status: true } });
  if (!sale) throw new BusinessError("Venda não encontrada.");
  if (sale.status !== SaleStatus.ABERTA) {
    throw new BusinessError(
      `Venda ${sale.status.toLowerCase()} não pode ser editada. Cancele e crie uma nova.`,
    );
  }
}

/**
 * DATA-033a — LOCK compartilhado da Sale (doc 145 §3). `SELECT … FOR UPDATE` da linha da venda dentro da transação:
 * serializa, por venda, todo writer que altera Σ pagos ou o valor devido (addSalePayment, removeSaleItem, updateSaleItem,
 * conclusão manual com desconto explícito, F1.1/F1.2). Depois do lock o estado é RELIDO (nunca validar antes do lock).
 */
export async function lockSaleForUpdate(tx: Tx, saleId: string): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Sale" WHERE "id" = ${saleId} FOR UPDATE`;
  if (rows.length === 0) throw new BusinessError("Venda não encontrada.");
}

/**
 * PAY-13 (doc 149) — `currentPayable` lido SOB o lock da Sale, na MESMA transação do webhook (depois da claim da
 * OnlinePayment; ordem OnlinePayment → Sale preservada). Nenhuma leitura fora do lock decide conclusão.
 * Estado impossível (cupom > itens) não lança aqui — devolve a subtração crua, que nunca casa com uma cobrança válida
 * e portanto cai em exceção administrativa em vez de derrubar a transação que já registrou o fato do provedor.
 */
export async function readCurrentPayableLocked(tx: Tx, saleId: string): Promise<{ status: SaleStatus; currentPayable: Decimal }> {
  await lockSaleForUpdate(tx, saleId);
  const [sale, items, payments] = await Promise.all([
    tx.sale.findUnique({ where: { id: saleId }, select: { status: true, couponDiscount: true } }),
    tx.saleItem.findMany({ where: { saleId }, select: { totalPrice: true } }),
    tx.salePayment.findMany({ where: { saleId }, select: { amount: true } }),
  ]);
  if (!sale) throw new BusinessError("Venda não encontrada.");
  const revenue = sumDecimal(items.map((i) => i.totalPrice));
  let basePayable: Decimal;
  try {
    basePayable = computeBasePayable({ totalRevenue: revenue, couponDiscount: sale.couponDiscount });
  } catch {
    basePayable = revenue.minus(toDecimal(sale.couponDiscount));
  }
  // PAY-13-REMAINING (doc 193) / CANONICALIZATION (doc 194): `currentPayable` = valor AINDA DEVIDO agora =
  // basePayable − Σ SalePayment.amount já persistidos, via o MESMO helper puro `computeRemaining` de `readPayableState`
  // (fonte única da fórmula; ver doc 194 §7). NÃO inclui desconto explícito — este é input transitório da conclusão
  // MANUAL (`assertSaleSettledForCompletion`/`computeSettlementTarget`), NUNCA persistido e nunca visível aos fluxos
  // online (initiate/webhook/PAY-13b1); no contexto online settlementTarget ≡ basePayable (doc 194 §3/§4). Governa a
  // ACEITAÇÃO do provedor ANTES do recibo (webhook/PAY-13), o valor de uma nova cobrança (initiate) e o alvo do
  // UPDATE_VALUE (PAY-13b1). Pode ficar ≤ 0 (já quitado) → callers negam/failam-closed.
  const paid = sumDecimal(payments.map((p) => p.amount));
  const currentPayable = computeRemaining({ basePayable, currentPaid: paid });
  return { status: sale.status, currentPayable };
}

/**
 * DATA-034 — estado autoritativo do valor devido, lido DEPOIS do lock: itens (bruto), cupom, Σ pagos.
 * `basePayable = Σ itens − couponDiscount` (helper puro `computeBasePayable`); nunca deriva de totalPaid/totalDiscount.
 */
async function readPayableState(tx: Tx, saleId: string) {
  const [sale, items, payments] = await Promise.all([
    tx.sale.findUnique({ where: { id: saleId }, select: { status: true, couponDiscount: true } }),
    tx.saleItem.findMany({ where: { saleId }, select: { id: true, totalPrice: true } }),
    tx.salePayment.findMany({ where: { saleId }, select: { amount: true } }),
  ]);
  if (!sale) throw new BusinessError("Venda não encontrada.");
  const revenue = sumDecimal(items.map((i) => i.totalPrice));
  const currentPaid = sumDecimal(payments.map((p) => p.amount));
  const basePayable = payableOrBusiness(() => computeBasePayable({ totalRevenue: revenue, couponDiscount: sale.couponDiscount }));
  return { status: sale.status, couponDiscount: toDecimal(sale.couponDiscount), items, revenue, currentPaid, basePayable, remaining: computeRemaining({ basePayable, currentPaid }) };
}

function payableOrBusiness<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof PayableError) throw new BusinessError(e.message);
    throw e;
  }
}

// ---------- Cabeçalho ----------

export async function createSale(input: SaleHeaderFormData, userId: string) {
  return prisma.sale.create({
    data: {
      occurredAt: input.occurredAt ?? new Date(),
      source: input.source,
      customerName: input.customerName,
      notes: input.notes,
      openedInPdv: input.openedInPdv ?? false,
      createdById: userId,
    },
  });
}

export async function updateSaleHeader(id: string, input: SaleHeaderFormData) {
  return prisma.$transaction(async (tx) => {
    await ensureEditable(tx, id);
    return tx.sale.update({
      where: { id },
      data: {
        occurredAt: input.occurredAt ?? undefined,
        source: input.source,
        customerName: input.customerName,
        notes: input.notes,
      },
    });
  });
}

// ---------- Items ----------

export async function addSaleItem(saleId: string, input: SaleItemFormData) {
  return prisma.$transaction(async (tx) => {
    await ensureEditable(tx, saleId);

    let unitPriceSnapshot: number;
    let unitCostSnapshot: number;
    if (input.productId) {
      const product = await tx.product.findUnique({
        where: { id: input.productId },
        select: { id: true, name: true, salePrice: true, totalCost: true, active: true },
      });
      if (!product) throw new BusinessError("Produto não encontrado.");
      if (!product.active) throw new BusinessError(`Produto "${product.name}" está inativo.`);
      unitPriceSnapshot = input.unitPrice ?? Number(product.salePrice ?? 0);
      unitCostSnapshot = Number(product.totalCost);
    } else if (input.comboId) {
      const combo = await tx.combo.findUnique({
        where: { id: input.comboId },
        select: { id: true, name: true, salePrice: true, totalCost: true, active: true },
      });
      if (!combo) throw new BusinessError("Combo não encontrado.");
      if (!combo.active) throw new BusinessError(`Combo "${combo.name}" está inativo.`);
      unitPriceSnapshot = input.unitPrice ?? Number(combo.salePrice ?? 0);
      unitCostSnapshot = Number(combo.totalCost);
    } else {
      throw new BusinessError("Informe produto ou combo.");
    }

    const totalPrice = toDecimal(input.quantity).mul(unitPriceSnapshot);
    const totalCost = toDecimal(input.quantity).mul(unitCostSnapshot);

    const item = await tx.saleItem.create({
      data: {
        saleId,
        productId: input.productId,
        comboId: input.comboId,
        quantity: input.quantity,
        unitPrice: unitPriceSnapshot.toFixed(2),
        unitCost: unitCostSnapshot.toFixed(4),
        totalPrice: totalPrice.toFixed(2),
        totalCost: totalCost.toFixed(4),
        notes: input.notes,
      },
    });

    await recomputeSaleTotals(tx, saleId);
    return item;
  });
}

export async function removeSaleItem(itemId: string) {
  return prisma.$transaction(async (tx) => {
    const item = await tx.saleItem.findUnique({
      where: { id: itemId },
      select: { saleId: true, totalPrice: true },
    });
    if (!item) throw new BusinessError("Item de venda não encontrado.");
    await lockSaleForUpdate(tx, item.saleId);
    await ensureEditable(tx, item.saleId);
    // DATA-033 (guarda retroativa): a remoção não pode levar o devido abaixo do já pago.
    const st = await readPayableState(tx, item.saleId);
    assertReductionKeepsPaidCovered(st, st.revenue.minus(toDecimal(item.totalPrice)));

    await tx.saleItem.delete({ where: { id: itemId } });
    await recomputeSaleTotals(tx, item.saleId);
  });
}

/**
 * DATA-033 — guarda retroativa (doc 145 §22): com pagamentos existentes, qualquer alteração que reduza o valor devido
 * (remover item, reduzir qty/preço) só é aceita se `Σ pagos ≤ novo basePayable`. Aumentos sempre passam.
 */
function assertReductionKeepsPaidCovered(
  st: { couponDiscount: Decimal; currentPaid: Decimal },
  resultingRevenue: Decimal,
) {
  const resultingBase = payableOrBusiness(() => computeBasePayable({ totalRevenue: resultingRevenue, couponDiscount: st.couponDiscount }));
  if (st.currentPaid.gt(resultingBase)) {
    throw new BusinessError(
      `Esta alteração reduziria o valor da venda para ${brl(resultingBase)}, menos do que o total já pago (${brl(st.currentPaid)}). Remova ou ajuste o pagamento antes.`,
    );
  }
}

/**
 * Edita inline um item já existente: quantidade e/ou preço unitário.
 * Mantém o snapshot de unitCost (não precisa re-buscar produto).
 */
export async function updateSaleItem(
  itemId: string,
  input: SaleItemUpdateData,
) {
  return prisma.$transaction(async (tx) => {
    const item = await tx.saleItem.findUnique({
      where: { id: itemId },
      select: { id: true, saleId: true, unitCost: true, totalPrice: true },
    });
    if (!item) throw new BusinessError("Item de venda não encontrado.");
    await lockSaleForUpdate(tx, item.saleId);
    await ensureEditable(tx, item.saleId);

    const totalPrice = toDecimal(input.quantity).mul(input.unitPrice);
    const totalCost = toDecimal(input.quantity).mul(toDecimal(item.unitCost));
    // DATA-033 (guarda retroativa): reduzir qty/preço não pode levar o devido abaixo do já pago.
    const st = await readPayableState(tx, item.saleId);
    assertReductionKeepsPaidCovered(st, st.revenue.minus(toDecimal(item.totalPrice)).plus(totalPrice));

    await tx.saleItem.update({
      where: { id: itemId },
      data: {
        quantity: input.quantity,
        unitPrice: input.unitPrice.toFixed(2),
        totalPrice: totalPrice.toFixed(2),
        totalCost: totalCost.toFixed(4),
      },
    });

    await recomputeSaleTotals(tx, item.saleId);
    return item.saleId;
  });
}

// ---------- Pagamentos ----------

/**
 * DATA-033/033a/034 (doc 145) — pagamento manual com CAP cumulativo, atômico, Decimal, server-side:
 *   lock Sale → reler estado → basePayable = Σ itens − cupom → remaining = basePayable − Σ pagos →
 *   amount > 0 ∧ amount ≤ remaining (remaining ≤ 0 → venda quitada, nenhum pagamento novo).
 * S2 (troco): `amount` é o valor APLICADO à venda; `receivedAmount` (só DINHEIRO) é o dinheiro entregue, ≥ amount;
 * troco = receivedAmount − amount, derivado; totalPaid soma só `amount`. Métodos não-dinheiro com `receivedAmount` → deny.
 * O cliente (PDV/vendas) nunca é autoridade: `remaining`/`totalPaid`/`change` fabricados são ignorados pelo schema.
 */
export async function addSalePayment(saleId: string, input: SalePaymentFormData) {
  return prisma.$transaction(async (tx) => {
    await lockSaleForUpdate(tx, saleId);
    await ensureEditable(tx, saleId);
    const amount = toDecimal(input.amount);
    if (amount.lte(0)) throw new BusinessError("Valor do pagamento deve ser maior que zero.");
    const st = await readPayableState(tx, saleId);
    if (st.remaining.lte(0)) {
      throw new BusinessError(`Esta venda já está quitada (valor devido ${brl(st.basePayable)}, pago ${brl(st.currentPaid)}). Nenhum pagamento adicional é aceito.`);
    }
    if (amount.gt(st.remaining)) {
      throw new BusinessError(`O valor informado (${brl(amount)}) é maior que o saldo restante de ${brl(st.remaining)}.`);
    }
    const received = input.receivedAmount !== undefined && input.receivedAmount !== null ? toDecimal(input.receivedAmount) : null;
    if (input.method === PaymentMethod.DINHEIRO) {
      if (received && received.lt(amount)) {
        throw new BusinessError(`Valor recebido (${brl(received)}) menor que o valor do pagamento (${brl(amount)}).`);
      }
    } else if (received !== null) {
      throw new BusinessError("Valor recebido (troco) só se aplica a pagamento em dinheiro.");
    }

    const settings = await tx.settings.findUnique({
      where: { id: 1 },
      select: { cardFeePercent: true, appFeePercent: true },
    });

    const feePercent =
      input.feePercent ??
      (settings ? defaultFeePercentForMethod(input.method, settings) : 0);
    const feeAmount = amount.mul(feePercent);
    const netAmount = amount.minus(feeAmount);

    const payment = await tx.salePayment.create({
      data: {
        saleId,
        source: "MANUAL", // R1 (doc 191): writer manual grava source explicitamente; NUNCA aceita source/onlinePaymentId do form.
        method: input.method,
        amount: amount.toFixed(2),
        feePercent: toDecimal(feePercent).toFixed(4),
        feeAmount: feeAmount.toFixed(2),
        netAmount: netAmount.toFixed(2),
        receivedAmount: received ? received.toFixed(2) : undefined,
        notes: input.notes,
      },
    });

    await recomputeSaleTotals(tx, saleId);

    // PAY-12/DATA-030 CASE-ONLY HARDENING (doc 184): NENHUM case de conciliação é criado aqui.
    // Um SalePayment numa venda ABERTA é RASCUNHO corrigível — `addSalePayment` e `removeSalePayment`
    // são ambos gateados por `ensureEditable` (só ABERTA), então o operador ainda pode adicionar/remover
    // livremente enquanto fecha a venda. A ocorrência financeira só vira FATO DURÁVEL na fronteira de
    // COMPROMISSO (a venda deixar de ser ABERTA): MANUAL_RECEIPT_UNVERIFIED é detectado ao CONCLUIR
    // (`concludeSaleCore`), quando o recibo manual é aceito como liquidação e o SalePayment congela.
    // OVERPAYMENT é inalcançável ao vivo (o cap acima impede amount > remaining; `assertSaleSettledForCompletion`
    // recusa concluir com pago > alvo) → permanece BACKFILL-only (rows históricas), sem detecção em runtime.
    return payment;
  });
}

export async function removeSalePayment(paymentId: string) {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.salePayment.findUnique({
      where: { id: paymentId },
      select: { saleId: true, source: true },
    });
    if (!payment) throw new BusinessError("Pagamento não encontrado.");
    // R1 (doc 191 §26/§30): recibo do provedor é história financeira durável desde a criação — nunca removível
    // por operador (mesmo com a venda reaberta e sem case ancorado). Estorno/ajuste é slice futuro (PaymentAdjustment).
    if (payment.source === "PROVIDER") {
      throw new BusinessError(
        "Este é um recibo de pagamento online (provedor) e não pode ser removido. Para estornar, trate por conciliação/estorno.",
      );
    }
    await ensureEditable(tx, payment.saleId);

    // PAY-12/DATA-030 CASE-ONLY HARDENING (doc 184) — IMUTABILIDADE DE AUDITORIA (DATA-016):
    // NÃO apagamos cases de conciliação para "liberar" a remoção do recibo. O caminho normal — remover um
    // pagamento rascunho enquanto a venda está ABERTA — não gera case algum (detecção movida para a conclusão),
    // então nada precisa ser apagado. Se, ainda assim, existir um case DURÁVEL ancorado neste SalePayment
    // (ex.: venda concluída → case criado → reaberta; ou case de BACKFILL), o RESTRICT do FK é intencional:
    // falhamos com erro de negócio explícito em vez de destruir o histórico financeiro.
    const anchored = await tx.paymentReconciliationCase.count({ where: { anchorSalePaymentId: paymentId } });
    if (anchored > 0) {
      throw new BusinessError(
        "Este pagamento tem uma pendência de conciliação financeira registrada e não pode ser removido. " +
          "Trate a pendência em Financeiro › Conciliação antes de alterar o recibo.",
      );
    }
    await tx.salePayment.delete({ where: { id: paymentId } });
    await recomputeSaleTotals(tx, payment.saleId);
  });
}

// ---------- Concluir / Cancelar ----------

/**
 * Calcula o consumo de ingredientes ao concluir, explodindo:
 *   - SaleItem(productId) → RecipeItems daquele produto
 *   - SaleItem(comboId)   → ComboItems → Recipes daqueles produtos → RecipeItems
 *
 * Retorna mapa ingredientId → quantidade total a sair.
 */
async function computeIngredientConsumption(
  tx: Tx,
  saleId: string,
): Promise<Map<string, Prisma.Decimal>> {
  const items = await tx.saleItem.findMany({
    where: { saleId },
    select: { quantity: true, productId: true, comboId: true },
  });

  const consumption = new Map<string, Prisma.Decimal>();

  // Coleta produtos a explodir (com suas qtds finais)
  const productQty = new Map<string, Prisma.Decimal>();
  for (const it of items) {
    if (it.productId) {
      const cur = productQty.get(it.productId);
      productQty.set(
        it.productId,
        (cur ? toDecimal(cur) : toDecimal(0)).plus(toDecimal(it.quantity)) as unknown as Prisma.Decimal,
      );
    } else if (it.comboId) {
      // Explode combo em produtos
      const comboItems = await tx.comboItem.findMany({
        where: { comboId: it.comboId },
        select: { productId: true, quantity: true },
      });
      for (const ci of comboItems) {
        const totalQ = toDecimal(it.quantity).mul(toDecimal(ci.quantity));
        const cur = productQty.get(ci.productId);
        productQty.set(
          ci.productId,
          (cur ? toDecimal(cur) : toDecimal(0)).plus(totalQ) as unknown as Prisma.Decimal,
        );
      }
    }
  }

  // Para cada produto acumulado, busca a recipe e explode em ingredientes
  for (const [productId, qty] of productQty.entries()) {
    const recipe = await tx.recipe.findUnique({
      where: { productId },
      select: { id: true },
    });
    if (!recipe) continue; // sem ficha técnica → ignora consumo
    const recipeItems = await tx.recipeItem.findMany({
      where: { recipeId: recipe.id },
      select: { ingredientId: true, quantity: true },
    });
    for (const ri of recipeItems) {
      const ingQty = toDecimal(qty).mul(toDecimal(ri.quantity));
      const cur = consumption.get(ri.ingredientId);
      consumption.set(
        ri.ingredientId,
        (cur ? toDecimal(cur) : toDecimal(0)).plus(ingQty) as unknown as Prisma.Decimal,
      );
    }
  }

  return consumption;
}

/** R1 (doc 191 §11): mapeia o billingType persistido do provedor → PaymentMethod. FAIL-CLOSED em tipo desconhecido
 *  (BOLETO→OUTRO é mapeamento explícito, não fallback universal). */
function mapProviderBillingTypeToMethod(billingType: string): PaymentMethod {
  switch (billingType) {
    case "PIX":
      return PaymentMethod.PIX;
    case "CREDIT_CARD":
      return PaymentMethod.CARTAO_CREDITO;
    case "BOLETO":
      return PaymentMethod.OUTRO;
    default:
      throw new BusinessError(`Tipo de cobrança do provedor não suportado para recibo: ${billingType}.`);
  }
}

/**
 * R1 (doc 191 §12/§16/§22/§24) — cria o recibo contábil canônico do provedor (`source=PROVIDER`) de forma idempotente,
 * a partir de FATOS PERSISTIDOS (não confia em input do caller). Chamado SÓ por `concludeSaleCore` quando o webhook/PAY-13
 * passou o contexto interno. Deriva/verifica saleId (posse), estado (RECEIVED/CONFIRMED) e method (billingType) do próprio
 * OnlinePayment locked. `amount` = valor do provedor já validado por PAY-13. fee/net = NULL (desconhecidos, doc 191 §9/§10).
 * Idempotência: UNIQUE(onlinePaymentId). Em colisão → verifica identidade financeira; divergência → FAIL CLOSED.
 */
async function ensureProviderSalePayment(
  tx: Tx,
  saleId: string,
  ctx: { onlinePaymentId: string; amount: Prisma.Decimal | number | string; billingType: string },
): Promise<void> {
  const op = await tx.onlinePayment.findUnique({
    where: { id: ctx.onlinePaymentId },
    select: { saleId: true, status: true },
  });
  if (!op || op.saleId !== saleId) throw new BusinessError("[R1] OnlinePayment não pertence à venda concluída.");
  if (op.status !== "RECEIVED" && op.status !== "CONFIRMED") {
    throw new BusinessError("[R1] recibo do provedor exige OnlinePayment RECEIVED/CONFIRMED.");
  }
  const method = mapProviderBillingTypeToMethod(ctx.billingType);
  const amount = toDecimal(ctx.amount);
  const existing = await tx.salePayment.findUnique({
    where: { onlinePaymentId: ctx.onlinePaymentId },
    select: { source: true, saleId: true, method: true, amount: true },
  });
  if (existing) {
    // §24 verificação de conflito: identidade financeira = {source,saleId,amount,method,onlinePaymentId}. fee/net FORA.
    const ok =
      existing.source === "PROVIDER" &&
      existing.saleId === saleId &&
      existing.method === method &&
      toDecimal(existing.amount ?? 0).eq(amount);
    if (!ok) throw new BusinessError("[R1] recibo do provedor divergente para o mesmo OnlinePayment — fail-closed.");
    return; // idempotente: já existe e casa
  }
  await tx.salePayment.create({
    data: {
      saleId,
      source: "PROVIDER",
      onlinePaymentId: ctx.onlinePaymentId,
      method,
      amount: amount.toFixed(2),
      feePercent: null, // §9/§10: taxa/líquido do provedor desconhecidos (não tipados) → NULL, nunca fee=0/net=gross.
      feeAmount: null,
      netAmount: null,
      notes: "Recibo do provedor (Asaas).",
    },
  });
}

/**
 * Abstração ÚNICA e IDEMPOTENTE de conclusão de venda (balcão e online).
 *
 * Roda SEMPRE dentro de uma transação (recebe o `tx`). NÃO faz I/O externo
 * (WhatsApp/push) — isso é responsabilidade de quem chama, FORA da transação.
 *
 * Comportamento explícito:
 *  - **status**: claim atômico ABERTA→CONCLUIDA via `updateMany` condicional
 *    (DATA-001/006). Só um concorrente vence; o perdedor não repete efeitos.
 *  - **closedById**: opcional — balcão passa o operador; online passa `null`.
 *  - **estoque**: baixa SAIDA por ingrediente (só o vencedor do claim).
 *  - **totais**: `recomputeSaleTotals`.
 *  - **fidelidade**: `applyEarnForSale` (idempotente por saleId).
 *  - **idempotente**: se a venda não está mais ABERTA, retorna `concluded:false`
 *    sem repetir nada (chamada dupla/concorrente é segura).
 *
 * Retorna `{ concluded, closed, loyalty }`. `loyalty.redeemedCouponCode` sinaliza
 * ao chamador que deve notificar o resgate (fora da transação).
 */
export async function concludeSaleCore(
  tx: Prisma.TransactionClient,
  saleId: string,
  opts: {
    byUserId?: string | null;
    /**
     * R1 (doc 191 §12–§14): contexto INTERNO de recibo do provedor aceito. Construído SOMENTE pelo
     * fluxo webhook/PAY-13 já validado+locked (payment.service), NUNCA por caller manual/UI/action.
     * Presente ⇒ cria um SalePayment `source=PROVIDER` (após o claim, antes de recomputeSaleTotals).
     * `amount` = valor do provedor JÁ validado por PAY-13 contra o payable pré-recibo (não se autovalida).
     */
    acceptedProviderSettlement?: { onlinePaymentId: string; amount: Prisma.Decimal | number | string; billingType: string };
  } = {},
): Promise<{
  concluded: boolean;
  closed: Awaited<ReturnType<typeof tx.sale.findUniqueOrThrow>>;
  loyalty: Awaited<ReturnType<typeof applyEarnForSale>> | null;
}> {
  const sale = await tx.sale.findUnique({
    where: { id: saleId },
    include: { _count: { select: { items: true } } },
  });
  if (!sale) throw new BusinessError("Venda não encontrada.");
  if (sale.status !== SaleStatus.ABERTA) {
    // Idempotente: já concluída/cancelada → não repete efeitos.
    return { concluded: false, closed: sale, loyalty: null };
  }
  if (sale._count.items === 0) {
    throw new BusinessError("Adicione ao menos 1 item antes de concluir.");
  }

  // DATA-001/006: reivindica a transição de forma atômica. Sob corrida, só um
  // UPDATE casa `status=ABERTA` (count 1); os demais recebem count 0 e saem
  // sem baixar estoque nem creditar fidelidade.
  const claim = await tx.sale.updateMany({
    where: { id: saleId, status: SaleStatus.ABERTA },
    data: {
      status: SaleStatus.CONCLUIDA,
      closedAt: new Date(),
      closedById: opts.byUserId ?? null,
    },
  });
  if (claim.count === 0) {
    const current = await tx.sale.findUniqueOrThrow({ where: { id: saleId } });
    return { concluded: false, closed: current, loyalty: null };
  }

  // Vencedor do claim: baixa estoque + recomputa totais + fidelidade.
  const consumption = await computeIngredientConsumption(tx, saleId);
  for (const [ingredientId, qty] of consumption.entries()) {
    const qtyDecimal = toDecimal(qty);
    if (qtyDecimal.lte(0)) continue;
    await tx.stockMovement.create({
      data: {
        ingredientId,
        type: StockMovementType.SAIDA,
        quantity: qtyDecimal.toFixed(4),
        referenceType: REFERENCE_TYPE_SALE,
        referenceId: saleId,
        userId: opts.byUserId ?? null,
      },
    });
  }
  // R1 (doc 191 §15/§16): recibo do provedor aceito é criado AQUI — depois do claim autoritativo (a decisão de
  // conclusão já foi tomada por PAY-13 + claim, ANTES deste ponto), antes de recomputeSaleTotals (para totalPaid
  // já refletir o recibo). O recibo NÃO participa da validação de si mesmo (§16). Só existe se o webhook passou
  // o contexto interno acceptedProviderSettlement (callers manuais nunca passam).
  if (opts.acceptedProviderSettlement) {
    await ensureProviderSalePayment(tx, saleId, opts.acceptedProviderSettlement);
  }

  await recomputeSaleTotals(tx, saleId);

  // PAY-12/DATA-030 CASE-ONLY HARDENING (doc 184, §28) — FRONTEIRA DE COMPROMISSO.
  // Ao concluir, os recibos locais (SalePayment) deixam de ser rascunho e viram liquidação aceita: o SalePayment
  // congela (ensureEditable bloqueia add/remove fora de ABERTA). É AQUI, não em `addSalePayment`, que um recibo PIX
  // manual sem prova externa vira o fato durável MANUAL_RECEIPT_UNVERIFIED (âncora = o próprio SalePayment). Idempotente
  // (índice único FULL por âncora + createMany skipDuplicates) → reabrir/reconcluir não duplica. #37: se a Sale tem
  // OnlinePayment RECEIVED/CONFIRMED, o PIX manual pode espelhar a cobrança online → ambíguo, NÃO afirmar não-verificado.
  {
    const { isManualUnverifiableMethod } = await import("@/domain/payment-reconciliation");
    const { ensureManualUnverifiedCase } = await import("./payment-reconciliation.service");
    const manualPix = await tx.salePayment.findMany({
      // R1 (doc 191 §28): SÓ recibos MANUAL geram MANUAL_RECEIPT_UNVERIFIED; recibo do provedor (source=PROVIDER) é verificável.
      where: { saleId, source: "MANUAL", method: { in: [PaymentMethod.PIX] } },
      select: { id: true, method: true, amount: true },
    });
    const eligible = manualPix.filter((p) => isManualUnverifiableMethod(p.method));
    if (eligible.length > 0) {
      const hasOnline = await tx.onlinePayment.count({ where: { saleId, status: { in: ["RECEIVED", "CONFIRMED"] } } });
      if (hasOnline === 0) {
        const now = new Date();
        for (const p of eligible) {
          await ensureManualUnverifiedCase(tx, { saleId, salePaymentId: p.id, observed: p.amount, occurredAt: now });
        }
      }
    }
  }

  const loyaltyResult = await applyEarnForSale(tx, saleId);
  const closed = await tx.sale.findUniqueOrThrow({ where: { id: saleId } });

  // OPS/EXT-02: notificação de resgate de fidelidade CENTRALIZADA aqui — nasce SÓ se um
  // novo redeem foi criado, na MESMA tx da conclusão. UNIQUE(LOYALTY_REDEEM, redeemTxId)
  // → concorrência/retry não duplica. Cobre balcão/online/encomenda (todos passam por
  // concludeSaleCore). Os callers NÃO enviam LOYALTY_REDEEM diretamente.
  if (loyaltyResult?.redeemedTransactionId && closed.customerId) {
    const customer = await tx.customer.findUnique({
      where: { id: closed.customerId },
      select: { name: true, phone: true },
    });
    if (customer?.phone) {
      const first = customer.name?.split(/\s+/)[0] ?? "";
      await enqueueOutbound(tx, {
        purpose: OUTBOUND_PURPOSE.LOYALTY_REDEEM,
        aggregateType: "LOYALTY_TRANSACTION",
        aggregateId: loyaltyResult.redeemedTransactionId,
        recipient: customer.phone,
        message: `Parabéns${first ? `, ${first}` : ""}! 🎉 Você atingiu 100 pontos no cartão fidelidade da Casa Roxa e ganhou um cupom de R$ 10: *${loyaltyResult.redeemedCouponCode}* (válido por 30 dias).`,
      });
    }
  }

  return { concluded: true, closed, loyalty: loyaltyResult };
}

/**
 * F1.1/F1.2 — PREDICADO CANÔNICO DE QUITAÇÃO (fonte única, doc 122 §19 / doc 124).
 * Recalcula os totais na MESMA transação (`recomputeSaleTotals`: totalPaid = Σ SalePayment.amount,
 * qualquer método; OnlinePayment PENDING não conta) e exige `totalPaid + desconto explícito ≥ totalRevenue`.
 * O desconto explícito só existe na conclusão manual do PDV (decisão do operador enviada na action);
 * KDS/IA/progress nunca o informam. Lança erro humano, sem expor totais/Prisma/enum.
 */
async function assertSaleSettledForCompletion(
  tx: Tx,
  saleId: string,
  opts: { explicitDiscount?: number | null; verb?: string } = {},
): Promise<void> {
  // DATA-034 (doc 145): quitação = `totalPaid` × `effectiveSettlementTarget = (Σ itens − cupom) − descontoExplícito`,
  // sob o MESMO lock da Sale usado pelos pagamentos (corrida pagamento × desconto explícito resolvida pela ordem do lock).
  await lockSaleForUpdate(tx, saleId);
  await recomputeSaleTotals(tx, saleId);
  const st = await readPayableState(tx, saleId);
  const discount = toDecimal(opts.explicitDiscount ?? 0);
  const target = payableOrBusiness(() => computeSettlementTarget({ basePayable: st.basePayable, explicitDiscount: discount.gt(0) ? discount : 0 }));
  if (st.currentPaid.gt(target)) {
    // Nunca concluir silenciosamente uma venda paga acima do devido (novo desconto sobre pagamento já feito, ou
    // venda histórica sobrepagada ainda aberta): decisão humana — ajustar o desconto/pagamento antes.
    throw new BusinessError(
      discount.gt(0)
        ? `O desconto informado (${brl(discount)}) reduziria o valor devido para ${brl(target)}, menos do que o total já pago (${brl(st.currentPaid)}). Ajuste o desconto ou o pagamento antes de ${opts.verb ?? "concluir"}.`
        : `O total pago (${brl(st.currentPaid)}) é maior que o valor devido (${brl(target)}). Ajuste o pagamento antes de ${opts.verb ?? "concluir"}.`,
    );
  }
  const restante = target.minus(st.currentPaid);
  if (restante.gt(0)) {
    throw new BusinessError(
      `Venda ainda não paga (faltam R$ ${restante.toFixed(2).replace(".", ",")}). ` +
        `Registre o pagamento no PDV ou em Vendas antes de ${opts.verb ?? "concluir"}.`,
    );
  }
}

/**
 * Wrapper de BAIXO NÍVEL (sem policy): abre a tx e chama `concludeSaleCore`. Uso interno/testes
 * (DATA-001/009/018/019 concluem fixtures sem pagamento por aqui). NÃO é entrypoint de superfície:
 * a conclusão MANUAL (PDV, /vendas/[id]) passa por `completeSaleManually` (boundary F1.2).
 */
export async function concludeSale(saleId: string, userId: string) {
  // OPS/EXT-02: a notificação de resgate de fidelidade é enfileirada DENTRO de
  // `concludeSaleCore` (mesma tx que cria o redeem), não mais enviada aqui via sendText.
  const { closed } = await prisma.$transaction((tx) =>
    concludeSaleCore(tx, saleId, { byUserId: userId }),
  );
  return closed;
}

/**
 * F1.2 (DATA-032) — BOUNDARY de conclusão MANUAL (PDV e /vendas/[id] via `concludeSaleAction`).
 * Policy aqui, efeitos em `concludeSaleCore`:
 *  - venda CANCELADA → fail-closed (não reabre/ressuscita; PAY-10 depende disso);
 *  - venda VINCULADA a OrderRequest → fail-closed: o lifecycle pertence à encomenda
 *    (`setOrderRequestStatus(ENTREGUE)` → core). Sem delegação cega — o entrypoint errado falha;
 *  - venda já CONCLUIDA → no-op idempotente (0 efeitos duplicados; closedAt/closedById preservados);
 *  - venda pura ABERTA → predicado de quitação (com desconto explícito do PDV) → core.
 * Tudo numa única transação, sobre o estado ATUAL do banco (request fabricado falha igual à UI).
 */
export async function completeSaleManually(
  saleId: string,
  userId: string,
  opts: { explicitDiscount?: number | null } = {},
) {
  return prisma.$transaction(async (tx) => {
    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      select: { status: true, orderRequest: { select: { id: true } } },
    });
    if (!sale) throw new BusinessError("Venda não encontrada.");
    if (sale.status === SaleStatus.CONCLUIDA) {
      return tx.sale.findUniqueOrThrow({ where: { id: saleId } });
    }
    if (sale.status === SaleStatus.CANCELADA) {
      throw new BusinessError("Venda cancelada não pode ser concluída.");
    }
    if (sale.orderRequest) {
      throw new BusinessError(
        "Esta venda pertence a uma encomenda — conclua a entrega pela encomenda.",
      );
    }
    await assertSaleSettledForCompletion(tx, saleId, {
      explicitDiscount: opts.explicitDiscount,
      verb: "concluir",
    });
    const { closed } = await concludeSaleCore(tx, saleId, { byUserId: userId });
    return closed;
  });
}

/**
 * Reabre uma venda CONCLUÍDA pra correção (vendedor errou item/preço).
 * Remove as SAÍDAS de estoque criadas na conclusão — ao concluir de novo,
 * elas são recriadas com os itens corrigidos. Bloqueado se houver NFC-e.
 */
export async function reopenSale(saleId: string) {
  return prisma.$transaction(async (tx) => {
    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      include: { fiscalDocument: { select: { id: true } } },
    });
    if (!sale) throw new BusinessError("Venda não encontrada.");
    if (sale.status !== SaleStatus.CONCLUIDA) {
      throw new BusinessError("Apenas vendas concluídas podem ser reabertas.");
    }
    if (sale.fiscalDocument) {
      throw new BusinessError(
        "Esta venda tem NFC-e emitida — cancele a nota fiscal antes de reabrir.",
      );
    }
    await tx.stockMovement.deleteMany({
      where: {
        referenceType: REFERENCE_TYPE_SALE,
        referenceId: saleId,
        type: StockMovementType.SAIDA,
      },
    });
    return tx.sale.update({
      where: { id: saleId },
      data: { status: SaleStatus.ABERTA, closedAt: null, closedById: null },
    });
  });
}

/**
 * PAY-12a (doc 163) — CORE transacional canônico de cancelamento de Sale. Único
 * lugar que aplica os efeitos: claim atômico (DATA-010A), reversão de estoque
 * (AJUSTE), estorno de fidelidade (DATA-019 · mesma tx) e liberação de reserva —
 * tudo na transação do chamador. NÃO toca em pagamentos: SalePayment,
 * OnlinePayment, status do provedor, paidAt e receivedAmount são PRESERVADOS
 * (nenhum refund/void — PAY-12 permanece aberto). Idempotente: Sale já CANCELADA
 * → no-op (retorna a venda atual, sem re-reverter). Reutilizado por `cancelSale`
 * (admin direto / tool de IA) e pelo cancelamento de OrderRequest vinculada
 * (`setOrderRequestStatus`), eliminando o bypass W3 de estoque/fidelidade/ator.
 */
export async function cancelSaleCore(
  tx: Tx,
  saleId: string,
  userId: string,
  reason: string | null,
) {
    const sale = await tx.sale.findUnique({ where: { id: saleId } });
    if (!sale) throw new BusinessError("Venda não encontrada.");
    if (sale.status === SaleStatus.CANCELADA) {
      return sale; // idempotente: já cancelada — nada a reverter de novo
    }

    // DATA-010A: claim atômico da transição a partir do status lido. Só o vencedor
    // (count===1) reverte estoque/reserva; concorrentes recebem count===0 e saem
    // idempotentes (já cancelada) ou por conflito — nunca duplicam efeitos.
    const claim = await tx.sale.updateMany({
      where: { id: saleId, status: sale.status },
      data: {
        status: SaleStatus.CANCELADA,
        cancelledAt: new Date(),
        cancelledById: userId,
        cancelReason: reason,
      },
    });
    if (claim.count === 0) {
      const current = await tx.sale.findUniqueOrThrow({ where: { id: saleId } });
      if (current.status === SaleStatus.CANCELADA) return current; // idempotente
      throw new BusinessError("A venda mudou de estado durante o cancelamento.");
    }

    if (sale.status === SaleStatus.CONCLUIDA) {
      // Reverte movimentos de estoque com AJUSTE positivo
      const saidas = await tx.stockMovement.findMany({
        where: {
          referenceType: REFERENCE_TYPE_SALE,
          referenceId: saleId,
          type: StockMovementType.SAIDA,
        },
        select: { ingredientId: true, quantity: true },
      });
      for (const s of saidas) {
        await tx.stockMovement.create({
          data: {
            ingredientId: s.ingredientId,
            type: StockMovementType.AJUSTE,
            quantity: s.quantity,
            referenceType: REFERENCE_TYPE_SALE_REVERT,
            referenceId: saleId,
            notes: "Reversão automática por cancelamento de venda.",
            userId,
          },
        });
      }

      // DATA-019 (Regra D): estorno contábil da fidelidade NA MESMA transação. Falha aqui
      // faz rollback do cancelamento inteiro (atomicidade). Idempotente (UNIQUE reversesId).
      const rev = await reverseLoyaltyForCancelledSale(tx, saleId);
      if (rev && sale.customerId) {
        const customer = await tx.customer.findUnique({
          where: { id: sale.customerId },
          select: { name: true, phone: true },
        });
        if (customer?.phone) {
          const s = await tx.settings.findUnique({ where: { id: 1 }, select: { businessName: true } });
          const businessName = s?.businessName ?? "Casa Roxa";
          const first = customer.name?.split(/\s+/)[0] ?? "";
          const lines = [
            `*${businessName}*`,
            ``,
            `Olá${first ? `, ${first}` : ""}. Uma compra sua foi cancelada e ajustamos seu cartão fidelidade.`,
            `Pontos estornados: -${rev.earnReversed}. Saldo atual: ${rev.balanceAfter} pts.`,
          ];
          if (rev.couponsInvalidated.length > 0) {
            lines.push(`O cupom de recompensa gerado nessa compra foi cancelado.`);
          }
          if (rev.balanceAfter < 0) {
            lines.push(`Seu saldo ficou negativo; seus próximos pontos serão usados para compensar.`);
          }
          // OPS/EXT-02: intenção durável (mesma tx). aggregateId = REVERSAL do EARN → dedup no retry.
          await enqueueOutbound(tx, {
            purpose: OUTBOUND_PURPOSE.LOYALTY_REVERSAL,
            aggregateType: "LOYALTY_TRANSACTION",
            aggregateId: rev.reversalEarnTxId,
            recipient: customer.phone,
            message: lines.join("\n"),
          });
        }
      }
    }

    // Libera reserva de pré-venda (se houver) — devolve disponibilidade
    if (sale.salesEventId) {
      const { releaseSalesEventReservation } = await import(
        "./sales-event.service"
      );
      await releaseSalesEventReservation(tx, saleId);
    }

    // PAY-12 (schema61, doc 182 §25): cancelamento autoritativo com recibo preservado → case de conciliação
    // idempotente NA MESMA TX. Recibos locais (SalePayment) congelam aqui (venda deixa de ser ABERTA). Provider
    // receipt (OnlinePayment RECEIVED/CONFIRMED) é âncora distinta (não deduplicar por pertencer à mesma Sale).
    {
      const { ensureCancelledLocalReceiptCase, ensureCancelledProviderReceiptCase } = await import(
        "./payment-reconciliation.service"
      );
      const [localPays, op] = await Promise.all([
        tx.salePayment.findMany({ where: { saleId }, select: { amount: true } }),
        tx.onlinePayment.findUnique({ where: { saleId }, select: { id: true, status: true, value: true } }),
      ]);
      const localTotal = sumDecimal(localPays.map((p) => p.amount));
      if (localTotal.gt(0)) {
        const st = await readPayableState(tx, saleId);
        await ensureCancelledLocalReceiptCase(tx, {
          saleId,
          observedLocalReceipts: localTotal,
          settlementTarget: st.basePayable,
          occurredAt: new Date(),
        });
      }
      if (op && (op.status === "RECEIVED" || op.status === "CONFIRMED")) {
        await ensureCancelledProviderReceiptCase(tx, {
          saleId,
          onlinePaymentId: op.id,
          observed: op.value,
          occurredAt: new Date(),
        });
      }
    }

    return tx.sale.findUniqueOrThrow({ where: { id: saleId } });
}

/** OrderRequest em estado operacional NÃO-terminal — a encomenda ainda é a
 *  autoridade do ciclo de vida (a Sale não pode ser cancelada por fora sem
 *  divergir). Terminais (ENTREGUE/CANCELADA/RECUSADA) não têm autoridade ativa. */
const ORDER_REQUEST_ACTIVE = new Set<string>([
  "PENDENTE",
  "APROVADA",
  "EM_PRODUCAO",
  "PRONTA",
]);

/**
 * W1/W2 — cancelamento direto por ADMIN (`/vendas/[id]`) e tool de IA (`cancel_sale`,
 * que delega aqui). Preserva o contrato público: cancelar venda já CANCELADA é erro
 * explícito.
 *
 * PAY-12a.1 (doc 164) — AUTORIDADE DA ENCOMENDA: se a Sale está vinculada a uma
 * OrderRequest em estado NÃO-terminal, o cancelamento direto NÃO pode ocorrer por
 * fora (produziria Sale CANCELADA + OrderRequest ativa — divergência proibida).
 * Delegamos ao orchestrator já existente (`setOrderRequestStatus(..,"CANCELADA")`),
 * que cancela OrderRequest → Sale (via `cancelSaleCore`) na ordem de locks
 * estabelecida, com estoque/fidelidade/ator corretos. Sem terceiro fluxo, sem
 * inversão de locks. Encomenda terminal (ou sem vínculo) → cancelamento direto
 * canônico. Idempotente/atômico como o core.
 */
export async function cancelSale(
  saleId: string,
  userId: string,
  reason: string | null,
) {
  const link = await prisma.sale.findUnique({
    where: { id: saleId },
    select: {
      status: true,
      orderRequest: { select: { id: true, status: true } },
    },
  });
  if (!link) throw new BusinessError("Venda não encontrada.");
  if (link.status === SaleStatus.CANCELADA) {
    throw new BusinessError("Venda já está cancelada.");
  }

  // Vínculo ativo → delega para a autoridade da encomenda (convergência atômica).
  if (link.orderRequest && ORDER_REQUEST_ACTIVE.has(link.orderRequest.status)) {
    const { setOrderRequestStatus } = await import("./order-request.service");
    await setOrderRequestStatus(link.orderRequest.id, "CANCELADA", userId);
    return prisma.sale.findUniqueOrThrow({ where: { id: saleId } });
  }

  // Sem vínculo (ou encomenda já terminal) → cancelamento direto canônico.
  return prisma.$transaction(async (tx) => {
    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      select: { status: true },
    });
    if (!sale) throw new BusinessError("Venda não encontrada.");
    if (sale.status === SaleStatus.CANCELADA) {
      throw new BusinessError("Venda já está cancelada.");
    }
    return cancelSaleCore(tx, saleId, userId, reason);
  });
}

// ---------- KPIs (dashboard) ----------

export async function getRevenueLast30Days() {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const sales = await prisma.sale.findMany({
    where: {
      status: SaleStatus.CONCLUIDA,
      closedAt: { gte: since },
    },
    select: { totalRevenue: true, totalCost: true, totalNet: true },
  });
  const revenue = sumDecimal(sales.map((s) => s.totalRevenue));
  const cost = sumDecimal(sales.map((s) => s.totalCost));
  const net = sumDecimal(sales.map((s) => s.totalNet));
  return {
    revenue: Number(revenue),
    cost: Number(cost),
    net: Number(net),
    count: sales.length,
    cmv: revenue.gt(0) ? cost.div(revenue).toNumber() : null,
  };
}

export async function countOpenSalesOlderThan24h() {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return prisma.sale.count({
    where: {
      status: SaleStatus.ABERTA,
      createdAt: { lte: cutoff },
    },
  });
}

// ---------- Util pra forms ----------

export async function listActiveProductsForSale() {
  return prisma.product.findMany({
    where: { active: true },
    orderBy: [{ category: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      category: true,
      salePrice: true,
      totalCost: true,
      scaleCode: true,
      barcode: true,
    },
  });
}

export async function listActiveCombosForSale() {
  return prisma.combo.findMany({
    where: { active: true },
    orderBy: [{ category: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      category: true,
      salePrice: true,
      totalCost: true,
    },
  });
}

export { SaleStatus, SaleSource, PaymentMethod, SaleProgress };

// ---------- Tracking ----------

export type ProgressUpdate = {
  progress: SaleProgress;
  /** Estimativa em minutos (opcional). Null/undefined = não muda. */
  estimateMinutes?: number | null;
};

/**
 * Atualiza progress do pedido (admin). Estágios NÃO terminais só mudam a etapa
 * visível ao cliente (não mudam status). progressUpdatedAt fica registrado.
 *
 * F1.1 (DATA-031) — INVARIANTE TERMINAL: `progress = ENTREGUE` não pode coexistir
 * com `status = ABERTA`. Este setter é a fronteira de defesa (único escritor de
 * `Sale.progress`): ao receber ENTREGUE numa venda PURA ainda ABERTA, delega para
 * a primitive canônica `concludeSaleCore` NA MESMA transação do claim de progress
 * (tudo ou nada). Venda CANCELADA → fail-closed (não reabre/ressuscita/conclui;
 * PAY-10 depende dessa separação). Venda VINCULADA a OrderRequest → fail-closed:
 * a conclusão pertence ao lifecycle da encomenda (setOrderRequestStatus ENTREGUE →
 * concludeSaleCore), nunca ao setter genérico. Venda já CONCLUIDA → só alinha o
 * progress (concludeSaleCore é idempotente; zero efeito duplicado).
 * NÃO impõe o inverso (CONCLUIDA ⇒ ENTREGUE): encomendas têm projeção própria.
 *
 * Dispara notificação WhatsApp pro cliente quando entra em CONFIRMADO,
 * PRONTO ou SAIU_ENTREGA — se a config + toggle do evento estiverem ligados.
 */
export async function setSaleProgress(
  saleId: string,
  input: ProgressUpdate,
  opts: { byUserId?: string | null } = {},
) {
  type DirectNotify = {
    phone: string;
    message: string;
    event: Parameters<typeof sendText>[0]["event"];
    toggleField: Parameters<typeof sendText>[0]["toggleField"];
    customerId: string | null;
  };

  const result = await prisma.$transaction(async (tx) => {
    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      select: {
        id: true,
        number: true,
        customerName: true,
        status: true,
        progress: true,
        customerId: true,
        notes: true,
        customer: { select: { phone: true } },
        // B2.5 (R1/R7): relação REAL (nunca notes) → esta Sale é a sombra de uma encomenda?
        orderRequest: { select: { id: true } },
        // UX-MSG-ENTREGA (26/09/2026): o aviso de "pronto" da venda pura precisa saber se é
        // entrega ou retirada — a Sale não tem modalidade, então o sinal vem do item de taxa
        // de entrega (+ a linha `Endereço:` das observações). Ver domain/venda-entrega.ts.
        items: { select: { product: { select: { name: true } }, combo: { select: { name: true } } } },
      },
    });
    if (!sale) throw new BusinessError("Venda não encontrada.");

    // Idempotência: já está no progresso destino → NÃO transiciona e NÃO reenvia aviso.
    //
    // Mas a estimativa, se veio explícita, AINDA é gravada. A guarda existe para não repetir
    // transição nem mensagem; silenciar junto uma edição deliberada de horário era efeito
    // colateral, e tornava o botão "Salvar estimativa" da tela da venda puramente decorativo
    // — ele manda a etapa ATUAL, caía aqui e nunca gravava nada (descoberto em 20/10/2026).
    //
    // Na prática os horários só existiam de carona: quem digitava o número e clicava numa
    // etapa DIFERENTE gravava os dois juntos. Essa carona foi removida no mesmo dia (mudar
    // etapa não pode mais mexer no horário), então sem isto aqui não sobraria nenhuma forma
    // de definir horário pela tela da venda.
    if (sale.progress === input.progress) {
      if (input.estimateMinutes !== undefined) {
        const soEstimativa = await tx.sale.update({
          where: { id: saleId },
          data: { progressEstimateMinutes: input.estimateMinutes },
        });
        return { updated: soEstimativa, didTransition: false, notify: null as DirectNotify | null };
      }
      return { updated: sale, didTransition: false, notify: null as DirectNotify | null };
    }

    // F1.1 (DATA-031): estágio TERMINAL exige conclusão canônica na mesma transação.
    if (input.progress === SaleProgress.ENTREGUE) {
      if (sale.status === SaleStatus.CANCELADA) {
        throw new BusinessError(
          "Venda cancelada não pode ser marcada como entregue.",
        );
      }
      if (sale.orderRequest) {
        throw new BusinessError(
          "Esta venda pertence a uma encomenda — conclua a entrega pela encomenda.",
        );
      }
      if (sale.status === SaleStatus.ABERTA) {
        // ADJUDICAÇÃO F1.1 (doc 122): a conclusão é o ponto de SETTLEMENT (após ela
        // `addSalePayment` é bloqueado por ensureEditable e `recomputeSaleTotals` trata
        // o não pago como desconto). O PDV só conclui com restante ≤ 0; o balcão registra
        // o pagamento na retirada/entrega. Logo "Entregue" (KDS/vendas/IA) NÃO pode
        // concluir uma venda pura não quitada — fail-closed com erro humano. Predicado
        // canônico = os mesmos números de recomputeSaleTotals (Σ SalePayment ≥ Σ itens);
        // OnlinePayment PENDING não conta; RECEIVED já concluiu via webhook (status ≠ ABERTA).
        // F1.2: mesmo predicado da conclusão manual (fonte única), sem desconto explícito.
        await assertSaleSettledForCompletion(tx, saleId, { verb: "marcar como entregue" });
        // Venda pura QUITADA: concluir (claim ABERTA→CONCLUIDA, SAIDA, totais, fidelidade) AQUI,
        // dentro da tx do progress. Sem duplicar lógica: a primitive é a canônica.
        const res = await concludeSaleCore(tx, saleId, {
          byUserId: opts.byUserId ?? null,
        });
        if (!res.concluded && res.closed.status !== SaleStatus.CONCLUIDA) {
          // Perdeu a corrida para um cancelamento → rollback total (sem progress).
          throw new BusinessError(
            "A venda mudou de estado durante a entrega. Recarregue e tente novamente.",
          );
        }
        // res.concluded=false com CONCLUIDA = outro completer venceu → só alinhar o progress.
      }
      // CONCLUIDA: só alinha o progress (efeitos já aplicados, idempotente).
    }

    // DATA-010: claim atômico da transição a partir do progresso REAL lido. Só o vencedor
    // (count===1) notifica → N chamadas concorrentes = 1 transição, ≤1 notificação. (Antes
    // era um `sale.update` plano read→update, vulnerável a corrida.)
    const claim = await tx.sale.updateMany({
      where: { id: saleId, progress: sale.progress },
      data: {
        progress: input.progress,
        progressUpdatedAt: new Date(),
        ...(input.estimateMinutes !== undefined
          ? { progressEstimateMinutes: input.estimateMinutes }
          : {}),
      },
    });
    if (claim.count === 0) {
      // Outra operação avançou o progresso → idempotente/conflito, sem reenvio.
      const current = await tx.sale.findUniqueOrThrow({ where: { id: saleId } });
      return { updated: current, didTransition: false, notify: null as DirectNotify | null };
    }

    // B2.5 / R1 — DEDUP DE "PRONTO", POLÍTICA POR EVENTO (estreitada em B2.5.1):
    // Uma Sale vinculada a uma OrderRequest é ENCOMENDA. O "pronto" ao cliente da encomenda tem
    // DONO ÚNICO: a OrderRequest (ORDER_REQUEST_READY, order-request.service) → a Sale vinculada
    // NÃO emite "pronto" (elimina R1 em QUALQUER entrypoint: PDV/KDS/UI/AI). SÓ o READY é suprimido:
    // CONFIRMED e ON_DELIVERY NÃO têm evento equivalente do lado OrderRequest (enum WhatsAppEvent só
    // tem ORDER_REQUEST_RECEIVED/APPROVED/REJECTED/READY) → suprimi-los apagaria comunicação útil sem
    // ser duplicidade. São PRESERVADOS como antes da B2.5 (R2/R7 seguem decisão de produto, não aqui).
    const isEncomenda = sale.orderRequest != null;

    const phoneFromCustomer = sale.customer?.phone ?? null;
    const phoneFromNotes = sale.notes
      ?.split("\n")
      .find((l) => l.toLowerCase().startsWith("telefone:"))
      ?.replace(/[^0-9]/g, "");
    const phone = phoneFromCustomer ?? phoneFromNotes ?? null;

    let notify: DirectNotify | null = null;
    if (phone) {
      const tracking = process.env.PUBLIC_DOMAIN
        ? `https://${process.env.PUBLIC_DOMAIN}/pedido/${saleId}`
        : null;
      const customer = sale.customerName ?? "cliente";
      const eta =
        input.estimateMinutes !== undefined && input.estimateMinutes !== null
          ? ` (em até ~${input.estimateMinutes} min)`
          : "";

      if (input.progress === "PRONTO") {
        if (!isEncomenda) {
          // Venda pura: "pronto" migrado para o outbox durável (SALE_READY), NA MESMA tx do claim.
          // UNIQUE(SALE_READY, SALE, saleId) → retry/concorrência não duplica. Worker entrega depois.
          // UX-MSG-ENTREGA: entrega não manda o cliente buscar na loja — avisa que a moto saiu.
          const ehEntrega = vendaEhEntrega({
            itemNames: sale.items.map((i) => i.product?.name ?? i.combo?.name ?? null),
            notes: sale.notes,
          });
          await enqueueOutbound(tx, {
            purpose: OUTBOUND_PURPOSE.SALE_READY,
            aggregateType: "SALE",
            aggregateId: saleId,
            recipient: phone,
            message: mensagemPedidoPronto({
              numero: sale.number,
              cliente: customer,
              ehEntrega,
              tracking,
            }),
          });
        }
        // Sale de encomenda → SUPRIMIDO (R1): o ORDER_REQUEST_READY da OrderRequest é o único "pronto".
      } else if (input.progress === "CONFIRMADO") {
        // UX-MSG-R6 / OUTBOX-GAP: CONFIRMADO/SAIU_ENTREGA seguem sendText direto (venda pura E encomenda,
        // como antes da B2.5 — não são duplicidade; preservam customerId/saleId no log; migração ao
        // outbox = fase posterior). Enviados FORA da tx (fire-and-forget), só pelo vencedor do claim.
        notify = {
          phone, customerId: sale.customerId,
          event: "ORDER_CONFIRMED", toggleField: "whatsappNotifyConfirmed",
          message: `Olá ${customer}! Seu pedido #${sale.number} na Casa Roxa foi *confirmado* ✅${eta}. Acompanhe em ${tracking ?? "(link no site)"}`,
        };
      } else if (input.progress === "SAIU_ENTREGA") {
        notify = {
          phone, customerId: sale.customerId,
          event: "ORDER_ON_DELIVERY", toggleField: "whatsappNotifyOnDelivery",
          message: `Pedido #${sale.number} *saiu pra entrega* 🛵${eta}. ${customer}, acompanhe em ${tracking ?? "(link no site)"}`,
        };
      }
    }

    const updated = await tx.sale.findUniqueOrThrow({ where: { id: saleId } });
    return { updated, didTransition: true, notify };
  });

  // Envios diretos legados (venda pura, CONFIRMADO/SAIU_ENTREGA) — fora da tx, fire-and-forget.
  if (result.notify) {
    sendText({
      phone: result.notify.phone,
      message: result.notify.message,
      event: result.notify.event,
      toggleField: result.notify.toggleField,
      customerId: result.notify.customerId,
      saleId,
    }).catch((e) => console.error("[setSaleProgress] whatsapp:", e));
  }

  return result.updated;
}

/**
 * Notificações pro admin: pedidos do site (source=SITE) ainda em NOVO.
 * Chamado por polling do bell no header — manter leve.
 */
export async function getNewSiteOrders(limit = 10) {
  return prisma.sale.findMany({
    where: {
      source: SaleSource.SITE,
      progress: SaleProgress.NOVO,
      status: { not: SaleStatus.CANCELADA },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      number: true,
      customerName: true,
      totalRevenue: true,
      createdAt: true,
      _count: { select: { items: true } },
    },
  });
}

/** Versão pública (sem auth) — apenas dados seguros pra exibir ao cliente. */
export async function getPublicSaleTracking(saleId: string) {
  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: {
      id: true,
      number: true,
      occurredAt: true,
      // PAY-04: customerId é interno (só p/ checagem de posse na rota); NÃO é
      // exposto no payload público. customerName (PII) foi REMOVIDO — data
      // minimization: o tracking não precisa do nome do cliente.
      customerId: true,
      status: true,
      progress: true,
      progressUpdatedAt: true,
      progressEstimateMinutes: true,
      totalRevenue: true,
      cancelledAt: true,
      cancelReason: true,
      items: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          quantity: true,
          unitPrice: true,
          totalPrice: true,
          product: { select: { name: true } },
          combo: { select: { name: true } },
        },
      },
    },
  });
  if (!sale) return null;
  return sale;
}
