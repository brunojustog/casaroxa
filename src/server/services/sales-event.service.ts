/**
 * Pré-venda / Sales Event (Sprint 2).
 *
 * Como funciona:
 *   - ADMIN cria evento com produtos (limite por produto) + janelas
 *     (slots de retirada/entrega com capacidade).
 *   - Cliente público vê o evento ativo (status=OPEN dentro de
 *     opensAt..closesAt) num banner do cardápio.
 *   - Ao confirmar pedido, o checkout chama reserveSalesEventItems que:
 *       • valida disponibilidade por produto E janela
 *       • incrementa reservedQty (produtos) e reservedCount (janela)
 *       • seta Sale.reservationExpiresAt = now + reservationTimeoutMinutes
 *   - Job de limpeza roda periodicamente e libera reservas expiradas
 *     (Sale ainda ABERTA + reservationExpiresAt < now).
 *
 * Apenas 1 evento OPEN por vez — service garante isso ao abrir.
 */
import { Prisma, SalesEventStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BusinessError } from "@/server/auth-helpers";
import type {
  SalesEventFormData,
  SalesEventListFilters,
} from "@/schemas/sales-event.schema";

// ---------- Listagem / leitura ----------

export async function listSalesEvents(filters: SalesEventListFilters) {
  const where: Prisma.SalesEventWhereInput = {};
  if (filters.status !== "all") where.status = filters.status;

  return prisma.salesEvent.findMany({
    where,
    orderBy: [{ eventDate: "desc" }, { createdAt: "desc" }],
    include: {
      _count: { select: { sales: true, products: true, windows: true } },
    },
  });
}

export async function getSalesEventById(id: string) {
  return prisma.salesEvent.findUnique({
    where: { id },
    include: {
      products: {
        orderBy: { displayOrder: "asc" },
        include: {
          product: { select: { id: true, name: true, salePrice: true } },
          combo: { select: { id: true, name: true, salePrice: true } },
        },
      },
      windows: { orderBy: [{ kind: "asc" }, { startsAt: "asc" }] },
      _count: { select: { sales: true } },
    },
  });
}

/**
 * Retorna o evento ATIVO no momento (status OPEN, dentro da janela
 * opensAt..closesAt). Apenas 1 — pelo design.
 */
export async function getActiveSalesEvent() {
  const now = new Date();
  return prisma.salesEvent.findFirst({
    where: {
      status: "OPEN",
      opensAt: { lte: now },
      closesAt: { gte: now },
    },
    include: {
      products: {
        orderBy: { displayOrder: "asc" },
        include: {
          product: {
            select: {
              id: true,
              name: true,
              salePrice: true,
              imageUrl: true,
              category: true,
              description: true,
            },
          },
          combo: {
            select: {
              id: true,
              name: true,
              salePrice: true,
              imageUrl: true,
              description: true,
            },
          },
        },
      },
      windows: {
        orderBy: [{ kind: "asc" }, { startsAt: "asc" }],
      },
    },
  });
}

// ---------- CRUD admin ----------

/**
 * DATA-008: a garantia FINAL de "no máximo 1 OPEN" é o índice único parcial
 * `ux_salesevent_one_open` no Postgres. `ensureNoOtherActive` é só o caminho
 * rápido/amigável (mensagem melhor no cenário serial). Sob corrida, o perdedor
 * recebe P2002 do índice — aqui mapeamos para BusinessError, nunca P2002 cru/500.
 */
function rethrowOneOpenConflict(e: unknown): never {
  if (
    e instanceof Prisma.PrismaClientKnownRequestError &&
    e.code === "P2002"
  ) {
    const target = e.meta?.target;
    const targetStr = Array.isArray(target) ? target.join(",") : String(target ?? "");
    if (
      targetStr.includes("ux_salesevent_one_open") ||
      targetStr.includes("status") ||
      String(e.message).includes("ux_salesevent_one_open")
    ) {
      throw new BusinessError(
        "Já existe uma pré-venda aberta. Encerre a atual antes de abrir outra.",
      );
    }
  }
  throw e;
}

export async function createSalesEvent(
  input: SalesEventFormData,
  userId: string,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      // Se vai abrir, garante que não há outro OPEN (caminho rápido/amigável).
      if (input.status === "OPEN") {
        await ensureNoOtherActive(tx, null);
      }

      return tx.salesEvent.create({
      data: {
        name: input.name,
        eventDate: input.eventDate,
        description: input.description,
        opensAt: input.opensAt,
        closesAt: input.closesAt,
        reservationTimeoutMinutes: input.reservationTimeoutMinutes,
        status: input.status,
        createdById: userId,
        products: {
          create: input.products.map((p) => ({
            productId: p.productId ?? null,
            comboId: p.comboId ?? null,
            quantityLimit: p.quantityLimit,
            unitPriceCents: p.unitPriceCents ?? null,
            displayOrder: p.displayOrder,
          })),
        },
        windows: {
          create: input.windows.map((w) => ({
            kind: w.kind,
            label: w.label,
            startsAt: w.startsAt,
            endsAt: w.endsAt,
            capacity: w.capacity,
            displayOrder: w.displayOrder,
          })),
        },
      },
      include: {
        products: true,
        windows: true,
      },
    });
    });
  } catch (e) {
    rethrowOneOpenConflict(e);
  }
}

export async function updateSalesEvent(
  id: string,
  input: SalesEventFormData,
) {
  try {
    return await prisma.$transaction(async (tx) => {
    const current = await tx.salesEvent.findUnique({
      where: { id },
      include: { _count: { select: { sales: true } } },
    });
    if (!current) throw new BusinessError("Pré-venda não encontrada.");
    if (current.status === "CANCELLED") {
      throw new BusinessError("Pré-venda cancelada — não pode ser editada.");
    }
    if (current._count.sales > 0) {
      throw new BusinessError(
        "Já há pedidos vinculados. Cancele e crie uma nova pré-venda.",
      );
    }
    if (input.status === "OPEN" && current.status !== "OPEN") {
      await ensureNoOtherActive(tx, id);
    }

    // Recria produtos e janelas (só seguro porque sem pedidos)
    await tx.salesEventProduct.deleteMany({ where: { salesEventId: id } });
    await tx.salesEventWindow.deleteMany({ where: { salesEventId: id } });

    return tx.salesEvent.update({
      where: { id },
      data: {
        name: input.name,
        eventDate: input.eventDate,
        description: input.description,
        opensAt: input.opensAt,
        closesAt: input.closesAt,
        reservationTimeoutMinutes: input.reservationTimeoutMinutes,
        status: input.status,
        products: {
          create: input.products.map((p) => ({
            productId: p.productId ?? null,
            comboId: p.comboId ?? null,
            quantityLimit: p.quantityLimit,
            unitPriceCents: p.unitPriceCents ?? null,
            displayOrder: p.displayOrder,
          })),
        },
        windows: {
          create: input.windows.map((w) => ({
            kind: w.kind,
            label: w.label,
            startsAt: w.startsAt,
            endsAt: w.endsAt,
            capacity: w.capacity,
            displayOrder: w.displayOrder,
          })),
        },
      },
      include: { products: true, windows: true },
    });
    });
  } catch (e) {
    rethrowOneOpenConflict(e);
  }
}

export async function setSalesEventStatus(
  id: string,
  status: SalesEventStatus,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const current = await tx.salesEvent.findUnique({ where: { id } });
      if (!current) throw new BusinessError("Pré-venda não encontrada.");
      if (status === "OPEN") {
        await ensureNoOtherActive(tx, id);
      }
      return tx.salesEvent.update({ where: { id }, data: { status } });
    });
  } catch (e) {
    rethrowOneOpenConflict(e);
  }
}

/**
 * Duplica um evento adicionando 7 dias em todas as datas (eventDate,
 * opensAt, closesAt e janelas). Status volta a DRAFT, contadores
 * zerados. Útil pra recorrência semanal (todo sábado/domingo).
 *
 * @returns id do novo evento
 */
export async function duplicateSalesEventNextWeek(
  id: string,
  userId: string,
): Promise<{ id: string }> {
  const src = await prisma.salesEvent.findUnique({
    where: { id },
    include: {
      products: { orderBy: { displayOrder: "asc" } },
      windows: { orderBy: [{ kind: "asc" }, { startsAt: "asc" }] },
    },
  });
  if (!src) throw new BusinessError("Pré-venda não encontrada.");

  const plus7 = (d: Date) => {
    const out = new Date(d);
    out.setDate(out.getDate() + 7);
    return out;
  };

  const created = await prisma.salesEvent.create({
    data: {
      name: `${src.name} (cópia)`,
      eventDate: plus7(src.eventDate),
      description: src.description,
      opensAt: plus7(src.opensAt),
      closesAt: plus7(src.closesAt),
      reservationTimeoutMinutes: src.reservationTimeoutMinutes,
      status: "DRAFT",
      createdById: userId,
      products: {
        create: src.products.map((p) => ({
          productId: p.productId,
          comboId: p.comboId,
          quantityLimit: p.quantityLimit,
          unitPriceCents: p.unitPriceCents,
          displayOrder: p.displayOrder,
        })),
      },
      windows: {
        create: src.windows.map((w) => ({
          kind: w.kind,
          label: w.label,
          startsAt: plus7(w.startsAt),
          endsAt: plus7(w.endsAt),
          capacity: w.capacity,
          displayOrder: w.displayOrder,
        })),
      },
    },
    select: { id: true },
  });
  return created;
}

export async function deleteSalesEvent(id: string) {
  const e = await prisma.salesEvent.findUnique({
    where: { id },
    select: { _count: { select: { sales: true } } },
  });
  if (!e) throw new BusinessError("Pré-venda não encontrada.");
  if (e._count.sales > 0) {
    throw new BusinessError(
      "Pré-venda com pedidos não pode ser excluída. Cancele em vez disso.",
    );
  }
  await prisma.salesEvent.delete({ where: { id } });
}

async function ensureNoOtherActive(
  tx: Prisma.TransactionClient,
  excludeId: string | null,
) {
  const where: Prisma.SalesEventWhereInput = { status: "OPEN" };
  if (excludeId) where.id = { not: excludeId };
  const other = await tx.salesEvent.findFirst({ where });
  if (other) {
    throw new BusinessError(
      `Já existe outra pré-venda aberta ("${other.name}"). Encerre ela primeiro.`,
    );
  }
}

// ---------- Reservas (chamado pelo checkout) ----------

/**
 * Reserva itens de um pedido de pré-venda. Chamado dentro da transação
 * que cria a Sale. Valida disponibilidade e incrementa contadores.
 *
 * @returns reservationExpiresAt — Sale.update precisa setar isso.
 */
export async function reserveSalesEventItems(
  tx: Prisma.TransactionClient,
  args: {
    salesEventId: string;
    salesEventWindowId: string;
    items: Array<{ productId?: string | null; comboId?: string | null; quantity: number }>;
  },
): Promise<{ reservationExpiresAt: Date }> {
  const event = await tx.salesEvent.findUnique({
    where: { id: args.salesEventId },
    include: { products: true, windows: true },
  });
  if (!event) throw new BusinessError("Pré-venda não encontrada.");
  if (event.status !== "OPEN") {
    throw new BusinessError("Pré-venda não está aberta pra novos pedidos.");
  }
  const now = new Date();
  if (event.opensAt > now || event.closesAt < now) {
    throw new BusinessError("Pré-venda fora da janela de atendimento.");
  }

  // Valida existência da janela — a CAPACIDADE é imposta pelo UPDATE condicional
  // abaixo (não por checagem em JS).
  const window = event.windows.find((w) => w.id === args.salesEventWindowId);
  if (!window) throw new BusinessError("Janela escolhida inválida.");

  // DATA-013A: resolve cada item -> SalesEventProduct e valida pertencimento.
  // A disponibilidade NÃO é decidida em JS (aquilo era um read→check→write
  // sujeito a TOCTOU/oversell sob concorrência): cada limite é imposto por um
  // UPDATE condicional atômico no Postgres. READ COMMITTED basta, pois o teto
  // está no WHERE do próprio UPDATE.
  const claims = args.items.map((item) => {
    const sep = event.products.find(
      (p) =>
        (item.productId && p.productId === item.productId) ||
        (item.comboId && p.comboId === item.comboId),
    );
    if (!sep) {
      throw new BusinessError(
        "Algum item do carrinho não está disponível nesta pré-venda.",
      );
    }
    // reservedQty/quantityLimit são Int → unidades inteiras (mesma normalização
    // do release, pra que +qty e −qty batam exatamente).
    const qty = Math.round(Number(item.quantity));
    if (qty <= 0) {
      throw new BusinessError("Quantidade inválida no item da pré-venda.");
    }
    return { sep, qty };
  });

  // DATA-013A: ordem determinística (SalesEventProduct.id ASC) para os claims de
  // produto, evitando deadlock quando dois checkouts disputam os mesmos produtos
  // em ordens opostas. Produtos primeiro; janela por último (ordem global fixa).
  claims.sort((a, b) => (a.sep.id < b.sep.id ? -1 : a.sep.id > b.sep.id ? 1 : 0));

  // Claim de cada produto: só incrementa se ainda couber (`reservedQty + qty <=
  // quantityLimit`). affectedRows===1 → adquiriu; 0 → esgotado. quantityLimit=0
  // ⇒ nunca cabe (0 unidades disponíveis, NÃO ilimitado). Uma falha aqui faz a
  // $transaction do caller dar ROLLBACK em TODOS os claims anteriores (produto e
  // janela) → zero reserva parcial.
  for (const { sep, qty } of claims) {
    const claimed = await tx.$executeRaw`
      UPDATE "SalesEventProduct"
      SET "reservedQty" = "reservedQty" + ${qty}
      WHERE "id" = ${sep.id}
        AND "reservedQty" + ${qty} <= "quantityLimit"`;
    if (claimed !== 1) {
      const restam = Math.max(0, sep.quantityLimit - sep.reservedQty);
      throw new BusinessError(
        `Disponibilidade insuficiente: restam ${restam} unidade(s).`,
      );
    }
  }

  // Claim da janela (1 pedido = 1 unidade de janela — semântica preservada).
  // capacity=0 ⇒ ilimitada. Condicional atômico: só conta se ainda cabe.
  const winClaimed = await tx.$executeRaw`
    UPDATE "SalesEventWindow"
    SET "reservedCount" = "reservedCount" + 1
    WHERE "id" = ${window.id}
      AND ("capacity" = 0 OR "reservedCount" + 1 <= "capacity")`;
  if (winClaimed !== 1) {
    throw new BusinessError(
      `Janela "${window.label}" já está cheia. Escolha outra.`,
    );
  }

  const reservationExpiresAt = new Date(
    now.getTime() + event.reservationTimeoutMinutes * 60 * 1000,
  );
  return { reservationExpiresAt };
}

/**
 * Libera reservas de uma Sale (cancelamento, expiração ou ajuste).
 * Chamado de dentro da transação que altera a Sale.
 */
export async function releaseSalesEventReservation(
  tx: Prisma.TransactionClient,
  saleId: string,
): Promise<void> {
  const sale = await tx.sale.findUnique({
    where: { id: saleId },
    include: {
      items: {
        select: { productId: true, comboId: true, quantity: true },
      },
    },
  });
  if (!sale || !sale.salesEventId) return;

  // Decrementa janela
  if (sale.salesEventWindowId) {
    await tx.salesEventWindow.update({
      where: { id: sale.salesEventWindowId },
      data: { reservedCount: { decrement: 1 } },
    });
  }

  // Decrementa cada produto
  for (const item of sale.items) {
    const qty = Math.round(Number(item.quantity));
    if (qty <= 0) continue;
    await tx.salesEventProduct.updateMany({
      where: {
        salesEventId: sale.salesEventId,
        ...(item.productId
          ? { productId: item.productId }
          : { comboId: item.comboId }),
      },
      data: { reservedQty: { decrement: qty } },
    });
  }

  // Limpa link da Sale (pra não tentar liberar de novo)
  await tx.sale.update({
    where: { id: saleId },
    data: {
      salesEventId: null,
      salesEventWindowId: null,
      reservationExpiresAt: null,
    },
  });
}

/**
 * Um OnlinePayment só é COMPROVADAMENTE não-pago (logo, seguro liberar a
 * capacidade) quando está CANCELLED. `OVERDUE` NÃO entra: a reprodução do
 * gate late-payment provou que `OVERDUE → PAID` é possível no modelo atual
 * (PIX segue capturável). PENDING/RECEIVED/CONFIRMED/OVERDUE/REFUNDED/FAILED →
 * conservador: NÃO libera (evita devolver capacidade com dinheiro capturável).
 */
function paymentBlocksRelease(status: string | null | undefined): boolean {
  if (!status) return false; // sem pagamento (pré-venda paga na retirada) → libera
  return status !== "CANCELLED";
}

/**
 * Job de limpeza: encontra Sales com reservationExpiresAt < now ainda
 * ABERTAs e libera as reservas (marca como CANCELADA).
 *
 * DATA-013 (Opção 1): pré-vendas NÃO iniciam pagamento online (guard em
 * initiateSalePayment), então o caso suportado nunca tem OnlinePayment ativo.
 * Ainda assim, defense-in-depth: se uma Sale de reserva tiver OnlinePayment em
 * estado não comprovadamente não-pago (legado/manual/bypass futuro), o cleanup
 * PULA — não cancela a Sale, não devolve capacidade — e registra um warning.
 *
 * Roda via cron. Retorna quantas reservas foram liberadas.
 */
export async function cleanupExpiredReservations(): Promise<number> {
  const now = new Date();
  const stale = await prisma.sale.findMany({
    where: {
      reservationExpiresAt: { lt: now },
      salesEventId: { not: null },
      status: "ABERTA",
    },
    select: { id: true, onlinePayment: { select: { status: true } } },
  });

  let count = 0;
  let skipped = 0;
  for (const { id, onlinePayment } of stale) {
    // Defense-in-depth (pré-claim): não libera reserva com pagamento capturável.
    if (paymentBlocksRelease(onlinePayment?.status)) {
      skipped++;
      console.warn(
        `[cleanupExpiredReservations] SKIP sale=${id} — OnlinePayment status=${onlinePayment?.status} não comprovadamente não-pago; capacidade NÃO liberada, Sale NÃO cancelada.`,
      );
      continue;
    }
    try {
      const released = await prisma.$transaction(async (tx) => {
        // DATA-013C: CLAIM atômico persistente ANTES de devolver capacidade.
        // Só um vencedor flipa ABERTA→CANCELADA (o próprio Sale.status é o campo
        // de claim — sem migration). Se o pagamento concluiu a Sale nesse
        // meio-tempo (status já ≠ ABERTA), count=0 ⇒ NÃO devolvemos capacidade:
        // o pagamento vence e a capacidade permanece consumida.
        // Idempotente: cleanup repetido, dois workers simultâneos ou retry
        // pós-crash → no máximo um claim casa, então libera exatamente uma vez.
        const claim = await tx.sale.updateMany({
          where: {
            id,
            status: "ABERTA",
            salesEventId: { not: null },
            reservationExpiresAt: { lt: now },
          },
          data: {
            status: "CANCELADA",
            cancelReason: "Reserva de pré-venda expirou sem pagamento.",
          },
        });
        if (claim.count !== 1) return false;
        // Defense-in-depth (in-tx): revalida o pagamento sob o lock do claim, pra
        // barrar corrida/bypass do guard — se surgiu pagamento capturável, ABORTA
        // (rollback do cancelamento; Sale volta ABERTA, capacidade intacta).
        const p = await tx.onlinePayment.findUnique({
          where: { saleId: id },
          select: { status: true },
        });
        if (paymentBlocksRelease(p?.status)) {
          throw new Error(
            `ABORT release sale=${id}: OnlinePayment status=${p?.status} apareceu durante o claim.`,
          );
        }
        // Vencedor do claim: devolve a capacidade (produto+janela) exatamente uma
        // vez, na MESMA tx. Uma falha aqui faz ROLLBACK do claim inteiro → nada
        // de "produto devolvido, janela ainda presa".
        await releaseSalesEventReservation(tx, id);
        return true;
      });
      if (released) count++;
    } catch (e) {
      console.error("[cleanupExpiredReservations] erro em", id, e);
    }
  }
  if (skipped > 0) {
    console.warn(
      `[cleanupExpiredReservations] ${skipped} reserva(s) PULADA(s) por OnlinePayment não comprovadamente não-pago (ver warnings acima).`,
    );
  }
  return count;
}
