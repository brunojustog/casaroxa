/**
 * Service de pedidos vindos do cardápio online (rota pública, sem auth).
 *
 * Cria uma Sale ABERTA com source SITE, items snapshot de produto/combo,
 * e armazena dados do cliente em customerName + notes formatadas
 * (telefone, modalidade, endereço, observações). Pedido entra em /vendas
 * pra Bruno conferir e concluir.
 */
import { Prisma, SaleSource, SaleStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isSubmissionConflict, SubmissionConflictError } from "./submission-idempotency";
import { toDecimal, sumDecimal } from "@/lib/decimal";
import { disponivelNoDia, nomeDosDias } from "@/lib/weekday";
import { whatsappLink } from "@/lib/whatsapp";
import { applyCouponInTransaction } from "./coupon.service";
import { upsertCustomerFromCheckout } from "./customer.service";
import { sendPushToAllUsers } from "./push.service";
import { reserveSalesEventItems } from "./sales-event.service";
import { issueCapability } from "./capability.service";
import type { PublicOrderData } from "@/schemas/public-order.schema";

export type PublicOrderResult = {
  saleId: string;
  saleNumber: number;
  subtotal: number;
  couponDiscount: number;
  total: number;
  couponCode: string | null;
  whatsappLink: string | null;
  trackingUrl: string | null;
  /** PAY-09.1: id da capability do dono (vinculada à sessão guest no route). */
  capabilityId: string | null;
  /** DATA/SALE-SUBMISSION-IDEMPOTENCY-01: true = resultado de replay (não redisparar side-effects). */
  replayed: boolean;
};

export async function createPublicOrder(
  input: PublicOrderData,
): Promise<PublicOrderResult> {
  // 1. Carrega catálogo dos itens pedidos (fonte da verdade do preço)
  const productIds = input.items
    .filter((i) => i.kind === "PRODUTO")
    .map((i) => i.id);
  const comboIds = input.items.filter((i) => i.kind === "COMBO").map((i) => i.id);

  const [products, combos, settings] = await Promise.all([
    productIds.length
      ? prisma.product.findMany({
          where: {
            id: { in: productIds },
            active: true,
            showInMenu: true,
            salePrice: { gt: 0 },
          },
          select: {
            id: true,
            name: true,
            salePrice: true,
            totalCost: true,
            availableDays: true,
            requiresKitchen: true,
          },
        })
      : Promise.resolve([]),
    comboIds.length
      ? prisma.combo.findMany({
          where: {
            id: { in: comboIds },
            active: true,
            showInMenu: true,
            salePrice: { gt: 0 },
          },
          select: {
            id: true,
            name: true,
            salePrice: true,
            totalCost: true,
            requiresKitchen: true,
          },
        })
      : Promise.resolve([]),
    prisma.settings.findUnique({
      where: { id: 1 },
      select: {
        whatsappNumber: true,
        businessName: true,
        minimumOrderValue: true,
        cardapioClosed: true,
        kitchenScheduleEnabled: true,
      },
    }),
  ]);

  // Com o agendamento desligado, mantém o comportamento antigo: cozinha
  // fechada não aceita pedido imediato. Com agendamento ligado, o pedido
  // imediato só existe pra itens de pronta-entrega (a rede de segurança de
  // itens de cozinha é no loop abaixo).
  if (!settings?.kitchenScheduleEnabled && settings?.cardapioClosed) {
    throw new PublicOrderError(
      "A cozinha está fechada no momento e não estamos aceitando pedidos pra agora. Você pode fazer uma encomenda em casaroxa.com.br/encomenda 💜",
    );
  }

  const productMap = new Map(products.map((p) => [p.id, p]));
  const comboMap = new Map(combos.map((c) => [c.id, c]));

  // Acréscimos escolhidos (validados: têm que pertencer ao combo). Cada um
  // vira um item extra de produto (preço + baixa de estoque via ficha).
  const addonIds = input.items.flatMap((i) => (i.addons ?? []).map((a) => a.addonId));
  const addonMap = new Map<
    string,
    { comboId: string; name: string; priceDelta: number; qty: number; product: { id: string; name: string; totalCost: unknown } | null }
  >();
  if (addonIds.length) {
    const addons = await prisma.comboAddon.findMany({
      where: { id: { in: addonIds }, active: true },
      select: {
        id: true, comboId: true, name: true, priceDelta: true, quantity: true,
        product: { select: { id: true, name: true, totalCost: true } },
      },
    });
    for (const a of addons)
      addonMap.set(a.id, { comboId: a.comboId, name: a.name, priceDelta: Number(a.priceDelta), qty: Number(a.quantity), product: a.product });
  }

  type ValItem = { kind: "PRODUTO" | "COMBO"; id: string; name: string; quantity: number; unitPrice: number; unitCost: number };

  // 2. Valida que todos os items existem e estão disponíveis
  const validatedItems: ValItem[] = [];
  for (const it of input.items) {
    const ref = it.kind === "PRODUTO" ? productMap.get(it.id) : comboMap.get(it.id);
    if (!ref) {
      throw new PublicOrderError(
        `Item indisponível foi removido do cardápio. Atualize a página.`,
      );
    }
    // Item que depende da cozinha não entra em pedido imediato — precisa de
    // agendamento (o checkout mostra os horários). Rede de segurança: o front
    // já direciona pro agendamento antes de chegar aqui.
    if (settings?.kitchenScheduleEnabled) {
      if ((ref as { requiresKitchen?: boolean }).requiresKitchen) {
        throw new PublicOrderError(
          `${ref.name} é feito na cozinha e precisa de agendamento. Volte ao carrinho e escolha um horário de retirada ou entrega. 💜`,
        );
      }
    } else if (it.kind === "PRODUTO") {
      // Comportamento antigo (agendamento desligado): dia fixo bloqueia fora do dia.
      const dias = (ref as { availableDays?: string | null }).availableDays;
      if (!disponivelNoDia(dias)) {
        throw new PublicOrderError(
          `${ref.name} só fica disponível: ${nomeDosDias(dias!)}. Você pode encomendar pra esse dia em casaroxa.com.br/encomenda 💜`,
        );
      }
    }
    validatedItems.push({
      kind: it.kind,
      id: it.id,
      name: ref.name,
      quantity: it.quantity,
      unitPrice: Number(ref.salePrice ?? 0),
      unitCost: Number(ref.totalCost),
    });

    // Expande os acréscimos do combo em itens extras de produto.
    if (it.kind === "COMBO") {
      for (const sel of it.addons ?? []) {
        const a = addonMap.get(sel.addonId);
        if (!a || a.comboId !== it.id) {
          throw new PublicOrderError("Acréscimo inválido para este combo. Atualize a página.");
        }
        if (!a.product) continue; // acréscimo sem produto: ignorado
        const productUnits = a.qty * sel.quantity * it.quantity;
        const revenue = a.priceDelta * sel.quantity * it.quantity;
        validatedItems.push({
          kind: "PRODUTO",
          id: a.product.id,
          name: `${a.name} (${ref.name})`,
          quantity: productUnits,
          unitPrice: revenue / productUnits,
          unitCost: Number(a.product.totalCost),
        });
      }
    }
  }

  const totals = validatedItems.map((it) => ({
    ...it,
    totalPrice: toDecimal(it.quantity).mul(it.unitPrice),
    totalCost: toDecimal(it.quantity).mul(it.unitCost),
  }));

  const grandTotal = sumDecimal(totals.map((t) => t.totalPrice));

  // 3. Valida pedido mínimo
  const minOrder = settings?.minimumOrderValue ? Number(settings.minimumOrderValue) : 0;
  if (minOrder > 0 && grandTotal.lt(minOrder)) {
    throw new PublicOrderError(
      `Pedido mínimo é R$ ${minOrder.toFixed(2).replace(".", ",")}. Adicione mais itens.`,
    );
  }

  // 3b. Taxa de entrega automática: pedido DELIVERY ganha o produto
  //     "Taxa de Entrega" como item. Fora do pedido mínimo e da base do
  //     cupom (que valem só pros produtos).
  let deliveryFee = 0;
  if (input.deliveryMode === "DELIVERY") {
    const feeProduct = await prisma.product.findFirst({
      where: {
        name: { startsWith: "Taxa de Entrega" },
        active: true,
        salePrice: { gt: 0 },
      },
      select: { id: true, name: true, salePrice: true, totalCost: true },
    });
    if (feeProduct) {
      deliveryFee = Number(feeProduct.salePrice);
      totals.push({
        kind: "PRODUTO" as const,
        id: feeProduct.id,
        name: feeProduct.name,
        quantity: 1,
        unitPrice: deliveryFee,
        unitCost: Number(feeProduct.totalCost),
        totalPrice: toDecimal(deliveryFee),
        totalCost: toDecimal(feeProduct.totalCost),
      });
    }
  }

  // 4. Monta notes com dados do cliente em texto estruturado
  const notes = formatCustomerNotes(input);

  // 5. Cria a Sale + items numa transação. O cupom (se houver) é validado
  //    e tem o usedCount incrementado dentro da MESMA transação pra não
  //    permitir uso simultâneo acima do limite.
  const couponBase = grandTotal.toNumber();
  const subtotalNum = couponBase + deliveryFee;
  let capabilityId: string | null = null;
  let replayed = false;
  let sale!: { id: string; number: number; couponDiscount: Prisma.Decimal; couponCode: string | null };
  try {
    sale = await prisma.$transaction(async (tx) => {
    // Upsert do cliente pelo telefone — falha em telefone inválido
    // não impede o pedido (catch + customerId fica null).
    let customerId: string | null = null;
    try {
      customerId = await upsertCustomerFromCheckout(tx, {
        name: input.customerName,
        phone: input.customerPhone,
        address: input.deliveryMode === "DELIVERY" ? input.address : null,
        addressNumber: input.deliveryMode === "DELIVERY" ? input.addressNumber : null,
        addressComplement:
          input.deliveryMode === "DELIVERY" ? input.addressComplement : null,
        neighborhood: input.deliveryMode === "DELIVERY" ? input.neighborhood : null,
        reference: input.deliveryMode === "DELIVERY" ? input.reference : null,
      });
    } catch {
      customerId = null;
    }

    const created = await tx.sale.create({
      data: {
        source: SaleSource.SITE,
        status: SaleStatus.ABERTA,
        customerName: input.customerName,
        customerId,
        notes,
        submissionId: input.submissionId ?? null,
        salesEventId: input.salesEventId ?? null,
        salesEventWindowId: input.salesEventWindowId ?? null,
      },
    });

    for (const t of totals) {
      await tx.saleItem.create({
        data: {
          saleId: created.id,
          productId: t.kind === "PRODUTO" ? t.id : null,
          comboId: t.kind === "COMBO" ? t.id : null,
          quantity: t.quantity,
          unitPrice: t.unitPrice.toFixed(2),
          unitCost: t.unitCost.toFixed(4),
          totalPrice: t.totalPrice.toFixed(2),
          totalCost: t.totalCost.toFixed(4),
        },
      });
    }

    // Reserva da pré-venda (se aplicável). Falha aqui aborta toda a Sale.
    if (input.salesEventId && input.salesEventWindowId) {
      const { reservationExpiresAt } = await reserveSalesEventItems(tx, {
        salesEventId: input.salesEventId,
        salesEventWindowId: input.salesEventWindowId,
        items: validatedItems.map((it) => ({
          productId: it.kind === "PRODUTO" ? it.id : null,
          comboId: it.kind === "COMBO" ? it.id : null,
          quantity: it.quantity,
        })),
      });
      await tx.sale.update({
        where: { id: created.id },
        data: { reservationExpiresAt },
      });
    }

    let couponId: string | null = null;
    let couponCode: string | null = null;
    let couponDiscount = 0;
    if (input.couponCode) {
      try {
        const applied = await applyCouponInTransaction(
          tx,
          input.couponCode,
          couponBase,
        );
        couponId = applied.couponId;
        couponCode = applied.couponCode;
        couponDiscount = applied.discount;
      } catch (e) {
        // Re-lança como PublicOrderError pra UI mostrar a mensagem do BusinessError.
        const msg = e instanceof Error ? e.message : "Cupom inválido.";
        throw new PublicOrderError(msg);
      }
    }

    // Atribuição de campanha (Sprint 5): se o cupom usado é de uma
    // campanha, cria CampaignOrderAttribution. Silencioso se não houver.
    if (couponId) {
      const { attributeSaleToCampaign } = await import("./campaign.service");
      await attributeSaleToCampaign(tx, created.id, couponId);
    }

    // Recuperação de carrinho abandonado (Sprint 7): se o cliente tinha
    // um cart "aberto" no número, marca como RECOVERED.
    try {
      const { markRecoveredIfExists } = await import(
        "./abandoned-cart.service"
      );
      await markRecoveredIfExists(tx, {
        customerPhone: input.customerPhone,
        saleId: created.id,
      });
    } catch (e) {
      console.warn("[public-order] markRecovered falhou:", e);
    }

    // PAY-09: emite a capability de acesso guest ATOMICAMENTE com a venda. O
    // token em claro só existe aqui e volta pro dono (cookie no checkout).
    const cap = await issueCapability(tx, "SALE", created.id);
    capabilityId = cap.id;

    // Atualiza caches da Sale
    const totalRevenue = sumDecimal(totals.map((t) => t.totalPrice));
    const totalCost = sumDecimal(totals.map((t) => t.totalCost));
    return tx.sale.update({
      where: { id: created.id },
      data: {
        totalRevenue: totalRevenue.toFixed(2),
        totalCost: totalCost.toFixed(4),
        couponId,
        couponCode,
        couponDiscount: couponDiscount.toFixed(2),
        // pagamentos ainda não — Bruno coleta na confirmação
      },
    });
    });
  } catch (e) {
    // DATA/SALE-SUBMISSION-IDEMPOTENCY-01: replay da MESMA tentativa (submissionId) → mesma Sale.
    if (input.submissionId && isSubmissionConflict(e)) {
      const winner = await prisma.sale.findUnique({
        where: { submissionId: input.submissionId },
        select: { id: true, number: true, couponDiscount: true, couponCode: true, totalRevenue: true, customerName: true },
      });
      if (!winner) throw e;
      // Compara a intenção contra o objeto persistido (sem payloadHash — ponto 9).
      const thisRevenueCents = Math.round(sumDecimal(totals.map((t) => t.totalPrice)).toNumber() * 100);
      const sameIntent =
        winner.customerName === input.customerName &&
        Math.round(Number(winner.totalRevenue) * 100) === thisRevenueCents;
      if (!sameIntent) throw new SubmissionConflictError();
      // Reemite capability para a sessão do request atual (cliente nunca fica preso — ponto 17).
      const cap = await issueCapability(prisma, "SALE", winner.id);
      capabilityId = cap.id;
      replayed = true;
      sale = winner;
    } else {
      throw e;
    }
  }

  // 6. URL de rastreamento (visível no checkout/sucesso e na mensagem WhatsApp).
  const publicDomain = process.env.PUBLIC_DOMAIN;
  const trackingUrl = publicDomain
    ? `https://${publicDomain}/pedido/${sale.id}`
    : null;

  // Dispara push notifications pra todos os admins/operadores inscritos.
  // Não bloqueia a resposta — fire and forget; erros são engolidos no service.
  // Replay (mesma submissionId) NÃO redispara o push (side-effect não duplica — ponto 21).
  if (!replayed) {
    sendPushToAllUsers({
      title: `Novo pedido #${sale.number}`,
      body: `${input.customerName} · ${(subtotalNum - Number(sale.couponDiscount)).toFixed(2).replace(".", ",")} — ${input.deliveryMode === "DELIVERY" ? "Delivery" : "Retirada"}`,
      url: `/vendas/${sale.id}`,
      tag: `sale-${sale.id}`,
    }).catch((e) => console.error("[public-order] push falhou:", e));
  }

  const couponDiscount = Number(sale.couponDiscount);
  const subtotal = subtotalNum;
  const finalTotal = Math.max(0, subtotal - couponDiscount);

  // 7. Monta mensagem WhatsApp pré-formatada com o pedido
  const message = buildWhatsappMessage({
    businessName: settings?.businessName ?? "Casa Roxa",
    saleNumber: sale.number,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    deliveryMode: input.deliveryMode,
    address: input.address,
    addressNumber: input.addressNumber,
    addressComplement: input.addressComplement,
    neighborhood: input.neighborhood,
    reference: input.reference,
    paymentHint: input.paymentHint,
    extraNotes: input.notes,
    items: totals.map((t) => ({
      name: t.name,
      quantity: t.quantity,
      totalPrice: t.totalPrice.toNumber(),
    })),
    subtotal,
    couponCode: sale.couponCode,
    couponDiscount,
    grandTotal: finalTotal,
    trackingUrl,
  });

  return {
    saleId: sale.id,
    saleNumber: sale.number,
    subtotal,
    couponDiscount,
    total: finalTotal,
    couponCode: sale.couponCode,
    whatsappLink: whatsappLink(settings?.whatsappNumber, message),
    trackingUrl,
    // PAY-09.1: id da capability do dono — o route vincula à sessão guest + cookie.
    capabilityId,
    // DATA/SALE-SUBMISSION-IDEMPOTENCY-01: true = replay (não redisparar side-effects na rota).
    replayed,
  };
}

// ---------- Errors ----------

export class PublicOrderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublicOrderError";
  }
}

// ---------- Helpers ----------

function formatCustomerNotes(input: PublicOrderData): string {
  const lines: string[] = [];
  lines.push(`Cliente: ${input.customerName}`);
  lines.push(`Telefone: ${input.customerPhone}`);
  lines.push(
    `Modalidade: ${input.deliveryMode === "PICKUP" ? "Retirada no local" : "Delivery"}`,
  );
  if (input.deliveryMode === "DELIVERY") {
    const addr = [
      input.address,
      input.addressNumber ? `nº ${input.addressNumber}` : null,
      input.addressComplement,
    ]
      .filter(Boolean)
      .join(", ");
    if (addr) lines.push(`Endereço: ${addr}`);
    if (input.neighborhood) lines.push(`Bairro: ${input.neighborhood}`);
    if (input.cep) lines.push(`CEP: ${input.cep}`);
    if (input.reference) lines.push(`Referência: ${input.reference}`);
  }
  if (input.paymentHint) lines.push(`Pagamento sugerido: ${input.paymentHint}`);
  if (input.notes) lines.push(`Observações: ${input.notes}`);
  return lines.join("\n");
}

function buildWhatsappMessage(args: {
  businessName: string;
  saleNumber: number;
  customerName: string;
  customerPhone: string;
  deliveryMode: "PICKUP" | "DELIVERY";
  address: string | null;
  addressNumber: string | null;
  addressComplement: string | null;
  neighborhood: string | null;
  reference: string | null;
  paymentHint: string | null;
  extraNotes: string | null;
  items: { name: string; quantity: number; totalPrice: number }[];
  subtotal: number;
  couponCode: string | null;
  couponDiscount: number;
  grandTotal: number;
  trackingUrl: string | null;
}): string {
  const fmt = (v: number) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

  const lines: string[] = [];
  lines.push(`*Olá ${args.businessName}!*`);
  lines.push(`Acabei de fazer um pedido pelo site (#${args.saleNumber}):`);
  lines.push("");
  for (const item of args.items) {
    lines.push(`• ${item.quantity}× ${item.name} — ${fmt(item.totalPrice)}`);
  }
  lines.push("");
  if (args.couponDiscount > 0) {
    lines.push(`Subtotal: ${fmt(args.subtotal)}`);
    lines.push(
      `Cupom ${args.couponCode ?? ""}: −${fmt(args.couponDiscount)}`.trim(),
    );
  }
  lines.push(`*Total: ${fmt(args.grandTotal)}*`);
  lines.push("");
  lines.push(`👤 ${args.customerName}`);
  lines.push(`📱 ${args.customerPhone}`);
  if (args.deliveryMode === "PICKUP") {
    lines.push(`🛍 Retirada no local`);
  } else {
    lines.push(`🛵 Delivery`);
    const addr = [
      args.address,
      args.addressNumber ? `nº ${args.addressNumber}` : null,
      args.addressComplement,
    ]
      .filter(Boolean)
      .join(", ");
    if (addr) lines.push(`📍 ${addr}`);
    if (args.neighborhood) lines.push(`   ${args.neighborhood}`);
    if (args.reference) lines.push(`   Ref: ${args.reference}`);
  }
  if (args.paymentHint) lines.push(`💳 ${args.paymentHint}`);
  if (args.extraNotes) {
    lines.push("");
    lines.push(`📝 ${args.extraNotes}`);
  }
  if (args.trackingUrl) {
    lines.push("");
    lines.push(`🔗 Acompanhar pedido: ${args.trackingUrl}`);
  }
  return lines.join("\n");
}
