/**
 * Sorteios / rifas (modelo de rifa com pool fechado de números).
 *
 * Como funciona:
 *   - ADMIN cria Raffle com: nome, prêmio, opensAt, closesAt, totalNumbers
 *     (ex.: 100), ticketPriceCents (0=grátis | >0=paga PIX) e
 *     maxTicketsPerCustomer (null=sem limite).
 *   - Cliente identificado (via OTP) escolhe N números livres na grade
 *     (1..totalNumbers). Pagamento:
 *       grátis: confirma direto (cria N RaffleEntries com confirmed=true)
 *       paga:   reserva (confirmed=false) + cria 1 OnlinePayment com o
 *               valor = N × ticketPriceCents, e quando webhook confirma
 *               marca as N entries como confirmed=true.
 *   - Sorteio (manual no admin): escolhe entre RaffleEntries confirmadas.
 *     Animação cliente-side; servidor já sabe o vencedor.
 */
import { Prisma, RaffleStatus, RaffleCampaignStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BusinessError } from "@/server/auth-helpers";
import { sendText } from "./whatsapp.service";
import { drawWinningNumber, RaffleDrawError } from "@/domain/raffle-draw";
import type {
  RaffleFormData,
  RaffleListFilters,
  RaffleCampaignFormData,
} from "@/schemas/raffle.schema";

// ---------- Listagem / leitura ----------

export async function listRaffles(filters: RaffleListFilters) {
  const where: Prisma.RaffleWhereInput = {};
  if (filters.status !== "all") where.status = filters.status;

  return prisma.raffle.findMany({
    where,
    orderBy: { createdAt: "desc" },
    include: {
      _count: {
        select: {
          entries: { where: { confirmed: true } },
          prizes: true,
        },
      },
      prizes: {
        orderBy: { position: "asc" },
        include: {
          winnerEntry: {
            include: {
              customer: { select: { id: true, name: true, phone: true } },
            },
          },
        },
      },
    },
  });
}

export async function getRaffleById(id: string) {
  return prisma.raffle.findUnique({
    where: { id },
    include: {
      _count: { select: { entries: { where: { confirmed: true } } } },
      entries: {
        where: { confirmed: true },
        orderBy: { number: "asc" },
        include: {
          customer: {
            select: { id: true, name: true, phone: true },
          },
        },
      },
      prizes: {
        orderBy: { position: "asc" },
        include: {
          winnerEntry: {
            include: {
              customer: { select: { id: true, name: true, phone: true } },
            },
          },
        },
      },
    },
  });
}

export async function listOpenRaffles() {
  const now = new Date();
  return prisma.raffle.findMany({
    where: {
      status: RaffleStatus.OPEN,
      opensAt: { lte: now },
      closesAt: { gte: now },
    },
    orderBy: { closesAt: "asc" },
    select: {
      id: true,
      name: true,
      imageUrl: true,
      opensAt: true,
      closesAt: true,
      drawAt: true,
      ticketPriceCents: true,
      totalNumbers: true,
      _count: { select: { entries: { where: { confirmed: true } } } },
      prizes: {
        orderBy: { position: "asc" },
        select: { id: true, position: true, description: true },
      },
    },
  });
}

/**
 * Lista pública de sorteios pra página /sorteios: o(s) aberto(s) + os já
 * realizados (com ganhador), do mais recente pro mais antigo. Ignora
 * rascunhos/cancelados/testes.
 */
export async function listRafflesPublic() {
  return prisma.raffle.findMany({
    where: {
      status: {
        in: [RaffleStatus.OPEN, RaffleStatus.CLOSED, RaffleStatus.DRAWN],
      },
    },
    orderBy: { drawAt: "desc" }, // aberto (sorteio futuro) primeiro, depois passados
    select: {
      id: true,
      name: true,
      status: true,
      imageUrl: true,
      opensAt: true,
      closesAt: true,
      drawAt: true,
      drawnAt: true,
      ticketPriceCents: true,
      appOnly: true,
      _count: { select: { entries: { where: { confirmed: true } } } },
      prizes: {
        orderBy: { position: "asc" },
        select: {
          position: true,
          description: true,
          drawnAt: true,
          winnerEntry: {
            select: {
              number: true,
              customer: { select: { name: true } },
            },
          },
        },
      },
    },
  });
}

export async function getRaffleForPublic(id: string) {
  return prisma.raffle.findFirst({
    where: { id },
    select: {
      id: true,
      name: true,
      imageUrl: true,
      opensAt: true,
      closesAt: true,
      drawAt: true,
      status: true,
      drawnAt: true,
      ticketPriceCents: true,
      totalNumbers: true,
      maxTicketsPerCustomer: true,
      appOnly: true,
      _count: { select: { entries: { where: { confirmed: true } } } },
      prizes: {
        orderBy: { position: "asc" },
        select: {
          id: true,
          position: true,
          description: true,
          drawnAt: true,
          winnerEntry: {
            select: {
              number: true,
              customer: { select: { name: true } },
            },
          },
        },
      },
    },
  });
}

/**
 * Estado da grade pública: lista todos os números 1..totalNumbers com:
 *   - taken: Set dos números já vendidos/reservados (ambos: confirmed=true
 *     e confirmed=false enquanto não expira o payment)
 *   - mine: Set dos números do próprio cliente (se logado)
 */
export async function getRaffleNumbersState(
  raffleId: string,
  customerId: string | null,
) {
  const raffle = await prisma.raffle.findUnique({
    where: { id: raffleId },
    select: { totalNumbers: true },
  });
  if (!raffle) throw new BusinessError("Sorteio não encontrado.");

  const entries = await prisma.raffleEntry.findMany({
    where: { raffleId },
    select: { number: true, customerId: true, confirmed: true },
  });

  const taken = new Set<number>();
  const mine = new Set<number>();
  const minePending = new Set<number>();
  for (const e of entries) {
    taken.add(e.number);
    if (customerId && e.customerId === customerId) {
      mine.add(e.number);
      if (!e.confirmed) minePending.add(e.number);
    }
  }
  return {
    totalNumbers: raffle.totalNumbers,
    taken: Array.from(taken),
    mine: Array.from(mine),
    minePending: Array.from(minePending),
  };
}

export async function listRafflesForCustomer(customerId: string) {
  return prisma.raffleEntry.findMany({
    where: { customerId, confirmed: true },
    orderBy: { createdAt: "desc" },
    include: {
      raffle: {
        select: {
          id: true,
          name: true,
          status: true,
          closesAt: true,
          drawAt: true,
          drawnAt: true,
          prizes: {
            orderBy: { position: "asc" },
            select: {
              id: true,
              position: true,
              description: true,
              winnerEntryId: true,
            },
          },
        },
      },
    },
  });
}

// ---------- CRUD admin ----------

export async function createRaffle(input: RaffleFormData) {
  return prisma.raffle.create({
    data: {
      name: input.name,
      imageUrl: input.imageUrl,
      opensAt: input.opensAt,
      closesAt: input.closesAt,
      drawAt: input.drawAt,
      ticketPriceCents: input.ticketPriceCents,
      totalNumbers: input.totalNumbers,
      maxTicketsPerCustomer: input.maxTicketsPerCustomer,
      appOnly: input.appOnly,
      campaignId: input.campaignId,
      drawMethod: input.drawMethod,
      drawDigits: input.drawDigits,
      acceptsCard: input.acceptsCard,
      status: input.status,
      prizes: {
        create: input.prizes.map((p) => ({
          position: p.position,
          description: p.description,
          productId: p.productId,
          imageUrl: p.imageUrl,
        })),
      },
    },
    include: { prizes: { orderBy: { position: "asc" } } },
  });
}

export async function updateRaffle(id: string, input: RaffleFormData) {
  const current = await prisma.raffle.findUnique({
    where: { id },
    include: {
      _count: { select: { entries: true } },
      prizes: { select: { id: true, position: true, drawnAt: true } },
    },
  });
  if (!current) throw new BusinessError("Sorteio não encontrado.");
  if (current.status === "DRAWN") {
    throw new BusinessError("Sorteio já realizado — não pode ser editado.");
  }
  if (current.status === "CANCELLED") {
    throw new BusinessError("Sorteio cancelado.");
  }
  if (current._count.entries > 0) {
    if (current.ticketPriceCents !== input.ticketPriceCents) {
      throw new BusinessError(
        "Já há inscritos — não dá pra mudar o preço. Cancele e crie uma nova rifa.",
      );
    }
    if (current.totalNumbers !== input.totalNumbers) {
      throw new BusinessError(
        "Já há inscritos — não dá pra mudar o total de números.",
      );
    }
  }
  // Não dá pra deletar/alterar prêmios já sorteados
  const alreadyDrawn = current.prizes.some((p) => p.drawnAt !== null);
  if (alreadyDrawn) {
    throw new BusinessError(
      "Algum prêmio já foi sorteado — não dá pra editar a lista de prêmios.",
    );
  }

  return prisma.$transaction(async (tx) => {
    // Recria a lista de prêmios (delete all + create) — só seguro porque
    // nenhum foi sorteado (validação acima).
    await tx.rafflePrize.deleteMany({ where: { raffleId: id } });
    return tx.raffle.update({
      where: { id },
      data: {
        name: input.name,
        imageUrl: input.imageUrl,
        opensAt: input.opensAt,
        closesAt: input.closesAt,
        drawAt: input.drawAt,
        ticketPriceCents: input.ticketPriceCents,
        totalNumbers: input.totalNumbers,
        maxTicketsPerCustomer: input.maxTicketsPerCustomer,
        appOnly: input.appOnly,
        campaignId: input.campaignId,
        drawMethod: input.drawMethod,
        drawDigits: input.drawDigits,
        acceptsCard: input.acceptsCard,
        status: input.status,
        prizes: {
          create: input.prizes.map((p) => ({
            position: p.position,
            description: p.description,
            productId: p.productId,
            imageUrl: p.imageUrl,
          })),
        },
      },
      include: { prizes: { orderBy: { position: "asc" } } },
    });
  });
}

export async function setRaffleStatus(id: string, status: RaffleStatus) {
  const current = await prisma.raffle.findUnique({ where: { id } });
  if (!current) throw new BusinessError("Sorteio não encontrado.");
  if (current.status === "DRAWN" && status !== "DRAWN") {
    throw new BusinessError("Sorteio já realizado — só pode permanecer DRAWN.");
  }
  return prisma.raffle.update({ where: { id }, data: { status } });
}

export async function deleteRaffle(id: string) {
  const r = await prisma.raffle.findUnique({
    where: { id },
    select: { _count: { select: { entries: true } }, status: true },
  });
  if (!r) throw new BusinessError("Sorteio não encontrado.");
  if (r.status === "DRAWN") {
    throw new BusinessError("Sorteio já realizado — não pode ser excluído.");
  }
  if (r._count.entries > 0) {
    throw new BusinessError(
      `Este sorteio já tem ${r._count.entries} inscrito(s). Cancele em vez de excluir.`,
    );
  }
  await prisma.raffle.delete({ where: { id } });
}

// ---------- Reserva / confirmação ----------

/**
 * Pré-checa antes de criar entries. Validações comuns a grátis e paga:
 *  - rifa OPEN dentro da janela
 *  - todos os números no range 1..totalNumbers
 *  - nenhum dos números já tomado
 *  - cliente respeitando maxTicketsPerCustomer
 */
async function validatePurchase(
  raffleId: string,
  customerId: string,
  numbers: number[],
  tx: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<{ raffleName: string; ticketPriceCents: number }> {
  if (numbers.length === 0) {
    throw new BusinessError("Escolha pelo menos 1 número.");
  }
  const uniq = new Set(numbers);
  if (uniq.size !== numbers.length) {
    throw new BusinessError("Lista de números tem duplicatas.");
  }

  const raffle = await tx.raffle.findUnique({
    where: { id: raffleId },
  });
  if (!raffle) throw new BusinessError("Sorteio não encontrado.");
  if (raffle.status !== RaffleStatus.OPEN) {
    throw new BusinessError("Este sorteio não está aceitando inscrições.");
  }
  const now = new Date();
  if (raffle.opensAt > now) {
    throw new BusinessError("Sorteio ainda não abriu pra inscrições.");
  }
  if (raffle.closesAt < now) {
    throw new BusinessError("Inscrições já encerraram.");
  }

  for (const n of numbers) {
    if (!Number.isInteger(n) || n < 1 || n > raffle.totalNumbers) {
      throw new BusinessError(
        `Número ${n} fora do intervalo (1..${raffle.totalNumbers}).`,
      );
    }
  }

  const taken = await tx.raffleEntry.findMany({
    where: { raffleId, number: { in: numbers } },
    select: { number: true },
  });
  if (taken.length > 0) {
    const list = taken.map((t) => t.number).join(", ");
    throw new BusinessError(`Números já vendidos: ${list}.`);
  }

  if (raffle.maxTicketsPerCustomer !== null) {
    const mine = await tx.raffleEntry.count({
      where: { raffleId, customerId },
    });
    if (mine + numbers.length > raffle.maxTicketsPerCustomer) {
      throw new BusinessError(
        `Limite de ${raffle.maxTicketsPerCustomer} número(s) por cliente.`,
      );
    }
  }

  return {
    raffleName: raffle.name,
    ticketPriceCents: raffle.ticketPriceCents,
  };
}

/**
 * Gate de sorteio EXCLUSIVO DO APP: se a rifa é appOnly, o cliente precisa
 * ter o PWA com notificações ativas (CustomerPushSubscription existente,
 * comprovada pelo endpoint que o browser envia). De quebra, vincula a
 * subscription ao Customer — assim o aviso de ganhador sai por push.
 */
export async function checkAppOnlyGate(
  raffleId: string,
  customerId: string,
  pushEndpoint?: string | null,
): Promise<void> {
  const raffle = await prisma.raffle.findUnique({
    where: { id: raffleId },
    select: { appOnly: true },
  });
  if (!raffle?.appOnly) return;

  if (!pushEndpoint) {
    throw new BusinessError(
      "Este sorteio é exclusivo pra quem tem o app da Casa Roxa com notificações ativas. Instale o app e ative as notificações pra participar!",
    );
  }
  const sub = await prisma.customerPushSubscription.findUnique({
    where: { endpoint: pushEndpoint },
    select: { id: true, customerId: true },
  });
  if (!sub) {
    throw new BusinessError(
      "Não encontramos suas notificações ativas. Ative as notificações do app e tente de novo.",
    );
  }
  if (sub.customerId !== customerId) {
    await prisma.customerPushSubscription.update({
      where: { id: sub.id },
      data: { customerId },
    });
  }
}

/**
 * Reserva N números pra cliente comprar (rifa paga). Cria N RaffleEntries
 * com confirmed=false dentro de uma transação. Retorna IDs pra quem chamar
 * criar o OnlinePayment vinculado.
 */
export async function reserveRaffleNumbersForPurchase(
  raffleId: string,
  customerId: string,
  numbers: number[],
): Promise<{
  entryIds: string[];
  numbers: number[];
  totalCents: number;
  raffleName: string;
}> {
  return prisma.$transaction(async (tx) => {
    // Limpa entries pendentes "órfãs" do próprio cliente nessa rifa
    // (confirmed=false e sem OnlinePayment vinculado). São tentativas
    // anteriores que falharam antes de gerar PIX. Sem isso o cliente
    // ficaria preso achando que os números antigos estão "vendidos".
    await tx.raffleEntry.deleteMany({
      where: {
        raffleId,
        customerId,
        confirmed: false,
        onlinePaymentId: null,
      },
    });

    const { raffleName, ticketPriceCents } = await validatePurchase(
      raffleId,
      customerId,
      numbers,
      tx,
    );
    if (ticketPriceCents <= 0) {
      throw new BusinessError(
        "Este sorteio é gratuito — use a inscrição normal.",
      );
    }

    const entries = await Promise.all(
      numbers.map((number) =>
        tx.raffleEntry.create({
          data: {
            raffleId,
            customerId,
            number,
            confirmed: false,
          },
        }),
      ),
    );

    return {
      entryIds: entries.map((e) => e.id),
      numbers: entries.map((e) => e.number),
      totalCents: ticketPriceCents * numbers.length,
      raffleName,
    };
  });
}

/**
 * Award de indicação (compartilhado por rifa GRATUITA e PAGA): dá 1 número-bônus ao indicador.
 * Idempotente por par (raffleId, referredCustomerId); ignora auto-indicação e indicador inativo;
 * respeita o pool fechado (sem número livre → registra o par sem bônus, bloqueando refarm).
 * DEVE rodar dentro de uma transação (recebe o tx).
 */
async function awardReferralBonus(
  tx: Prisma.TransactionClient,
  raffleId: string,
  referrerCustomerId: string,
  referredCustomerId: string,
): Promise<{ referrerName: string; referrerPhone: string; number: number } | undefined> {
  if (referrerCustomerId === referredCustomerId) return undefined;
  const existing = await tx.raffleReferral.findUnique({
    where: { raffleId_referredCustomerId: { raffleId, referredCustomerId } },
  });
  if (existing) return undefined;
  const referrer = await tx.customer.findUnique({
    where: { id: referrerCustomerId },
    select: { id: true, name: true, phone: true, active: true },
  });
  if (!referrer || !referrer.active) return undefined;

  const raffleFull = await tx.raffle.findUnique({
    where: { id: raffleId },
    select: { totalNumbers: true },
  });
  const takenNumbers = await tx.raffleEntry.findMany({ where: { raffleId }, select: { number: true } });
  const taken = new Set(takenNumbers.map((t) => t.number));
  let bonusNumber: number | null = null;
  for (let n = 1; n <= (raffleFull?.totalNumbers ?? 0); n++) {
    if (!taken.has(n)) {
      bonusNumber = n;
      break;
    }
  }

  let bonusEntryId: string | null = null;
  let awarded: { referrerName: string; referrerPhone: string; number: number } | undefined;
  if (bonusNumber !== null) {
    const bonusEntry = await tx.raffleEntry.create({
      data: { raffleId, customerId: referrerCustomerId, number: bonusNumber, confirmed: true },
    });
    bonusEntryId = bonusEntry.id;
    awarded = { referrerName: referrer.name, referrerPhone: referrer.phone, number: bonusNumber };
  }
  // Registra o par (com ou sem bônus) — se pool esgotou, awardedEntryId=null mas bloqueia refarm.
  await tx.raffleReferral.create({
    data: { raffleId, referrerCustomerId, referredCustomerId, awardedEntryId: bonusEntryId },
  });
  return awarded;
}

/**
 * Inscrição gratuita: cria N entries confirmadas direto (rifa gratuita).
 *
 * Quando `referrerCustomerId` é passado E é diferente do próprio cliente,
 * tenta dar 1 entry bônus pro referrer (regra de indicação). O bônus
 * respeita o pool fechado (se não tem número livre, ignora) e é
 * idempotente: 1 par (referrer, referred, raffle) só gera 1 bônus.
 *
 * Bonus do referral IGNORA maxTicketsPerCustomer (incentivo de indicação).
 */
export async function enterRaffleFree(
  raffleId: string,
  customerId: string,
  numbers: number[],
  referrerCustomerId?: string | null,
): Promise<{
  entries: { id: string; number: number }[];
  raffleName: string;
  referralAwarded?: { referrerName: string; referrerPhone: string; number: number };
}> {
  return prisma.$transaction(async (tx) => {
    const { raffleName, ticketPriceCents } = await validatePurchase(
      raffleId,
      customerId,
      numbers,
      tx,
    );
    if (ticketPriceCents > 0) {
      throw new BusinessError(
        "Este sorteio é pago — use o fluxo de compra com PIX.",
      );
    }

    const created = await Promise.all(
      numbers.map((number) =>
        tx.raffleEntry.create({
          data: {
            raffleId,
            customerId,
            number,
            confirmed: true,
          },
        }),
      ),
    );

    // Bônus de indicação (se aplicável) — regra compartilhada com a rifa paga.
    const referralAwarded = referrerCustomerId
      ? await awardReferralBonus(tx, raffleId, referrerCustomerId, customerId)
      : undefined;

    return {
      entries: created.map((e) => ({ id: e.id, number: e.number })),
      raffleName,
      referralAwarded,
    };
  });
}

/**
 * Chamada pelo webhook quando o OnlinePayment de uma "cesta" de números
 * confirma. Marca todas as entries vinculadas como confirmed=true e dispara
 * WhatsApp com a lista de números.
 */
export async function confirmRaffleEntriesFromPayment(paymentId: string) {
  const payment = await prisma.onlinePayment.findUnique({
    where: { id: paymentId },
    include: {
      raffleEntries: {
        include: {
          customer: { select: { id: true, name: true, phone: true } },
          raffle: {
            select: {
              id: true,
              name: true,
              prizes: {
                orderBy: { position: "asc" },
                select: { position: true, description: true },
              },
            },
          },
        },
      },
    },
  });
  if (!payment) return;
  const pending = payment.raffleEntries.filter((e) => !e.confirmed);
  if (pending.length === 0) return;

  // Confirma os números E, se houve indicação (rifa paga), dá o bônus ao indicador —
  // tudo na MESMA transação. Bônus só agora, quando o pagamento confirmou (regra do Bruno).
  const referral = await prisma.$transaction(async (tx) => {
    await tx.raffleEntry.updateMany({
      where: { onlinePaymentId: payment.id, confirmed: false },
      data: { confirmed: true },
    });
    if (payment.raffleReferrerCustomerId && payment.raffleId) {
      return awardReferralBonus(tx, payment.raffleId, payment.raffleReferrerCustomerId, payment.customerId);
    }
    return undefined;
  });

  const first = pending[0];
  const customer = first.customer;
  const raffle = first.raffle;
  const numbers = pending
    .map((e) => e.number)
    .sort((a, b) => a - b)
    .join(", ");
  const prizesText = raffle.prizes
    .map((p) => `  ${p.position}º — ${p.description}`)
    .join("\n");
  const message = `🎟️ *Você está no sorteio!*\n\nSorteio: *${raffle.name}*\n\nPrêmios:\n${prizesText}\n\nSeus números da sorte: *${numbers}*\n\nVer comprovante: https://casaroxa.com.br/sorteio/${raffle.id}/comprovante/${payment.id}\n\nBoa sorte! 🍀`;
  sendText({
    phone: customer.phone,
    message,
    event: "RAFFLE_WIN",
    bypassToggles: true,
    customerId: customer.id,
  }).catch((e) =>
    console.error("[confirmRaffleEntriesFromPayment] whatsapp:", e),
  );

  // Avisa o indicador do número-bônus (best-effort).
  if (referral) {
    sendText({
      phone: referral.referrerPhone,
      message: `🎁 *Você ganhou um número na indicação!*\n\nUm amigo comprou número(s) no sorteio *${raffle.name}* pela sua indicação. Você ganhou o número da sorte *${referral.number}*! 🍀`,
      event: "RAFFLE_WIN",
      bypassToggles: true,
      customerId: payment.raffleReferrerCustomerId ?? undefined,
    }).catch((e) => console.error("[confirmRaffleEntriesFromPayment] referral whatsapp:", e));
  }
}

/**
 * Comprovante público — agrega dados pra renderizar a página pública.
 * Retorna null se paymentId não existe, não é de rifa, ou se a rifa
 * do path não bate com a do payment (link adulterado).
 */
export async function getRaffleComprovante(
  raffleId: string,
  paymentId: string,
) {
  const payment = await prisma.onlinePayment.findUnique({
    where: { id: paymentId },
    select: {
      id: true,
      status: true,
      value: true,
      asaasPaymentId: true,
      createdAt: true,
      paidAt: true,
      raffleId: true,
      raffleEntries: {
        select: { number: true, confirmed: true },
        orderBy: { number: "asc" },
      },
      customer: { select: { name: true, phone: true } },
      raffle: {
        select: {
          id: true,
          name: true,
          status: true,
          drawAt: true,
          drawnAt: true,
          totalNumbers: true,
          ticketPriceCents: true,
          prizes: {
            orderBy: { position: "asc" },
            select: {
              id: true,
              position: true,
              description: true,
              drawnAt: true,
              winnerEntry: {
                select: {
                  number: true,
                  customer: { select: { name: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!payment) return null;
  if (!payment.raffleId || payment.raffleId !== raffleId) return null;
  if (!payment.raffle) return null;
  return payment;
}

/**
 * Pagamento expirou/cancelou — libera os números pendentes.
 */
export async function releasePendingRaffleEntries(paymentId: string) {
  await prisma.raffleEntry.deleteMany({
    where: { onlinePaymentId: paymentId, confirmed: false },
  });
}

// ---------- Sortear ----------

export type DrawPrizeResult = {
  prizeId: string;
  prizePosition: number;
  prizeDescription: string;
  winnerEntryId: string;
  winnerNumber: number;
  customerName: string;
  customerPhone: string;
  /** true se este foi o último prêmio (raffle agora é DRAWN) */
  isFinalPrize: boolean;
  /** Apuração auditável (LOTERIA_FEDERAL): dados públicos usados, pra exibir/registrar. */
  federalContest?: string | null;
  federalPrize?: string | null;
  /** Candidato base (dígitos crus do prêmio) antes da regra do próximo vendido. */
  baseCandidate?: number;
};

/**
 * Sorteia o próximo prêmio (maior position ainda não sorteada — vai do
 * "secundário" pro "principal" pra dar suspense). Cliente que já ganhou
 * outro prêmio fica fora do sorteio.
 *
 * Quando todos os prêmios são sorteados, marca Raffle.status=DRAWN.
 */
export async function drawNextPrize(
  raffleId: string,
  drawnByUserId: string,
): Promise<DrawPrizeResult> {
  const result = await prisma.$transaction(async (tx) => {
    const raffle = await tx.raffle.findUnique({
      where: { id: raffleId },
      include: {
        _count: { select: { entries: { where: { confirmed: true } } } },
        prizes: { orderBy: { position: "asc" } },
      },
    });
    if (!raffle) throw new BusinessError("Sorteio não encontrado.");
    if (raffle.status === "DRAWN") {
      throw new BusinessError("Todos os prêmios já foram sorteados.");
    }
    if (raffle.status === "CANCELLED") {
      throw new BusinessError("Sorteio cancelado — não pode sortear.");
    }
    if (raffle._count.entries === 0) {
      throw new BusinessError(
        "Nenhum inscrito confirmado ainda. Não dá pra sortear vazio.",
      );
    }

    // Sorteia do maior position pro menor (último a sortear = 1º lugar)
    const pendingPrizes = raffle.prizes
      .filter((p) => !p.winnerEntryId)
      .sort((a, b) => b.position - a.position);
    if (pendingPrizes.length === 0) {
      throw new BusinessError("Todos os prêmios já foram sorteados.");
    }
    const nextPrize = pendingPrizes[0];

    // IDs de entries que já ganharam (não pode repetir vencedor)
    const alreadyWonIds = raffle.prizes
      .filter((p) => p.winnerEntryId)
      .map((p) => p.winnerEntryId as string);

    const eligibleEntries = await tx.raffleEntry.findMany({
      where: {
        raffleId,
        confirmed: true,
        id: { notIn: alreadyWonIds },
      },
      orderBy: { number: "asc" },
      include: { customer: { select: { id: true, name: true, phone: true } } },
    });
    if (eligibleEntries.length === 0) {
      throw new BusinessError(
        "Não há mais inscritos elegíveis (todos já ganharam algum prêmio).",
      );
    }
    const winnerIdx = Math.floor(Math.random() * eligibleEntries.length);
    const winnerEntry = eligibleEntries[winnerIdx];

    const now = new Date();
    await tx.rafflePrize.update({
      where: { id: nextPrize.id },
      data: { winnerEntryId: winnerEntry.id, drawnAt: now },
    });

    const isFinal = pendingPrizes.length === 1;
    if (isFinal) {
      await tx.raffle.update({
        where: { id: raffleId },
        data: {
          status: "DRAWN",
          drawnAt: now,
          drawnById: drawnByUserId,
        },
      });
    }

    return {
      prizeId: nextPrize.id,
      prizePosition: nextPrize.position,
      prizeDescription: nextPrize.description,
      winnerEntryId: winnerEntry.id,
      winnerNumber: winnerEntry.number,
      customerName: winnerEntry.customer.name,
      customerPhone: winnerEntry.customer.phone,
      raffleName: raffle.name,
      isFinalPrize: isFinal,
    };
  });

  const positionLabel =
    result.prizePosition === 1
      ? "1º lugar"
      : `${result.prizePosition}º lugar`;
  const message = `🎉 *Parabéns, ${result.customerName}!*\n\nVocê ganhou o *${positionLabel}* do sorteio *${result.raffleName}* da Casa Roxa!\n\n🎁 Prêmio: ${result.prizeDescription}\nNúmero sorteado: *${result.winnerNumber}*\n\nEm breve entraremos em contato pra combinar a entrega.`;

  sendText({
    phone: result.customerPhone,
    message,
    event: "RAFFLE_WIN",
    bypassToggles: true,
    customerId: undefined,
  }).catch((e) => console.error("[drawNextPrize] whatsapp:", e));

  return {
    prizeId: result.prizeId,
    prizePosition: result.prizePosition,
    prizeDescription: result.prizeDescription,
    winnerEntryId: result.winnerEntryId,
    winnerNumber: result.winnerNumber,
    customerName: result.customerName,
    customerPhone: result.customerPhone,
    isFinalPrize: result.isFinalPrize,
  };
}

/**
 * RIFA PAGA (feat/rifa-paga) — sorteia o próximo prêmio de forma AUDITÁVEL pela Loteria
 * Federal (modelo A: 1º lugar ← 1º prêmio, 2º lugar ← 2º prêmio, …). O admin informa o
 * concurso e o bilhete do prêmio da Federal correspondente ao lugar sendo sorteado; o
 * vencedor é derivado por `drawWinningNumber` (função pura) — o servidor NÃO escolhe ninguém.
 *
 * Regra "1 cliente = 1 prêmio": entries de clientes que já ganharam ficam fora do pool
 * elegível, então a regra circular (próximo número vendido acima) pula esses clientes.
 * Só para rifas com `drawMethod = LOTERIA_FEDERAL`. Suspense: do maior position pro menor.
 */
export async function drawNextPrizeAuditable(
  raffleId: string,
  drawnByUserId: string,
  input: { federalContest: string; federalPrize: string },
): Promise<DrawPrizeResult & { raffleName?: string }> {
  const federalContest = (input.federalContest ?? "").trim();
  if (!federalContest) {
    throw new BusinessError("Informe o concurso da Loteria Federal.");
  }

  const result = await prisma.$transaction(async (tx) => {
    const raffle = await tx.raffle.findUnique({
      where: { id: raffleId },
      include: {
        _count: { select: { entries: { where: { confirmed: true } } } },
        prizes: { orderBy: { position: "asc" } },
      },
    });
    if (!raffle) throw new BusinessError("Sorteio não encontrado.");
    if (raffle.drawMethod !== "LOTERIA_FEDERAL") {
      throw new BusinessError("Este sorteio não está configurado para apuração pela Loteria Federal.");
    }
    if (raffle.status === "DRAWN") throw new BusinessError("Todos os prêmios já foram sorteados.");
    if (raffle.status === "CANCELLED") throw new BusinessError("Sorteio cancelado — não pode sortear.");
    if (raffle._count.entries === 0) {
      throw new BusinessError("Nenhum inscrito confirmado ainda. Não dá pra sortear vazio.");
    }

    // Próximo prêmio: maior position ainda não sorteada (último a sair = 1º lugar).
    const pendingPrizes = raffle.prizes
      .filter((p) => !p.winnerEntryId)
      .sort((a, b) => b.position - a.position);
    if (pendingPrizes.length === 0) throw new BusinessError("Todos os prêmios já foram sorteados.");
    const nextPrize = pendingPrizes[0];

    // Clientes que já ganharam algum prêmio (1 cliente = 1 prêmio) ficam fora do pool.
    const wonEntryIds = raffle.prizes
      .filter((p) => p.winnerEntryId)
      .map((p) => p.winnerEntryId as string);
    const wonEntries = wonEntryIds.length
      ? await tx.raffleEntry.findMany({ where: { id: { in: wonEntryIds } }, select: { customerId: true } })
      : [];
    const wonCustomerIds = Array.from(new Set(wonEntries.map((e) => e.customerId)));

    const eligible = await tx.raffleEntry.findMany({
      where: {
        raffleId,
        confirmed: true,
        ...(wonCustomerIds.length ? { customerId: { notIn: wonCustomerIds } } : {}),
      },
      orderBy: { number: "asc" },
      include: { customer: { select: { id: true, name: true, phone: true } } },
    });
    if (eligible.length === 0) {
      throw new BusinessError("Não há mais inscritos elegíveis (todos já ganharam algum prêmio).");
    }

    // Apuração pura pela Loteria Federal sobre o pool elegível.
    let draw: { baseCandidate: number; winningNumber: number };
    try {
      draw = drawWinningNumber({
        firstPrize: input.federalPrize,
        digits: raffle.drawDigits,
        totalNumbers: raffle.totalNumbers,
        soldNumbers: eligible.map((e) => e.number),
      });
    } catch (e) {
      if (e instanceof RaffleDrawError) throw new BusinessError(e.message);
      throw e;
    }
    const winnerEntry = eligible.find((e) => e.number === draw.winningNumber);
    if (!winnerEntry) {
      // Inalcançável (winningNumber vem do próprio pool elegível), mas fail-closed.
      throw new BusinessError("Falha ao localizar a entry vencedora — confira o resultado da Federal.");
    }

    const now = new Date();
    await tx.rafflePrize.update({
      where: { id: nextPrize.id },
      data: {
        winnerEntryId: winnerEntry.id,
        winningNumber: draw.winningNumber,
        federalPrize: input.federalPrize.trim(),
        drawnAt: now,
      },
    });

    const isFinal = pendingPrizes.length === 1;
    await tx.raffle.update({
      where: { id: raffleId },
      data: {
        federalContest,
        ...(nextPrize.position === 1 ? { federalFirstPrize: input.federalPrize.trim() } : {}),
        ...(isFinal ? { status: "DRAWN" as RaffleStatus, drawnAt: now, drawnById: drawnByUserId } : {}),
      },
    });

    return {
      prizeId: nextPrize.id,
      prizePosition: nextPrize.position,
      prizeDescription: nextPrize.description,
      winnerEntryId: winnerEntry.id,
      winnerNumber: winnerEntry.number,
      customerName: winnerEntry.customer.name,
      customerPhone: winnerEntry.customer.phone,
      raffleName: raffle.name,
      isFinalPrize: isFinal,
      federalContest,
      federalPrize: input.federalPrize.trim(),
      baseCandidate: draw.baseCandidate,
    };
  });

  const positionLabel = result.prizePosition === 1 ? "1º lugar" : `${result.prizePosition}º lugar`;
  const message = `🎉 *Parabéns, ${result.customerName}!*\n\nVocê ganhou o *${positionLabel}* do sorteio *${result.raffleName}* da Casa Roxa!\n\n🎁 Prêmio: ${result.prizeDescription}\nNúmero sorteado: *${result.winnerNumber}*\n\nApuração pela Loteria Federal (concurso ${result.federalContest}, 1º prêmio ${result.federalPrize}) — conferível por qualquer um. Em breve entramos em contato pra combinar a entrega.`;
  sendText({
    phone: result.customerPhone,
    message,
    event: "RAFFLE_WIN",
    bypassToggles: true,
    customerId: undefined,
  }).catch((e) => console.error("[drawNextPrizeAuditable] whatsapp:", e));

  return result;
}

// ---------- Campanhas (RIFA PAGA / feat/rifa-paga) ----------

export async function listRaffleCampaigns() {
  return prisma.raffleCampaign.findMany({
    orderBy: { closesAt: "desc" },
    include: { _count: { select: { raffles: true } } },
  });
}

export async function getRaffleCampaign(id: string) {
  return prisma.raffleCampaign.findUnique({
    where: { id },
    include: {
      raffles: {
        orderBy: { closesAt: "asc" },
        include: {
          _count: { select: { entries: { where: { confirmed: true } }, prizes: true } },
        },
      },
    },
  });
}

/** Página pública da campanha: só rifas expostas (OPEN/CLOSED/DRAWN). */
export async function getRaffleCampaignBySlugPublic(slug: string) {
  return prisma.raffleCampaign.findUnique({
    where: { slug },
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      imageUrl: true,
      opensAt: true,
      closesAt: true,
      status: true,
      raffles: {
        where: { status: { in: [RaffleStatus.OPEN, RaffleStatus.CLOSED, RaffleStatus.DRAWN] } },
        orderBy: { closesAt: "asc" },
        select: {
          id: true,
          name: true,
          imageUrl: true,
          status: true,
          closesAt: true,
          drawAt: true,
          ticketPriceCents: true,
          totalNumbers: true,
          _count: { select: { entries: { where: { confirmed: true } } } },
          prizes: {
            orderBy: { position: "asc" },
            select: { position: true, description: true, imageUrl: true },
          },
        },
      },
    },
  });
}

function isSlugConflict(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

export async function createRaffleCampaign(input: RaffleCampaignFormData) {
  try {
    return await prisma.raffleCampaign.create({
      data: {
        name: input.name,
        slug: input.slug,
        description: input.description,
        imageUrl: input.imageUrl,
        opensAt: input.opensAt,
        closesAt: input.closesAt,
        status: input.status,
      },
    });
  } catch (e) {
    if (isSlugConflict(e)) throw new BusinessError("Já existe uma campanha com esse link (slug). Escolha outro.");
    throw e;
  }
}

export async function updateRaffleCampaign(id: string, input: RaffleCampaignFormData) {
  const cur = await prisma.raffleCampaign.findUnique({ where: { id }, select: { id: true } });
  if (!cur) throw new BusinessError("Campanha não encontrada.");
  try {
    return await prisma.raffleCampaign.update({
      where: { id },
      data: {
        name: input.name,
        slug: input.slug,
        description: input.description,
        imageUrl: input.imageUrl,
        opensAt: input.opensAt,
        closesAt: input.closesAt,
        status: input.status,
      },
    });
  } catch (e) {
    if (isSlugConflict(e)) throw new BusinessError("Já existe uma campanha com esse link (slug). Escolha outro.");
    throw e;
  }
}

export async function setRaffleCampaignStatus(id: string, status: RaffleCampaignStatus) {
  const cur = await prisma.raffleCampaign.findUnique({ where: { id }, select: { id: true } });
  if (!cur) throw new BusinessError("Campanha não encontrada.");
  return prisma.raffleCampaign.update({ where: { id }, data: { status } });
}

/** Excluir campanha: as rifas vinculadas ficam AVULSAS (FK SET NULL), não são apagadas. */
export async function deleteRaffleCampaign(id: string) {
  const cur = await prisma.raffleCampaign.findUnique({ where: { id }, select: { id: true } });
  if (!cur) throw new BusinessError("Campanha não encontrada.");
  await prisma.raffleCampaign.delete({ where: { id } });
}

/** RIFA PAGA: opções pros selects do form de rifa (campanhas + produtos do catálogo). */
export async function listRaffleFormOptions() {
  const [campaigns, products] = await Promise.all([
    prisma.raffleCampaign.findMany({
      where: { status: { in: ["DRAFT", "OPEN"] } },
      orderBy: { closesAt: "desc" },
      select: { id: true, name: true },
    }),
    prisma.product.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, imageUrl: true },
    }),
  ]);
  return { campaigns, products };
}
