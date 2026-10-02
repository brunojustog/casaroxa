import { prisma } from "@/lib/prisma";
import { contarHoje } from "@/domain/hoje-filtro";
import { toNumber, toDecimal, roundMoney } from "@/lib/decimal";
import {
  canonicalId, parseCanonicalId, deriveOrigin, deriveOperationalStatus, type OperationalDivergence,
  deriveOperationalPayment, deriveFulfillmentAt,
  type OperationalOrderOrigin, type OperationalOrderStatus,
  type OperationalPaymentStatus, type OperationalConsistency,
} from "@/domain/operational-order";
import { dayBucket, spDayStart, spDayEnd, spDayKey, spWallMinutes, type DayBucket } from "@/lib/operational-day";
import { deriveCapabilities, type OperationalCapabilities } from "@/domain/operational-capabilities";

/**
 * OperationalOrder — camada de LEITURA (B1 / doc 91). Normaliza OrderRequest/Sale/
 * SalesEvent em um conceito único, deduplicando por identidade canônica. READ-ONLY:
 * nenhuma escrita, nenhum trigger, nenhuma correção de dados. Toda entrada exige
 * `actor` autorizado (sem entrypoint público). Sem import de UI/React.
 *
 * DEDUP (invariante central): o universo é DISJUNTO —
 *   (todas as OrderRequests)  ∪  (Sales SEM OrderRequest vinculada).
 * Uma encomenda aprovada (OrderRequest + Sale) aparece UMA vez (linha da OrderRequest,
 * com a Sale dobrada dentro). Nunca duas linhas para o mesmo atendimento físico.
 */

/**
 * COZINHA entra aqui de propósito, não por conveniência de tipo: ela PRECISA ler a fila
 * para trabalhar. O que ela pode FAZER é recortado em `deriveCapabilities` e cobrado de
 * novo no server action — leitura e ação são autorizações diferentes.
 */
export type OperationalActor = { userId: string; role: "ADMIN" | "OPERADOR" | "COZINHA" };

export interface OperationalOrderListItem {
  canonicalId: string;
  displayNumber: string; // "ER-10" (encomenda) | "#123" (venda)
  origin: OperationalOrderOrigin;
  status: OperationalOrderStatus;
  consistency: OperationalConsistency;
  /** Diagnóstico humano quando DIVERGENT (F1.1-UX / doc 131); null quando OK/LEGACY. Nunca habilita ação. */
  divergence: OperationalDivergence | null;
  paymentStatus: OperationalPaymentStatus;
  fulfillmentAt: Date | null;
  fulfillmentSource: string;
  createdAt: Date;
  customer: { id: string | null; name: string | null; phone: string | null };
  itemCount: number;
  totalAmount: number; // BRL (arredondado só na fronteira)
  /** "PICKUP" | "DELIVERY" (encomenda) | null (venda pura — Sale não modela retirada/entrega). */
  deliveryMode: string | null;
  links: { saleId: string | null; orderRequestId: string | null; salesEventId: string | null };
}

/** Linha de item do pedido (B2 / doc 97 — B1 §16 deferiu nomes de item p/ B2). */
export interface OperationalOrderItemLine {
  description: string; // nome do produto/combo (nunca id técnico)
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  notes: string | null;
}

export interface OperationalOrderDetail extends OperationalOrderListItem {
  deliveryMode: string | null;
  notes: string | null;
  items: OperationalOrderItemLine[];
  /** Timeline só com eventos COMPROVÁVEIS (timestamps reais). */
  timeline: { key: string; at: Date }[];
}

export interface OperationalOrderFilters {
  bucket?: DayBucket;
  status?: OperationalOrderStatus[];
  origin?: OperationalOrderOrigin[];
  payment?: OperationalPaymentStatus[]; // filtro derivado (B2 ponto 5) — mesmo padrão de status/origin
  search?: string; // número (ER-n / n), nome, telefone
}
export interface OperationalPagination { offset?: number; limit?: number }

function assertActor(actor: OperationalActor | null | undefined): asserts actor is OperationalActor {
  if (!actor || !actor.userId) throw new Error("OperationalOrder: actor autorizado obrigatório.");
}

// ---------------- selects bounded (sem N+1) ----------------
const SALE_CORE = {
  id: true, number: true, status: true, progress: true, source: true, openedInPdv: true,
  salesEventId: true, salesEventWindowId: true, occurredAt: true, createdAt: true, notes: true,
  customerId: true, customerName: true, totalRevenue: true, totalPaid: true,
  closedAt: true, cancelledAt: true, progressUpdatedAt: true,
  customer: { select: { phone: true } },
  onlinePayment: { select: { status: true } },
  salesEvent: { select: { eventDate: true } },
  salesEventWindow: { select: { startsAt: true } },
  _count: { select: { items: true } },
} as const;

const OR_CORE = {
  id: true, number: true, status: true, requestedFor: true, deliveryMode: true, kind: true,
  pickupPointId: true, depositRequiredCents: true, depositPaidAt: true, createdAt: true, notes: true,
  customerId: true, customerName: true, customerPhone: true, saleId: true, approvedAt: true,
  depositPayment: { select: { status: true } },
  _count: { select: { items: true } },
  sale: { select: SALE_CORE },
} as const;

// Selects de DETALHE = core + linhas de itens (list NÃO carrega itens → sem N+1).
const SALE_ITEMS = {
  select: {
    quantity: true, unitPrice: true, totalPrice: true, notes: true,
    product: { select: { name: true } }, combo: { select: { name: true } },
  },
  orderBy: { createdAt: "asc" },
} as const;
const OR_ITEMS = {
  select: {
    quantity: true, unitPriceSnapshot: true,
    product: { select: { name: true } }, combo: { select: { name: true } },
  },
  orderBy: { createdAt: "asc" },
} as const;
const SALE_DETAIL = { ...SALE_CORE, items: SALE_ITEMS } as const;
const OR_DETAIL = { ...OR_CORE, items: OR_ITEMS, sale: { select: SALE_DETAIL } } as const;

const itemLabel = (r: OrRow): string => r.product?.name ?? r.combo?.name ?? "Item";
function mapSaleItems(rows: SaleRow[]): OperationalOrderItemLine[] {
  return rows.map((r) => ({
    description: itemLabel(r), quantity: toNumber(r.quantity),
    unitPrice: toNumber(r.unitPrice), lineTotal: toNumber(r.totalPrice), notes: r.notes ?? null,
  }));
}
function mapOrItems(rows: OrRow[]): OperationalOrderItemLine[] {
  return rows.map((r) => ({
    description: itemLabel(r), quantity: toNumber(r.quantity), unitPrice: toNumber(r.unitPriceSnapshot),
    // OrderRequestItem não persiste total → deriva com Decimal (sem float).
    lineTotal: toNumber(roundMoney(toDecimal(r.unitPriceSnapshot).mul(toDecimal(r.quantity)))),
    notes: null,
  }));
}

// ---------------- mappers (puros sobre linhas Prisma) ----------------
type OrRow = { [k: string]: any };
type SaleRow = { [k: string]: any };

function mapOrderRequest(o: OrRow): OperationalOrderListItem {
  const sale = o.sale ?? null;
  const origin = deriveOrigin({
    hasOrderRequest: true, salesEventId: sale?.salesEventId ?? null,
    saleSource: sale?.source ?? null, openedInPdv: sale?.openedInPdv ?? false,
  });
  const { status, consistency, divergence } = deriveOperationalStatus({
    orderRequestStatus: o.status, saleStatus: sale?.status ?? null, saleProgress: sale?.progress ?? null,
    openedInPdv: sale?.openedInPdv ?? false,
    concludedByPayment: sale?.onlinePayment?.status === "RECEIVED" || sale?.onlinePayment?.status === "CONFIRMED",
  });
  const isPickupNoDeposit = o.deliveryMode === "PICKUP" && !o.depositRequiredCents;
  const paymentStatus = deriveOperationalPayment({
    totalRevenue: sale?.totalRevenue ?? 0, totalPaid: sale?.totalPaid ?? 0,
    onlineStatus: sale?.onlinePayment?.status ?? o.depositPayment?.status ?? null,
    isPreVenda: !!sale?.salesEventId, isPickupNoDeposit,
  });
  const ff = deriveFulfillmentAt({
    orderRequestRequestedFor: o.requestedFor ?? null,
    salesEventWindowStartsAt: sale?.salesEventWindow?.startsAt ?? null,
    salesEventDate: sale?.salesEvent?.eventDate ?? null,
  });
  return {
    canonicalId: canonicalId({ orderRequestId: o.id, saleId: sale?.id ?? null }),
    displayNumber: `ER-${o.number}`,
    origin, status, consistency, divergence, paymentStatus,
    fulfillmentAt: ff.at, fulfillmentSource: ff.source, createdAt: o.createdAt,
    customer: { id: o.customerId ?? null, name: o.customerName ?? null, phone: o.customerPhone ?? null },
    itemCount: o._count?.items ?? 0,
    totalAmount: sale ? toNumber(sale.totalRevenue) : 0,
    deliveryMode: o.deliveryMode ?? null,
    links: { saleId: sale?.id ?? null, orderRequestId: o.id, salesEventId: sale?.salesEventId ?? null },
  };
}

function mapStandaloneSale(s: SaleRow): OperationalOrderListItem {
  const origin = deriveOrigin({
    hasOrderRequest: false, salesEventId: s.salesEventId ?? null,
    saleSource: s.source ?? null, openedInPdv: s.openedInPdv ?? false,
  });
  const { status, consistency, divergence } = deriveOperationalStatus({
    orderRequestStatus: null, saleStatus: s.status, saleProgress: s.progress,
    // UX-KDS-02: fulfillment da venda pura vem do eixo operacional + discriminadores estruturais (PDV / pago online).
    openedInPdv: s.openedInPdv ?? false,
    concludedByPayment: s.onlinePayment?.status === "RECEIVED" || s.onlinePayment?.status === "CONFIRMED",
  });
  const paymentStatus = deriveOperationalPayment({
    totalRevenue: s.totalRevenue, totalPaid: s.totalPaid,
    onlineStatus: s.onlinePayment?.status ?? null,
    isPreVenda: !!s.salesEventId, isPickupNoDeposit: false,
  });
  const ff = deriveFulfillmentAt({
    orderRequestRequestedFor: null,
    salesEventWindowStartsAt: s.salesEventWindow?.startsAt ?? null,
    salesEventDate: s.salesEvent?.eventDate ?? null,
  });
  return {
    canonicalId: canonicalId({ orderRequestId: null, saleId: s.id }),
    displayNumber: `#${s.number}`,
    origin, status, consistency, divergence, paymentStatus,
    fulfillmentAt: ff.at, fulfillmentSource: ff.source, createdAt: s.createdAt,
    customer: { id: s.customerId ?? null, name: s.customerName ?? null, phone: s.customer?.phone ?? null },
    itemCount: s._count?.items ?? 0,
    totalAmount: toNumber(s.totalRevenue),
    deliveryMode: null, // Sale não modela retirada/entrega
    links: { saleId: s.id, orderRequestId: null, salesEventId: s.salesEventId ?? null },
  };
}

/** Data de referência p/ ordenação/bucket: fulfillment quando existe, senão createdAt (pedido imediato pertence ao dia de criação). */
function refDate(it: OperationalOrderListItem): Date {
  return it.fulfillmentAt ?? it.createdAt;
}

// ---------------- LIST ----------------
export async function listOperationalOrders(
  filters: OperationalOrderFilters,
  pagination: OperationalPagination,
  actor: OperationalActor,
  now: Date = new Date(),
): Promise<{ items: OperationalOrderListItem[]; total: number; queryCount: number }> {
  assertActor(actor);
  const limit = Math.min(Math.max(pagination.limit ?? 25, 1), 100);
  const offset = Math.max(pagination.offset ?? 0, 0);
  const take = offset + limit; // over-fetch p/ merge determinístico entre as 2 fontes

  // Bucket → range de data no campo primário de cada fonte (requestedFor / occurredAt).
  const dateRange =
    filters.bucket === "today" ? { gte: spDayStart(now), lt: spDayEnd(now) }
    : filters.bucket === "future" ? { gte: spDayEnd(now) }
    : filters.bucket === "history" ? { lt: spDayStart(now) }
    : undefined;

  const search = filters.search?.trim();
  const searchNum = search && /^#?(ER-?)?(\d+)$/i.exec(search)?.[2];

  // ---- Fonte 1: OrderRequests (canônicas) ----
  const orWhere: any = {};
  if (dateRange) orWhere.requestedFor = dateRange;
  if (search) {
    orWhere.OR = [
      { customerName: { contains: search, mode: "insensitive" } },
      { customerPhone: { contains: search } },
      ...(searchNum ? [{ number: Number(searchNum) }] : []),
    ];
  }
  // ---- Fonte 2: Sales SEM OrderRequest (disjunto → sem duplicar) ----
  const saleWhere: any = { orderRequest: { is: null } };
  if (dateRange) saleWhere.occurredAt = dateRange;
  if (search) {
    saleWhere.AND = [{ OR: [
      { customerName: { contains: search, mode: "insensitive" } },
      { customer: { phone: { contains: search } } },
      ...(searchNum ? [{ number: Number(searchNum) }] : []),
    ] }];
  }

  const [orRows, saleRows, orTotal, saleTotal] = await Promise.all([
    prisma.orderRequest.findMany({ where: orWhere, select: OR_CORE, orderBy: { requestedFor: "desc" }, take }),
    prisma.sale.findMany({ where: saleWhere, select: SALE_CORE, orderBy: { occurredAt: "desc" }, take }),
    prisma.orderRequest.count({ where: orWhere }),
    prisma.sale.count({ where: saleWhere }),
  ]);

  let items = [...orRows.map(mapOrderRequest), ...saleRows.map(mapStandaloneSale)];

  // Filtros derivados (status/origin/payment) aplicados após o mapeamento (não são colunas diretas).
  // Caveat B1 (§10): filtram dentro da janela sobre-buscada; `total` reflete só bucket/search.
  if (filters.status?.length) items = items.filter((it) => filters.status!.includes(it.status));
  if (filters.origin?.length) items = items.filter((it) => filters.origin!.includes(it.origin));
  if (filters.payment?.length) items = items.filter((it) => filters.payment!.includes(it.paymentStatus));

  // Ordenação canônica determinística: refDate desc, tie-break canonicalId.
  items.sort((a, b) => {
    const d = refDate(b).getTime() - refDate(a).getTime();
    return d !== 0 ? d : a.canonicalId.localeCompare(b.canonicalId);
  });

  const page = items.slice(offset, offset + limit);
  return { items: page, total: orTotal + saleTotal, queryCount: 4 };
}

// ---------------- DETAIL ----------------
export async function getOperationalOrder(cid: string, actor: OperationalActor): Promise<OperationalOrderDetail | null> {
  assertActor(actor);
  const { kind, id } = parseCanonicalId(cid);

  if (kind === "orderRequest") {
    const o = await prisma.orderRequest.findUnique({ where: { id }, select: OR_DETAIL });
    if (!o) return null;
    const base = mapOrderRequest(o);
    // Itens: Sale (autoridade, quando aprovada) senão o que o cliente pediu (OrderRequestItems).
    const items = o.sale?.items ? mapSaleItems(o.sale.items) : mapOrItems(o.items ?? []);
    const timeline = provableTimeline({
      createdAt: o.createdAt, approvedAt: o.approvedAt, saleClosedAt: o.sale?.closedAt ?? null,
      saleCancelledAt: o.sale?.cancelledAt ?? null, progressUpdatedAt: o.sale?.progressUpdatedAt ?? null,
    });
    return { ...base, deliveryMode: o.deliveryMode ?? null, notes: o.notes ?? null, items, timeline };
  }
  const s = await prisma.sale.findUnique({ where: { id }, select: SALE_DETAIL });
  if (!s) return null;
  const base = mapStandaloneSale(s);
  const items = mapSaleItems(s.items ?? []);
  const timeline = provableTimeline({
    createdAt: s.createdAt, approvedAt: null, saleClosedAt: s.closedAt ?? null,
    saleCancelledAt: s.cancelledAt ?? null, progressUpdatedAt: s.progressUpdatedAt ?? null,
  });
  return { ...base, deliveryMode: null, notes: s.notes ?? null, items, timeline };
}

/** Só eventos com timestamp REAL — nada inventado (point 23). */
function provableTimeline(t: {
  createdAt: Date; approvedAt: Date | null; saleClosedAt: Date | null;
  saleCancelledAt: Date | null; progressUpdatedAt: Date | null;
}): { key: string; at: Date }[] {
  const out: { key: string; at: Date }[] = [{ key: "criado", at: t.createdAt }];
  if (t.approvedAt) out.push({ key: "aprovado", at: t.approvedAt });
  if (t.progressUpdatedAt) out.push({ key: "producao_atualizada", at: t.progressUpdatedAt });
  if (t.saleClosedAt) out.push({ key: "concluido", at: t.saleClosedAt });
  if (t.saleCancelledAt) out.push({ key: "cancelado", at: t.saleCancelledAt });
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

// ---------------- AGENDA (futuro por fulfillment) ----------------
export interface AgendaItem extends OperationalOrderListItem {
  /** false → sem horário definido (data-only) → agrupa no fim do dia (ponto 15). */
  hasScheduledTime: boolean;
}
export interface AgendaDay {
  dayKey: string; // "2026-09-05" — dia SP
  items: AgendaItem[];
}
export interface AgendaResult {
  days: AgendaDay[];      // ascendente por dia
  totalOrders: number;
  itemTotal: number;      // soma de itemCount (resumo de capacidade barato — sem N+1)
  horizonDays: number;
  queryCount: number;
}

function hasScheduledTime(it: OperationalOrderListItem): boolean {
  if (!it.fulfillmentAt) return false;
  if (it.fulfillmentSource === "salesEvent.eventDate") return false; // granularidade de dia
  return spWallMinutes(it.fulfillmentAt) !== 0;
}

/**
 * Agenda (B2 / doc 97): OperationalOrders com fulfillment FUTURO (após o fim do dia SP
 * de `now`), agrupados por dia SP. Diferente do bucket `future` do list: filtra pela DATA
 * DE FULFILLMENT derivada (não pelo proxy `occurredAt`), capturando pré-vendas standalone
 * cujo `occurredAt` é passado mas o evento é futuro. READ-ONLY. Exclui CANCELADO (não é
 * compromisso futuro) e itens sem fulfillmentAt (ponto 18 — esses vivem só em /pedidos).
 */
export async function listAgenda(
  actor: OperationalActor,
  now: Date = new Date(),
  opts: { horizonDays?: number } = {},
): Promise<AgendaResult> {
  assertActor(actor);
  const horizonDays = Math.min(Math.max(opts.horizonDays ?? 45, 1), 180);
  const start = spDayEnd(now); // início de amanhã SP (fim de "Hoje")
  const end = new Date(spDayStart(now).getTime() + (horizonDays + 1) * 86_400_000);

  const [orRows, saleRows] = await Promise.all([
    // Fonte 1: encomendas com requestedFor futuro (requestedFor == fulfillment).
    prisma.orderRequest.findMany({
      where: { requestedFor: { gte: start, lt: end } },
      select: OR_CORE, orderBy: { requestedFor: "asc" },
    }),
    // Fonte 2: pré-vendas standalone (Sale sem OrderRequest) cujo evento/janela é futuro.
    prisma.sale.findMany({
      where: {
        orderRequest: { is: null },
        OR: [
          { salesEventWindow: { startsAt: { gte: start, lt: end } } },
          { salesEvent: { eventDate: { gte: start, lt: end } } },
        ],
      },
      select: SALE_CORE, orderBy: { occurredAt: "asc" },
    }),
  ]);

  const mapped: AgendaItem[] = [...orRows.map(mapOrderRequest), ...saleRows.map(mapStandaloneSale)]
    // fulfillmentAt derivado é a autoridade: reconfirma futuro + descarta cancelado/sem-data.
    .filter((it) => it.fulfillmentAt != null && it.fulfillmentAt >= start && it.fulfillmentAt < end && it.status !== "CANCELADO")
    .map((it) => ({ ...it, hasScheduledTime: hasScheduledTime(it) }));

  // Agrupa por dia SP; dentro do dia: com horário primeiro (asc), depois "sem horário".
  const byDay = new Map<string, AgendaItem[]>();
  for (const it of mapped) {
    const key = spDayKey(it.fulfillmentAt!);
    const arr = byDay.get(key);
    if (arr) arr.push(it); else byDay.set(key, [it]);
  }
  const days: AgendaDay[] = [...byDay.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dayKey, items]) => {
      items.sort((a, b) => {
        if (a.hasScheduledTime !== b.hasScheduledTime) return a.hasScheduledTime ? -1 : 1;
        const d = a.fulfillmentAt!.getTime() - b.fulfillmentAt!.getTime();
        return d !== 0 ? d : a.canonicalId.localeCompare(b.canonicalId);
      });
      return { dayKey, items };
    });

  return {
    days,
    totalOrders: mapped.length,
    itemTotal: mapped.reduce((s, it) => s + it.itemCount, 0),
    horizonDays,
    queryCount: 2,
  };
}

// ---------------- HOJE (cockpit operacional) ----------------
// Preview de itens (bounded, mesma query — sem N+1). Serve OrderRequestItem e SaleItem.
const ITEM_PREVIEW = {
  select: { quantity: true, product: { select: { name: true } }, combo: { select: { name: true } } },
  take: 3, orderBy: { createdAt: "asc" },
} as const;
const SALE_TODAY = { ...SALE_CORE, items: ITEM_PREVIEW } as const;
const OR_TODAY = { ...OR_CORE, items: ITEM_PREVIEW } as const; // items = OrderRequestItems (o que foi pedido)

function itemSummary(rows: OrRow[], total: number): string {
  if (!rows.length) return total ? `${total} ${total === 1 ? "item" : "itens"}` : "Sem itens";
  const parts = rows.slice(0, 2).map((r) => {
    const q = toNumber(r.quantity);
    const name = r.product?.name ?? r.combo?.name ?? "Item";
    return q && q !== 1 ? `${q}× ${name}` : name;
  });
  const extra = total - Math.min(rows.length, 2);
  return parts.join(", ") + (extra > 0 ? ` +${extra}` : "");
}

export interface TodayItem extends OperationalOrderListItem {
  itemSummary: string;
  capabilities: OperationalCapabilities;
}
export interface TodayResult {
  today: TodayItem[];      // não-terminais, refDate = hoje (fila principal), asc por refDate
  overdue: TodayItem[];    // não-terminais, refDate < hoje (atrasados), asc
  review: TodayItem[];     // F1.1-UX: DIVERGENTES (diagnóstico humano; fora da fila ativa; sem ação automática)
  /**
   * ENTREGUES de hoje. Antes só existia o contador; os itens eram descartados.
   * Passaram a ser devolvidos quando os cartões do `/hoje` viraram FILTRO — um cartão
   * clicável que não consegue mostrar a própria lista é pior que um cartão estático.
   */
  completedToday: TodayItem[];
  /** Derivado de `completedToday` — nunca contado à parte, para não poder divergir. */
  completedTodayCount: number;
  counts: { revisao: number; aguardando: number; emProducao: number; prontos: number; emEntrega: number; atrasados: number };
  totalOrders: number;     // fila ativa (today + overdue)
  itemTotal: number;       // soma itemCount da fila ativa (resumo de capacidade barato)
  queryCount: number;
}

/**
 * Cockpit HOJE (B3 / doc 101). READ-ONLY. "Hoje" = refDate (fulfillmentAt ?? createdAt) dentro do dia
 * SP corrente. ATRASADOS = não-terminais com refDate < início de hoje (não somem — ponto 3C). Futuro
 * fica na Agenda. Terminais de hoje viram só um contador compacto (ponto 4). Capabilities e contadores
 * derivam do MESMO conjunto (sem N+1 — ponto 27). queryCount=2.
 */
export async function listToday(
  actor: OperationalActor,
  now: Date = new Date(),
  opts: { overdueDays?: number } = {},
): Promise<TodayResult> {
  assertActor(actor);
  const start = spDayStart(now);
  const end = spDayEnd(now);
  const overdueDays = Math.min(Math.max(opts.overdueDays ?? 14, 1), 90);
  const overdueFloor = new Date(start.getTime() - overdueDays * 86_400_000);

  const [orRows, saleRows] = await Promise.all([
    prisma.orderRequest.findMany({
      where: { requestedFor: { gte: overdueFloor, lt: end } },
      select: OR_TODAY, orderBy: { requestedFor: "asc" },
    }),
    prisma.sale.findMany({
      where: {
        orderRequest: { is: null },
        OR: [
          { occurredAt: { gte: overdueFloor, lt: end } },
          { salesEventWindow: { startsAt: { gte: start, lt: end } } },
          { salesEvent: { eventDate: { gte: start, lt: end } } },
        ],
      },
      select: SALE_TODAY, orderBy: { occurredAt: "asc" },
    }),
  ]);

  const toToday = (base: OperationalOrderListItem, rows: OrRow[]): TodayItem => ({
    ...base,
    itemSummary: itemSummary(rows, base.itemCount),
    capabilities: deriveCapabilities({
      status: base.status,
      kind: base.links.orderRequestId ? "orderRequest" : "sale",
      deliveryMode: base.deliveryMode,
      consistency: base.consistency,
      role: actor.role,
    }),
  });

  const all: TodayItem[] = [
    ...orRows.map((o) => toToday(mapOrderRequest(o), o.items ?? [])),
    ...saleRows.map((s) => toToday(mapStandaloneSale(s), s.items ?? [])),
  ];

  const today: TodayItem[] = [];
  const overdue: TodayItem[] = [];
  const review: TodayItem[] = [];
  const completedToday: TodayItem[] = [];
  for (const it of all) {
    const bucket = dayBucket(refDate(it), now);
    if (bucket === "future") continue; // defensivo (query já limita a < end)
    // F1.1-UX (doc 131): registro DIVERGENTE nunca conta como trabalho ativo nem como concluído do dia —
    // vai para a fila de REVISÃO (diagnóstico humano, sem ação automática). Não some, não duplica.
    if (it.consistency === "DIVERGENT") { review.push(it); continue; }
    const terminal = it.status === "ENTREGUE" || it.status === "CANCELADO";
    if (terminal) {
      if (bucket === "today" && it.status === "ENTREGUE") completedToday.push(it);
      continue;
    }
    (bucket === "today" ? today : overdue).push(it);
  }
  const byRef = (a: TodayItem, b: TodayItem) =>
    refDate(a).getTime() - refDate(b).getTime() || a.canonicalId.localeCompare(b.canonicalId);
  today.sort(byRef);
  overdue.sort(byRef);
  review.sort(byRef);
  completedToday.sort(byRef);

  const queue = [...today, ...overdue];
  // Os contadores derivam da MESMA função que a tela usa para filtrar
  // (`src/domain/hoje-filtro.ts`). Antes eram calculados aqui à mão, e isso era uma
  // segunda definição do que significa "em produção" — o tipo de duplicação que deixa o
  // placar e a lista discordarem sem ninguém notar.
  const listas = { today, overdue, review, completedToday };
  return {
    today, overdue, review,
    completedToday,
    completedTodayCount: completedToday.length,
    counts: {
      revisao: contarHoje(listas, "revisao"),
      aguardando: contarHoje(listas, "aguardando"),
      emProducao: contarHoje(listas, "producao"),
      prontos: contarHoje(listas, "prontos"),
      emEntrega: contarHoje(listas, "entrega"),
      atrasados: contarHoje(listas, "atrasados"),
    },
    totalOrders: queue.length,
    itemTotal: queue.reduce((s, i) => s + i.itemCount, 0),
    queryCount: 2,
  };
}
