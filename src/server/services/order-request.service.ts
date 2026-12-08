/**
 * Encomenda / OrderRequest (Sprint 3).
 *
 * Como funciona:
 *   - Cliente público (em /encomenda) OU admin (em /encomendas/nova) cria
 *     uma OrderRequest com data/hora desejada futura.
 *   - Site valida antecedência mínima = Settings.orderLeadTimeHours.
 *   - Admin aprova (eventualmente pedindo sinal) ou recusa. Aprovação
 *     gera uma Sale (status ABERTA, source=ENCOMENDA-marcada via notes,
 *     SaleSource.OUTRO + notes prefixadas).
 *   - Após aprovada, status flow: APROVADA → EM_PRODUCAO → PRONTA → ENTREGUE.
 *     Pode ser CANCELADA a qualquer momento (reverte a Sale via Sale.status=CANCELADA).
 */
import {
  OrderRequestStatus,
  Prisma,
  SaleSource,
  SaleStatus,
  WhatsAppEvent,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { toDecimal, sumDecimal } from "@/lib/decimal";
import { disponivelNoDia, nomeDosDias } from "@/lib/weekday";
import { problemasDaEncomendaDeNatal } from "@/domain/natal";
import {
  isValidKitchenSlot,
  kitchenConfigFromSettings,
} from "@/lib/kitchen-schedule";
import { BusinessError } from "@/server/auth-helpers";
import {
  applyCouponInTransaction,
  validateCouponForOrder,
} from "./coupon.service";
import { sendText } from "./whatsapp.service";
import { concludeSaleCore, cancelSaleCore } from "./sales.service";
import { enqueueOutbound, OUTBOUND_PURPOSE } from "./outbound-notification.service";
import { upsertCustomerFromCheckout } from "./customer.service";
import { issueCapability } from "./capability.service";
import { isSubmissionConflict, SubmissionConflictError } from "./submission-idempotency";
import {
  distribuirDesconto,
  MSC_CARNES,
  MSC_LADOS,
  precoCombo,
  SIDE_KEYS,
  type SideKey,
} from "@/domain/monte-seu-combo";
import type {
  AdminOrderRequestData,
  ApproveOrderRequestData,
  PublicOrderRequestData,
  RejectOrderRequestData,
} from "@/schemas/order-request.schema";

// ---------- Listagem / leitura ----------

export async function listOrderRequests(filters: {
  status?: OrderRequestStatus | "all";
}) {
  const where: Prisma.OrderRequestWhereInput = {};
  if (filters.status && filters.status !== "all") where.status = filters.status;
  return prisma.orderRequest.findMany({
    where,
    orderBy: [{ status: "asc" }, { requestedFor: "asc" }, { createdAt: "desc" }],
    include: {
      _count: { select: { items: true } },
      customer: { select: { id: true, name: true, phone: true } },
      pickupPoint: { select: { id: true, name: true } },
    },
  });
}

/**
 * Versão pública (sem auth) — retorna apenas campos seguros pra
 * exibição na página de rastreio /encomenda/[id]. Não expõe adminNotes,
 * createdBy, customerId interno, etc.
 */
export async function getPublicOrderRequestTracking(id: string) {
  return prisma.orderRequest.findUnique({
    where: { id },
    select: {
      id: true,
      number: true,
      customerName: true,
      requestedFor: true,
      deliveryMode: true,
      status: true,
      rejectionReason: true,
      depositRequiredCents: true,
      depositPaidAt: true,
      saleId: true,
      createdAt: true,
      items: {
        select: {
          id: true,
          quantity: true,
          unitPriceSnapshot: true,
          listPriceSnapshot: true,
          // portionLabel: decide se a quantidade se escreve "2,5 kg" ou "2×".
          product: { select: { name: true, portionLabel: true } },
          combo: { select: { name: true } },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
      depositPayment: {
        select: {
          invoiceUrl: true,
          status: true,
          pixPayload: true,
          pixQrCodeBase64: true,
        },
      },
    },
  });
}

export async function getOrderRequestById(id: string) {
  return prisma.orderRequest.findUnique({
    where: { id },
    include: {
      items: {
        include: {
          product: { select: { id: true, name: true, salePrice: true, imageUrl: true } },
          combo: { select: { id: true, name: true, salePrice: true, imageUrl: true } },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
      customer: { select: { id: true, name: true, phone: true } },
      sale: {
        select: {
          id: true, number: true, status: true, progress: true,
          // UX-RC1 P3: fatos do cupom ficam na Sale (fonte de verdade depois da aprovação).
          couponCode: true, couponDiscount: true,
        },
      },
      approvedBy: { select: { id: true, name: true } },
      createdBy: { select: { id: true, name: true } },
      pickupPoint: { select: { id: true, name: true, schedule: true } },
    },
  });
}

// ---------- Criação ----------

/**
 * Carrega catálogo dos items e valida disponibilidade (active=true,
 * salePrice > 0). Retorna lista normalizada com snapshot do preço.
 * Compartilhado entre fluxo público e admin.
 */
async function loadValidatedItems(
  items: PublicOrderRequestData["items"],
): Promise<
  Array<{
    productId: string | null;
    comboId: string | null;
    name: string;
    quantity: number;
    unitPriceCents: number;
    /// Dias fixos de venda do produto (null/ausente = sempre). Combos não têm.
    availableDays?: string | null;
  }>
> {
  const productIds = items
    .filter((i) => i.productId)
    .map((i) => i.productId as string);
  const comboIds = items
    .filter((i) => i.comboId)
    .map((i) => i.comboId as string);

  const [products, combos] = await Promise.all([
    productIds.length
      ? prisma.product.findMany({
          where: { id: { in: productIds }, active: true, salePrice: { gt: 0 } },
          select: { id: true, name: true, salePrice: true, availableDays: true },
        })
      : Promise.resolve([]),
    comboIds.length
      ? prisma.combo.findMany({
          where: { id: { in: comboIds }, active: true, salePrice: { gt: 0 } },
          select: { id: true, name: true, salePrice: true },
        })
      : Promise.resolve([]),
  ]);
  const productMap = new Map(products.map((p) => [p.id, p]));
  const comboMap = new Map(combos.map((c) => [c.id, c]));

  // Carrega os acréscimos escolhidos (validados: têm que pertencer ao combo).
  const addonIds = items.flatMap((i) => (i.addons ?? []).map((a) => a.addonId));
  const addonMap = new Map<
    string,
    { comboId: string; name: string; priceDelta: number; productId: string | null; qty: number }
  >();
  if (addonIds.length) {
    const addons = await prisma.comboAddon.findMany({
      where: { id: { in: addonIds }, active: true },
      select: { id: true, comboId: true, name: true, priceDelta: true, productId: true, quantity: true },
    });
    for (const a of addons)
      addonMap.set(a.id, { comboId: a.comboId, name: a.name, priceDelta: Number(a.priceDelta), productId: a.productId, qty: Number(a.quantity) });
  }

  const out: Array<{
    productId: string | null;
    comboId: string | null;
    name: string;
    quantity: number;
    unitPriceCents: number;
    availableDays?: string | null;
  }> = [];

  for (const it of items) {
    if (it.productId) {
      const p = productMap.get(it.productId);
      if (!p) throw new BusinessError("Item indisponível foi removido do cardápio.");
      out.push({ productId: it.productId, comboId: null, name: p.name, quantity: it.quantity, unitPriceCents: Math.round(Number(p.salePrice ?? 0) * 100), availableDays: p.availableDays });
    } else if (it.comboId) {
      const c = comboMap.get(it.comboId);
      if (!c) throw new BusinessError("Combo indisponível foi removido do cardápio.");
      out.push({ productId: null, comboId: it.comboId, name: c.name, quantity: it.quantity, unitPriceCents: Math.round(Number(c.salePrice ?? 0) * 100) });
      // Expande os acréscimos do combo em itens extras (produto + preço).
      for (const sel of it.addons ?? []) {
        const a = addonMap.get(sel.addonId);
        if (!a || a.comboId !== it.comboId) throw new BusinessError("Acréscimo inválido para este combo.");
        if (!a.productId) continue; // acréscimo sem produto associado: ignorado na encomenda
        const productUnits = a.qty * sel.quantity * it.quantity;
        const revenueCents = Math.round(a.priceDelta * 100) * sel.quantity * it.quantity;
        out.push({
          productId: a.productId, comboId: null,
          name: `${a.name} (${c.name})`,
          quantity: productUnits,
          unitPriceCents: Math.round(revenueCents / productUnits),
        });
      }
    } else {
      throw new BusinessError("Item inválido.");
    }
  }
  return out;
}

/**
 * Monte seu Combo: monta as linhas de produto de cada combo a partir das escolhas
 * (carne + acompanhamentos) e aplica o PREÇO DE COMBO no servidor. O desconto é
 * distribuído nas linhas do combo (unitPriceSnapshot = cobrado); o preço de tabela
 * vai em listPriceCents só pra exibição. Nada de preço vem do cliente.
 */
async function buildMonteSeuComboItems(
  combos: NonNullable<PublicOrderRequestData["monteSeuCombo"]>,
): Promise<
  Array<{
    productId: string;
    comboId: null;
    name: string;
    quantity: number;
    unitPriceCents: number;
    listPriceCents?: number;
    availableDays?: string | null;
  }>
> {
  if (combos.length === 0) return [];
  const nomes = [
    ...Object.keys(MSC_CARNES),
    ...Object.values(MSC_LADOS).flat(),
  ];
  const produtos = await prisma.product.findMany({
    where: { name: { in: nomes }, active: true, salePrice: { gt: 0 } },
    select: { id: true, name: true, salePrice: true, availableDays: true },
  });
  const porId = new Map(produtos.map((p) => [p.id, p]));
  const centsPorNome = new Map(produtos.map((p) => [p.name, Math.round(Number(p.salePrice) * 100)]));

  const out: Awaited<ReturnType<typeof buildMonteSeuComboItems>> = [];
  for (const combo of combos) {
    const carne = porId.get(combo.carneId);
    if (!carne || !MSC_CARNES[carne.name]) {
      throw new BusinessError("Combo indisponível. Recarregue a página e monte de novo.");
    }
    const linhas = [carne];
    const lados = {} as Record<SideKey, string | null>;
    for (const k of SIDE_KEYS) {
      const id = combo.lados[k];
      if (!id) {
        lados[k] = null;
        continue;
      }
      const p = porId.get(id);
      if (!p || !MSC_LADOS[k].includes(p.name)) {
        throw new BusinessError("Item do combo indisponível. Recarregue a página e monte de novo.");
      }
      lados[k] = p.name;
      linhas.push(p);
    }
    const preco = precoCombo({ carneName: carne.name, lados, precoDe: (n) => centsPorNome.get(n) });
    const tabela = linhas.map((p) => Math.round(Number(p.salePrice) * 100));
    const cobrado = distribuirDesconto(tabela, preco.descontoCents);
    linhas.forEach((p, i) => {
      out.push({
        productId: p.id,
        comboId: null,
        name: p.name,
        quantity: 1,
        unitPriceCents: cobrado[i],
        ...(preco.descontoCents > 0 ? { listPriceCents: tabela[i] } : {}),
        availableDays: p.availableDays,
      });
    });
  }
  return out;
}

/** Nome do produto que representa o frete (item automático em pedidos DELIVERY). */
const TAXA_ENTREGA_PREFIX = "Taxa de Entrega";

/** O frete fica FORA da base do cupom — mesma regra do checkout imediato
 *  (`public-order.service`: couponBase = total dos itens, sem a taxa). */
function ehTaxaDeEntrega(nome: string | null | undefined): boolean {
  return (nome ?? "").startsWith(TAXA_ENTREGA_PREFIX);
}

/**
 * Anexa o produto "Taxa de Entrega" como item quando a encomenda é DELIVERY.
 * Não duplica se o item já foi incluído manualmente; silencioso se o produto
 * não existir/estiver inativo (aí simplesmente não cobra).
 */
async function appendDeliveryFeeItem<
  T extends {
    productId: string | null;
    comboId: string | null;
    name: string;
    quantity: number;
    unitPriceCents: number;
  },
>(items: T[], deliveryMode: string): Promise<T[]> {
  if (deliveryMode !== "DELIVERY") return items;
  const feeProduct = await prisma.product.findFirst({
    where: {
      name: { startsWith: TAXA_ENTREGA_PREFIX },
      active: true,
      salePrice: { gt: 0 },
    },
    select: { id: true, name: true, salePrice: true },
  });
  if (!feeProduct) return items;
  if (items.some((it) => it.productId === feeProduct.id)) return items;
  return [
    ...items,
    {
      productId: feeProduct.id,
      comboId: null,
      name: feeProduct.name,
      quantity: 1,
      unitPriceCents: Math.round(Number(feeProduct.salePrice) * 100),
    } as T,
  ];
}

export async function createPublicOrderRequest(input: PublicOrderRequestData) {
  let requestedFor = input.requestedFor;
  let supplyTripId: string | null = null;

  // Ponto de retirada parceiro: valida e força modalidade PICKUP (o
  // endereço de delivery não se aplica — a entrega é no ponto).
  let pickupPoint: { id: string; name: string; schedule: string | null } | null =
    null;
  if (input.pickupPointId) {
    pickupPoint = await prisma.pickupPoint.findFirst({
      where: { id: input.pickupPointId, active: true },
      select: { id: true, name: true, schedule: true },
    });
    if (!pickupPoint) {
      throw new BusinessError(
        "Ponto de retirada indisponível. Recarregue a página e tente de novo.",
      );
    }
    input.deliveryMode = "PICKUP";
  }

  if (input.kind === "EMPORIO") {
    // Encomenda do empório é atrelada a uma viagem de compra — a data de
    // atendimento é a da viagem, não uma escolha livre do cliente.
    const trip = input.supplyTripId
      ? await prisma.supplyTrip.findUnique({ where: { id: input.supplyTripId } })
      : null;
    if (!trip || trip.status !== "AGENDADA") {
      throw new BusinessError("Viagem indisponível. Recarregue a página e tente de novo.");
    }
    if (trip.cutoffAt <= new Date()) {
      throw new BusinessError(
        "O prazo de pedidos desta viagem já fechou. Escolha a próxima viagem.",
      );
    }
    requestedFor = trip.tripDate;
    supplyTripId = trip.id;
  } else if (input.kitchenScheduled) {
    // Agendamento vindo do checkout do cardápio: a data precisa ser um horário
    // válido de funcionamento da cozinha (não o leadTime de 48h da encomenda).
    const settings = await prisma.settings.findUnique({
      where: { id: 1 },
      select: {
        kitchenScheduleEnabled: true,
        kitchenHours: true,
        kitchenSlotStepMinutes: true,
        kitchenScheduleWeeksAhead: true,
        kitchenCutoffHours: true,
      },
    });
    const config = kitchenConfigFromSettings(settings ?? {});
    if (!isValidKitchenSlot(config, input.requestedFor)) {
      throw new BusinessError(
        "O horário escolhido não está mais disponível. Recarregue a página e escolha outro.",
      );
    }
  } else {
    const settings = await prisma.settings.findUnique({
      where: { id: 1 },
      select: { orderLeadTimeHours: true },
    });
    const leadHours = settings?.orderLeadTimeHours ?? 48;
    const minDate = new Date(Date.now() + leadHours * 60 * 60 * 1000);
    if (input.requestedFor < minDate) {
      throw new BusinessError(
        `A data desejada precisa ser pelo menos ${leadHours}h adiante.`,
      );
    }
  }

  const items: Array<{
    productId: string | null;
    comboId: string | null;
    name: string;
    quantity: number;
    unitPriceCents: number;
    listPriceCents?: number;
    availableDays?: string | null;
  }> = await appendDeliveryFeeItem(
    [
      ...(await buildMonteSeuComboItems(input.monteSeuCombo ?? [])),
      ...(await loadValidatedItems(input.items)),
    ],
    input.deliveryMode,
  );

  // Produto com dia fixo (ex.: marmita só de sábado): a DATA DESEJADA da
  // encomenda precisa cair num dia permitido — não importa o dia de hoje.
  for (const it of items) {
    if (it.availableDays && !disponivelNoDia(it.availableDays, requestedFor)) {
      throw new BusinessError(
        `${it.name} só fica disponível: ${nomeDosDias(it.availableDays)}. Escolha uma data nesse dia da semana pra esse item.`,
      );
    }
  }

  // NATAL — prazo por família e dias em que a casa não atende.
  //
  // Esta checagem vale AQUI, no servidor, e não só na página: o endpoint é público, e
  // uma regra que só existe no formulário é decoração. O prazo só dispara para item do
  // panfleto; a conferência do DIA só vale quando a data é escolha do cliente.
  const problemasDeNatal = problemasDaEncomendaDeNatal({
    produtos: items.map((it) => it.name),
    agora: new Date(),
    retirada: requestedFor,
    conferirDia: input.kind !== "EMPORIO",
  });
  if (problemasDeNatal.length > 0) {
    throw new BusinessError(problemasDeNatal.map((p) => p.mensagem).join(" "));
  }

  // Ponto parceiro não tem cozinha quente — na encomenda semanal só
  // congelados podem ir pro ponto (empório vai pelo fluxo EMPORIO).
  if (pickupPoint && input.kind !== "EMPORIO") {
    const productIds = items
      .filter((i) => i.productId)
      .map((i) => i.productId as string);
    const hasCombo = items.some((i) => i.comboId);
    const hotCount = productIds.length
      ? await prisma.product.count({
          where: {
            id: { in: productIds },
            category: { notIn: ["CONGELADOS", "EMPORIO"] },
          },
        })
      : 0;
    if (hasCombo || hotCount > 0) {
      throw new BusinessError(
        "No ponto parceiro entregamos só congelados e itens do empório — a cozinha quente é com retirada ou delivery em Jaú.",
      );
    }
  }

  const totalCents = Math.round(
    items.reduce((acc, it) => acc + it.unitPriceCents * it.quantity, 0),
  );

  // UX-RC1 P3 — INTENÇÃO de cupom: o código é validado aqui (sem consumir uso) só
  // pra não aceitar um cupom que já nasce morto; quem valida DE VERDADE e consome
  // é a aprovação (applyCouponInTransaction, na mesma transação que cria a Sale).
  // Snapshot canônico (MAIÚSCULO) mesmo quando o service é chamado direto —
  // o cupom é resolvido por código na aprovação.
  const requestedCouponCode = input.couponCode ? input.couponCode.trim().toUpperCase() : null;
  if (requestedCouponCode) {
    const baseCents = items
      .filter((it) => !ehTaxaDeEntrega(it.name))
      .reduce((acc, it) => acc + it.unitPriceCents * it.quantity, 0);
    const preview = await validateCouponForOrder(requestedCouponCode, baseCents / 100);
    if (!preview.valid) {
      throw new BusinessError(`Cupom ${requestedCouponCode}: ${preview.error.replace(/^Cupom /, "")}`);
    }
  }
  let capabilityId: string | null = null;
  let created!: { id: string; number: number };
  try {
    created = await prisma.$transaction(async (tx) => {
    // Upsert do cliente — falha de telefone não bloqueia o pedido
    let customerId: string | null = null;
    try {
      customerId = await upsertCustomerFromCheckout(tx, {
        name: input.customerName,
        phone: input.customerPhone,
        address: input.deliveryMode === "DELIVERY" ? input.address : null,
        addressNumber:
          input.deliveryMode === "DELIVERY" ? input.addressNumber : null,
        addressComplement:
          input.deliveryMode === "DELIVERY" ? input.addressComplement : null,
        neighborhood:
          input.deliveryMode === "DELIVERY" ? input.neighborhood : null,
        reference: input.deliveryMode === "DELIVERY" ? input.reference : null,
      });
    } catch {
      customerId = null;
    }

    const or = await tx.orderRequest.create({
      data: {
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        customerId,
        requestedFor,
        kind: input.kind,
        supplyTripId,
        pickupPointId: pickupPoint?.id ?? null,
        deliveryMode: input.deliveryMode,
        address: input.deliveryMode === "DELIVERY" ? input.address : null,
        addressNumber:
          input.deliveryMode === "DELIVERY" ? input.addressNumber : null,
        addressComplement:
          input.deliveryMode === "DELIVERY" ? input.addressComplement : null,
        neighborhood:
          input.deliveryMode === "DELIVERY" ? input.neighborhood : null,
        reference: input.deliveryMode === "DELIVERY" ? input.reference : null,
        notes: input.notes,
        requestedCouponCode,
        source: "SITE",
        status: "PENDENTE",
        submissionId: input.submissionId ?? null,
        items: {
          create: items.map((it) => ({
            productId: it.productId,
            comboId: it.comboId,
            quantity: it.quantity,
            unitPriceSnapshot: (it.unitPriceCents / 100).toFixed(2),
            listPriceSnapshot:
              it.listPriceCents != null ? (it.listPriceCents / 100).toFixed(2) : null,
          })),
        },
      },
      select: { id: true, number: true },
    });
    // PAY-09: capability guest emitida ATOMICAMENTE com a encomenda.
    const cap = await issueCapability(tx, "ORDER_REQUEST", or.id);
    capabilityId = cap.id;
    return or;
    });
  } catch (e) {
    // DATA/ORDERREQUEST-IDEMPOTENCY-01: replay da MESMA tentativa (submissionId) → mesmo pedido.
    if (input.submissionId && isSubmissionConflict(e)) {
      const winner = await prisma.orderRequest.findUnique({
        where: { submissionId: input.submissionId },
        select: {
          id: true, number: true, customerPhone: true, requestedFor: true,
          items: { select: { quantity: true, unitPriceSnapshot: true } },
        },
      });
      if (winner) {
        const winnerCents = Math.round(
          winner.items.reduce((a, it) => a + Math.round(Number(it.unitPriceSnapshot) * 100) * Number(it.quantity), 0),
        );
        // Compara a intenção contra o objeto persistido (sem payloadHash — ponto 9).
        const sameIntent =
          winner.customerPhone === input.customerPhone &&
          winner.requestedFor.getTime() === requestedFor.getTime() &&
          winnerCents === totalCents;
        if (!sameIntent) throw new SubmissionConflictError();
        // Reemite capability para a sessão do request atual (cliente nunca fica preso — ponto 17).
        const cap = await issueCapability(prisma, "ORDER_REQUEST", winner.id);
        return { id: winner.id, number: winner.number, totalCents, capabilityId: cap.id, replayed: true };
      }
    }
    throw e;
  }

  // Confirmação automática ao cliente (fire and forget) — só em criação nova (replay não reenvia).
  const businessName = await loadBusinessName();
  void notifyCustomer({
    phone: input.customerPhone,
    event: "ORDER_REQUEST_RECEIVED",
    toggleField: "whatsappNotifyOrderRequestReceived",
    message: [
      `*${businessName}*`,
      ``,
      `Olá, ${input.customerName.split(/\s+/)[0]}! 👋`,
      input.kind === "EMPORIO"
        ? `Recebemos sua encomenda do empório *ER-${created.number}*! Ela será atendida na viagem a Minas de *${fmtDate(requestedFor)}*.`
        : `Recebemos sua encomenda *ER-${created.number}* pra *${fmtDate(requestedFor)}*.`,
      ...(pickupPoint
        ? [
            ``,
            `📍 Retirada: *${pickupPoint.name}*${pickupPoint.schedule ? ` — ${pickupPoint.schedule}` : ""}.`,
          ]
        : []),
      ``,
      `Vamos confirmar em breve por aqui. Obrigado!`,
    ].join("\n"),
  });

  return { ...created, totalCents, capabilityId, replayed: false };
}

export async function createAdminOrderRequest(
  input: AdminOrderRequestData,
  userId: string,
) {
  // Admin pode criar pra qualquer data (sem validação de leadTime)
  const items = await appendDeliveryFeeItem(
    await loadValidatedItems(input.items),
    input.deliveryMode,
  );

  return prisma.$transaction(async (tx) => {
    let customerId: string | null = null;
    try {
      customerId = await upsertCustomerFromCheckout(tx, {
        name: input.customerName,
        phone: input.customerPhone,
        address: input.deliveryMode === "DELIVERY" ? input.address : null,
        addressNumber:
          input.deliveryMode === "DELIVERY" ? input.addressNumber : null,
        addressComplement:
          input.deliveryMode === "DELIVERY" ? input.addressComplement : null,
        neighborhood:
          input.deliveryMode === "DELIVERY" ? input.neighborhood : null,
        reference: input.deliveryMode === "DELIVERY" ? input.reference : null,
      });
    } catch {
      customerId = null;
    }

    return tx.orderRequest.create({
      data: {
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        customerId,
        requestedFor: input.requestedFor,
        deliveryMode: input.deliveryMode,
        address: input.deliveryMode === "DELIVERY" ? input.address : null,
        addressNumber:
          input.deliveryMode === "DELIVERY" ? input.addressNumber : null,
        addressComplement:
          input.deliveryMode === "DELIVERY" ? input.addressComplement : null,
        neighborhood:
          input.deliveryMode === "DELIVERY" ? input.neighborhood : null,
        reference: input.deliveryMode === "DELIVERY" ? input.reference : null,
        notes: input.notes,
        source: "ADMIN",
        status: "PENDENTE",
        createdById: userId,
        items: {
          create: items.map((it) => ({
            productId: it.productId,
            comboId: it.comboId,
            quantity: it.quantity,
            unitPriceSnapshot: (it.unitPriceCents / 100).toFixed(2),
          })),
        },
      },
      select: { id: true, number: true },
    });
  });
}

/**
 * Edita uma encomenda ainda PENDENTE (antes de aprovar). Como não existe Sale
 * vinculada nesse estágio, é seguro trocar cliente/data/modalidade/itens —
 * os itens são recriados do zero (mesma expansão de acréscimos + taxa de
 * entrega do fluxo de criação). Bloqueado após aprovação (aí já existe Sale).
 * kind/supplyTripId/pickupPointId NÃO são alterados aqui (preserva empório/ponto).
 */
export async function updateAdminOrderRequest(
  id: string,
  input: AdminOrderRequestData,
  _userId: string,
) {
  const existing = await prisma.orderRequest.findUnique({
    where: { id },
    select: { id: true, status: true },
  });
  if (!existing) throw new BusinessError("Encomenda não encontrada.");
  if (existing.status !== "PENDENTE") {
    throw new BusinessError(
      "Só dá para editar encomendas pendentes (antes de aprovar).",
    );
  }

  const items = await appendDeliveryFeeItem(
    await loadValidatedItems(input.items),
    input.deliveryMode,
  );

  return prisma.$transaction(async (tx) => {
    let customerId: string | null = null;
    try {
      customerId = await upsertCustomerFromCheckout(tx, {
        name: input.customerName,
        phone: input.customerPhone,
        address: input.deliveryMode === "DELIVERY" ? input.address : null,
        addressNumber:
          input.deliveryMode === "DELIVERY" ? input.addressNumber : null,
        addressComplement:
          input.deliveryMode === "DELIVERY" ? input.addressComplement : null,
        neighborhood:
          input.deliveryMode === "DELIVERY" ? input.neighborhood : null,
        reference: input.deliveryMode === "DELIVERY" ? input.reference : null,
      });
    } catch {
      customerId = null;
    }

    // Sem Sale vinculada (PENDENTE) — pode recriar os itens do zero.
    await tx.orderRequestItem.deleteMany({ where: { orderRequestId: id } });

    return tx.orderRequest.update({
      where: { id },
      data: {
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        customerId,
        requestedFor: input.requestedFor,
        deliveryMode: input.deliveryMode,
        address: input.deliveryMode === "DELIVERY" ? input.address : null,
        addressNumber:
          input.deliveryMode === "DELIVERY" ? input.addressNumber : null,
        addressComplement:
          input.deliveryMode === "DELIVERY" ? input.addressComplement : null,
        neighborhood:
          input.deliveryMode === "DELIVERY" ? input.neighborhood : null,
        reference: input.deliveryMode === "DELIVERY" ? input.reference : null,
        notes: input.notes,
        items: {
          create: items.map((it) => ({
            productId: it.productId,
            comboId: it.comboId,
            quantity: it.quantity,
            unitPriceSnapshot: (it.unitPriceCents / 100).toFixed(2),
          })),
        },
      },
      select: { id: true, number: true },
    });
  });
}

// ---------- Aprovação / recusa ----------

/**
 * Aprova uma encomenda: cria Sale ABERTA com SaleItems baseados nos items
 * da OrderRequest, vincula via OrderRequest.saleId, marca status=APROVADA.
 *
 * O sinal (depositRequiredCents) é opcional — admin pode pedir sinal antes
 * de iniciar produção, ou marcar como "pago" depois. Não bloqueia o fluxo.
 */
export async function approveOrderRequest(
  id: string,
  input: ApproveOrderRequestData,
  userId: string,
) {
  const result = await prisma.$transaction(async (tx) => {
    const req = await tx.orderRequest.findUnique({
      where: { id },
      include: {
        items: {
          include: {
            product: { select: { totalCost: true, name: true } },
            combo: { select: { totalCost: true } },
          },
        },
      },
    });
    if (!req) throw new BusinessError("Encomenda não encontrada.");
    if (req.status !== "PENDENTE") {
      throw new BusinessError(
        "Apenas encomendas pendentes podem ser aprovadas.",
      );
    }
    if (req.saleId) {
      throw new BusinessError("Encomenda já tem Sale vinculada.");
    }

    // DATA-003: reivindica a transição PENDENTE→APROVADA de forma atômica ANTES
    // de criar a Sale. Duas aprovações concorrentes: só uma casa (count 1); a
    // outra recebe count 0 e aborta a transação (sem criar venda órfã).
    const claim = await tx.orderRequest.updateMany({
      where: { id, status: "PENDENTE", saleId: null },
      data: {
        status: "APROVADA",
        approvedAt: new Date(),
        approvedById: userId,
        depositRequiredCents: input.depositRequiredCents ?? null,
        adminNotes: input.adminNotes ?? null,
      },
    });
    if (claim.count === 0) {
      throw new BusinessError(
        "Encomenda já foi aprovada por outra operação.",
      );
    }

    // Notes da Sale com snapshot dos dados do cliente
    const notes = formatSaleNotes(req);

    // Cria Sale ABERTA
    const sale = await tx.sale.create({
      data: {
        source: SaleSource.OUTRO,
        status: SaleStatus.ABERTA,
        customerName: req.customerName,
        customerId: req.customerId,
        notes,
      },
    });

    // Cria SaleItems com snapshots de preço E custo (custo vem do produto/combo atual)
    let totalRevenue = toDecimal(0);
    let totalCost = toDecimal(0);
    /** Base do cupom = itens sem a taxa de entrega (igual ao checkout imediato). */
    let couponBase = toDecimal(0);
    for (const item of req.items) {
      const unitCost = Number(
        item.product?.totalCost ?? item.combo?.totalCost ?? 0,
      );
      const unitPrice = Number(item.unitPriceSnapshot);
      const itemRevenue = toDecimal(item.quantity).mul(unitPrice);
      const itemCost = toDecimal(item.quantity).mul(unitCost);
      totalRevenue = totalRevenue.add(itemRevenue);
      totalCost = totalCost.add(itemCost);
      if (!ehTaxaDeEntrega(item.product?.name)) couponBase = couponBase.add(itemRevenue);
      await tx.saleItem.create({
        data: {
          saleId: sale.id,
          productId: item.productId,
          comboId: item.comboId,
          quantity: item.quantity,
          unitPrice: unitPrice.toFixed(2),
          unitCost: unitCost.toFixed(4),
          totalPrice: itemRevenue.toFixed(2),
          totalCost: itemCost.toFixed(4),
        },
      });
    }
    await tx.sale.update({
      where: { id: sale.id },
      data: {
        totalRevenue: totalRevenue.toFixed(2),
        totalCost: totalCost.toFixed(4),
      },
    });

    // UX-RC1 P3 — cupom informado pelo cliente na encomenda: validado e CONSUMIDO
    // aqui, na mesma transação que cria a Sale. Reusa applyCouponInTransaction
    // (DATA-005: claim atômico condicional), a mesma primitiva do checkout imediato —
    // nunca uma segunda implementação. Se o cupom não vale mais, a aprovação FALHA:
    // o operador decide (aprovar sem o cupom = ignoreCoupon, ou resolver com o cliente).
    if (req.requestedCouponCode && !input.ignoreCoupon) {
      try {
        const applied = await applyCouponInTransaction(
          tx,
          req.requestedCouponCode,
          couponBase.toNumber(),
        );
        await tx.sale.update({
          where: { id: sale.id },
          data: {
            couponId: applied.couponId,
            couponCode: applied.couponCode,
            couponDiscount: applied.discount.toFixed(2),
          },
        });
        const { attributeSaleToCampaign } = await import("./campaign.service");
        await attributeSaleToCampaign(tx, sale.id, applied.couponId);
      } catch (e) {
        const msg = e instanceof Error ? e.message : "inválido.";
        throw new BusinessError(
          `Cupom ${req.requestedCouponCode}: ${msg.replace(/^Cupom /, "")}`,
        );
      }
    }

    // status/approvedAt/etc. já foram reivindicados atomicamente acima;
    // aqui só vinculamos a Sale recém-criada.
    const updated = await tx.orderRequest.update({
      where: { id },
      data: {
        saleId: sale.id,
      },
      select: {
        id: true,
        saleId: true,
        number: true,
        customerName: true,
        customerPhone: true,
        requestedFor: true,
        depositRequiredCents: true,
      },
    });
    return updated;
  });

  // Se tem sinal configurado, tenta gerar charge Asaas automaticamente.
  // Falha graceful: se cliente não tem CPF ou Asaas falha, segue sem charge
  // e admin combina manual. invoiceUrl entra na mensagem se gerado.
  let invoiceUrl: string | null = null;
  if (result.depositRequiredCents && result.depositRequiredCents > 0) {
    try {
      const { initiateOrderRequestDepositPayment } = await import(
        "./payment.service"
      );
      const payment = await initiateOrderRequestDepositPayment({
        orderRequestId: result.id,
      });
      invoiceUrl = payment.invoiceUrl ?? null;
    } catch (e) {
      console.warn(
        "[approveOrderRequest] charge Asaas pulada:",
        e instanceof Error ? e.message : e,
      );
    }
  }

  // Notifica cliente fora da transação
  const businessName = await loadBusinessName();
  const publicDomain = process.env.PUBLIC_DOMAIN;
  const trackingUrl = publicDomain
    ? `https://${publicDomain}/encomenda/${result.id}`
    : null;
  // Sempre prefere a URL da tracking (lá tem QR inline + copia-cola).
  // invoiceUrl direto do Asaas vira fallback se PUBLIC_DOMAIN não estiver
  // configurado, e segue como botão dentro da tracking quando o cliente
  // entra. Mensagem genérica só se não temos nem URL.
  const depositLine =
    result.depositRequiredCents && result.depositRequiredCents > 0
      ? trackingUrl
        ? `\n💳 *Sinal:* R$ ${(result.depositRequiredCents / 100).toFixed(2).replace(".", ",")}\nQR Code e código PIX aqui: ${trackingUrl}`
        : invoiceUrl
          ? `\n💳 *Sinal:* R$ ${(result.depositRequiredCents / 100).toFixed(2).replace(".", ",")}\nLink pra pagar (PIX): ${invoiceUrl}`
          : `\nSinal combinado: *R$ ${(result.depositRequiredCents / 100).toFixed(2).replace(".", ",")}*.`
      : "";
  void notifyCustomer({
    phone: result.customerPhone,
    event: "ORDER_REQUEST_APPROVED",
    toggleField: "whatsappNotifyOrderRequestApproved",
    message: [
      `*${businessName}*`,
      ``,
      `Boa, ${result.customerName.split(/\s+/)[0]}! ✅`,
      `Sua encomenda *ER-${result.number}* foi *confirmada* pra *${fmtDate(result.requestedFor)}*.${depositLine}`,
      ``,
      `Qualquer dúvida, é só chamar por aqui.`,
    ].join("\n"),
  });

  return { id: result.id, saleId: result.saleId };
}

export async function rejectOrderRequest(
  id: string,
  input: RejectOrderRequestData,
) {
  // DATA-010B: claim atômico PENDENTE→RECUSADA dentro de transação. Só o vencedor
  // (count===1) grava a recusa e, depois, dispara o WhatsApp. Duas recusas
  // concorrentes ou uma recusa correndo com uma aprovação: apenas uma casa; a
  // outra recebe count===0 e sai idempotente (já RECUSADA) ou por conflito
  // (mudou para outro estado, ex.: APROVADA) — nunca sobrescreve nem reenvia.
  const result = await prisma.$transaction(async (tx) => {
    const req = await tx.orderRequest.findUnique({
      where: { id },
      select: { id: true, status: true },
    });
    if (!req) throw new BusinessError("Encomenda não encontrada.");

    const claim = await tx.orderRequest.updateMany({
      where: { id, status: "PENDENTE" },
      data: { status: "RECUSADA", rejectionReason: input.rejectionReason },
    });
    if (claim.count === 0) {
      const current = await tx.orderRequest.findUniqueOrThrow({
        where: { id },
        select: { id: true, status: true },
      });
      if (current.status === "RECUSADA") {
        // Outra operação já recusou → idempotente, sem reenviar WhatsApp.
        return { id: current.id, didReject: false } as const;
      }
      throw new BusinessError(
        "Apenas encomendas pendentes podem ser recusadas.",
      );
    }

    const updated = await tx.orderRequest.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        number: true,
        customerName: true,
        customerPhone: true,
        requestedFor: true,
      },
    });

    // OPS/EXT-02: intenção durável de notificação criada NA MESMA tx do claim.
    // UNIQUE(REJECTED, orderRequestId) → retry/concorrência não duplica. O worker
    // entrega depois (o service não chama mais sendText direto).
    const businessName = await loadBusinessNameTx(tx);
    await enqueueOutbound(tx, {
      purpose: OUTBOUND_PURPOSE.ORDER_REQUEST_REJECTED,
      aggregateType: "ORDER_REQUEST",
      aggregateId: id,
      recipient: updated.customerPhone,
      message: [
        `*${businessName}*`,
        ``,
        `Olá, ${updated.customerName.split(/\s+/)[0]}.`,
        `Não conseguimos atender sua encomenda *ER-${updated.number}* pra ${fmtDate(updated.requestedFor)}.`,
        ``,
        `Motivo: ${input.rejectionReason}`,
        ``,
        `Se quiser tentar outra data, é só chamar.`,
      ].join("\n"),
    });
    return { ...updated, didReject: true } as const;
  });

  return { id: result.id };
}

/** Avança o status do fluxo pós-aprovação. */
export async function setOrderRequestStatus(
  id: string,
  next: OrderRequestStatus,
  userId?: string | null,
) {
  const result = await prisma.$transaction(async (tx) => {
    const req = await tx.orderRequest.findUnique({ where: { id } });
    if (!req) throw new BusinessError("Encomenda não encontrada.");

    const selectFields = {
      id: true,
      status: true,
      number: true,
      customerName: true,
      customerPhone: true,
      deliveryMode: true,
    } as const;

    // Validações simples de transição (a partir do estado lido)
    const allowed: Record<OrderRequestStatus, OrderRequestStatus[]> = {
      PENDENTE: ["APROVADA", "RECUSADA", "CANCELADA"],
      APROVADA: ["EM_PRODUCAO", "CANCELADA"],
      EM_PRODUCAO: ["PRONTA", "CANCELADA"],
      PRONTA: ["ENTREGUE", "CANCELADA"],
      ENTREGUE: [],
      RECUSADA: [],
      CANCELADA: [],
    };
    if (!allowed[req.status].includes(next)) {
      // Idempotência: já está no destino → no-op (retorna estado atual, NÃO reenvia).
      if (req.status === next) {
        const cur = await tx.orderRequest.findUniqueOrThrow({
          where: { id },
          select: selectFields,
        });
        return { ...cur, didTransition: false } as const;
      }
      throw new BusinessError(
        `Transição ${req.status} → ${next} não permitida.`,
      );
    }

    // DATA-010B: claim atômico da transição a partir do status REAL lido. Só o
    // vencedor (count===1) segue para os efeitos na Sale e habilita a notificação;
    // um caller concorrente/stale recebe count===0 → idempotente (mesmo destino)
    // ou conflito (destino divergente). Efeitos + claim na MESMA transação:
    // se qualquer efeito falhar, o claim de status é desfeito junto (rollback).
    const claim = await tx.orderRequest.updateMany({
      where: { id, status: req.status },
      data: { status: next },
    });
    if (claim.count === 0) {
      const current = await tx.orderRequest.findUniqueOrThrow({
        where: { id },
        select: selectFields,
      });
      if (current.status === next) {
        return { ...current, didTransition: false } as const; // idempotente, sem reenvio
      }
      throw new BusinessError(
        "A encomenda mudou de estado durante a operação.",
      );
    }

    // ---- efeitos do VENCEDOR (mesma tx) ----
    // PAY-12a (doc 163): cancelar a encomenda cancela a Sale vinculada pelo CORE
    // canônico (`cancelSaleCore`) — NÃO mais um `sale.update` plano. Isso garante,
    // na MESMA transação do claim da encomenda, os mesmos efeitos do cancelamento
    // direto: reversão de estoque (se CONCLUIDA), estorno de fidelidade (DATA-019),
    // liberação de reserva e `cancelledById` do ator. Idempotente se a Sale já
    // estiver CANCELADA. Pagamentos preservados (sem refund). Ordem de locks
    // mantida: OrderRequest (claim acima) → Sale (dentro do core).
    if (next === "CANCELADA" && req.saleId) {
      if (!userId) {
        // Invariante: cancelar uma venda exige ator (cancelledById). O action de
        // CANCELADA exige ADMIN e sempre passa o userId; ausência = violação.
        throw new BusinessError(
          "Cancelamento de encomenda com venda vinculada exige um operador autenticado.",
        );
      }
      await cancelSaleCore(tx, req.saleId, userId, "Encomenda cancelada");
    }

    // DATA-018: a entrega CONCLUI a venda pela primitive canônica `concludeSaleCore`
    // (NÃO mais um `sale.update` plano). Baixa estoque (SAIDA por ficha), credita
    // fidelidade (EARN), recalcula totais, seta closedAt/closedById — tudo na MESMA
    // transação do claim (rollback atômico se falhar). Idempotente: se a venda já foi
    // concluída no PDV/online (status != ABERTA), é no-op — NÃO duplica efeitos e NÃO
    // sobrescreve closedAt/closedById originais. Reserva não é tocada (encomenda tem
    // salesEventId=null e concludeSaleCore não mexe em reserva).
    if (next === "ENTREGUE") {
      // DATA-018: invariante — toda encomenda que chega a ENTREGUE passou pela
      // aprovação, que cria a Sale atomicamente (approveOrderRequest); e ENTREGUE só
      // é alcançável via APROVADA→EM_PRODUCAO→PRONTA. Nenhum fluxo moderno coloca uma
      // encomenda em ENTREGUE sem `saleId` (não há hard-delete de Sale no app). Logo,
      // ausência de Sale é VIOLAÇÃO do invariant → falha fechada (rollback).
      if (!req.saleId) {
        throw new BusinessError(
          "Encomenda sem venda vinculada não pode ser entregue. Aprove a encomenda primeiro.",
        );
      }
      // A notificação de resgate de fidelidade (LOYALTY_REDEEM) é enfileirada DENTRO de
      // `concludeSaleCore` (OPS/EXT-02), na mesma tx que cria o redeem — centralizado
      // para balcão/online/encomenda. Aqui não tratamos loyalty diretamente.
      await concludeSaleCore(tx, req.saleId, { byUserId: userId ?? null });
    }

    // OPS/EXT-02: READY enfileirado NA MESMA tx do claim (só o vencedor). UNIQUE(READY,
    // orderRequestId) → retry/concorrência não duplica. Worker entrega depois.
    if (next === "PRONTA") {
      const businessName = await loadBusinessNameTx(tx);
      const pickupOrDelivery =
        req.deliveryMode === "PICKUP"
          ? "Pode vir buscar! 🛍"
          : "Estamos saindo pra entrega! 🛵";
      await enqueueOutbound(tx, {
        purpose: OUTBOUND_PURPOSE.ORDER_REQUEST_READY,
        aggregateType: "ORDER_REQUEST",
        aggregateId: id,
        recipient: req.customerPhone,
        message: [
          `*${businessName}*`,
          ``,
          `Sua encomenda *ER-${req.number}* está *pronta*, ${req.customerName.split(/\s+/)[0]}!`,
          pickupOrDelivery,
        ].join("\n"),
      });
    }

    const updated = await tx.orderRequest.findUniqueOrThrow({
      where: { id },
      select: selectFields,
    });
    return { ...updated, didTransition: true } as const;
  });

  return { id: result.id, status: result.status };
}

/** Marca o sinal como pago. Útil quando admin confirma recebimento manual. */
export async function markDepositPaid(id: string) {
  const req = await prisma.orderRequest.findUnique({ where: { id } });
  if (!req) throw new BusinessError("Encomenda não encontrada.");
  if (!req.depositRequiredCents || req.depositRequiredCents <= 0) {
    throw new BusinessError("Esta encomenda não tem sinal configurado.");
  }
  return prisma.orderRequest.update({
    where: { id },
    data: { depositPaidAt: new Date() },
    select: { id: true },
  });
}

// ---------- Notificações WhatsApp ----------

const fmtDate = (d: Date) =>
  new Intl.DateTimeFormat("pt-BR", {
    weekday: "short",
    day: "2-digit",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);

/** Fire-and-forget: nunca lança, sempre loga em WhatsAppMessageLog. */
async function notifyCustomer(args: {
  phone: string;
  message: string;
  event: WhatsAppEvent;
  toggleField:
    | "whatsappNotifyOrderRequestReceived"
    | "whatsappNotifyOrderRequestApproved"
    | "whatsappNotifyOrderRequestRejected"
    | "whatsappNotifyOrderRequestReady"
    | "whatsappNotifyLoyaltyRedeem";
}) {
  try {
    await sendText({
      phone: args.phone,
      message: args.message,
      event: args.event,
      toggleField: args.toggleField,
    });
  } catch (e) {
    console.error("[order-request notify]", e);
  }
}

async function loadBusinessName(): Promise<string> {
  const s = await prisma.settings.findUnique({
    where: { id: 1 },
    select: { businessName: true },
  });
  return s?.businessName ?? "Casa Roxa";
}

/** Versão dentro de transação — renderiza a mensagem no momento do evento (snapshot). */
async function loadBusinessNameTx(tx: Prisma.TransactionClient): Promise<string> {
  const s = await tx.settings.findUnique({
    where: { id: 1 },
    select: { businessName: true },
  });
  return s?.businessName ?? "Casa Roxa";
}

// ---------- Helpers ----------

function formatSaleNotes(req: {
  customerName: string;
  customerPhone: string;
  deliveryMode: string;
  address: string | null;
  addressNumber: string | null;
  addressComplement: string | null;
  neighborhood: string | null;
  reference: string | null;
  notes: string | null;
  requestedFor: Date;
  number: number;
}): string {
  const lines: string[] = [];
  lines.push(`[Encomenda #ER-${req.number}]`);
  lines.push(
    `Pra: ${new Intl.DateTimeFormat("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(req.requestedFor)}`,
  );
  lines.push(`Cliente: ${req.customerName}`);
  lines.push(`Telefone: ${req.customerPhone}`);
  lines.push(
    `Modalidade: ${req.deliveryMode === "PICKUP" ? "Retirada no local" : "Delivery"}`,
  );
  if (req.deliveryMode === "DELIVERY") {
    const addr = [
      req.address,
      req.addressNumber ? `nº ${req.addressNumber}` : null,
      req.addressComplement,
    ]
      .filter(Boolean)
      .join(", ");
    if (addr) lines.push(`Endereço: ${addr}`);
    if (req.neighborhood) lines.push(`Bairro: ${req.neighborhood}`);
    if (req.reference) lines.push(`Referência: ${req.reference}`);
  }
  if (req.notes) lines.push(`Observações: ${req.notes}`);
  return lines.join("\n");
}

// Suppress lint complaining sumDecimal unused (might be useful later for analytics)
void sumDecimal;
