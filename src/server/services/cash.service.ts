import { Prisma, CashSessionStatus, CashMovementType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { toDecimal, sumDecimal, roundMoney } from "@/lib/decimal";
import { BusinessError } from "@/server/auth-helpers";
import type {
  CashOpenData,
  CashMovementData,
  CashCloseData,
} from "@/schemas/cash.schema";

type Client = Prisma.TransactionClient | typeof prisma;

/**
 * Vendas em dinheiro (pagamentos DINHEIRO de vendas concluídas) recebidas na
 * janela [from, to). `to` nulo = até agora. É o que fisicamente entrou na
 * gaveta durante o expediente do caixa.
 */
export async function computeCashSales(
  client: Client,
  from: Date,
  to: Date | null,
) {
  const agg = await client.salePayment.aggregate({
    _sum: { amount: true },
    where: {
      method: "DINHEIRO",
      createdAt: { gte: from, ...(to ? { lt: to } : {}) },
      sale: { status: "CONCLUIDA" },
    },
  });
  return toDecimal(agg._sum.amount ?? 0);
}

function sumByType(
  movements: { type: CashMovementType; amount: Prisma.Decimal }[],
  type: CashMovementType,
) {
  return sumDecimal(
    movements.filter((m) => m.type === type).map((m) => m.amount),
  );
}

// ---------- Visão do caixa aberto (números prontos pro client) ----------

export async function getOpenSessionView() {
  const session = await prisma.cashSession.findFirst({
    where: { status: CashSessionStatus.ABERTA },
    orderBy: { openedAt: "desc" },
    include: {
      openedBy: { select: { name: true } },
      movements: {
        orderBy: { createdAt: "desc" },
        include: { createdBy: { select: { name: true } } },
      },
    },
  });
  if (!session) return null;

  const cashSales = await computeCashSales(prisma, session.openedAt, null);
  const suprimentos = sumByType(session.movements, CashMovementType.SUPRIMENTO);
  const sangrias = sumByType(session.movements, CashMovementType.SANGRIA);
  const expected = roundMoney(
    toDecimal(session.openingFloat)
      .plus(cashSales)
      .plus(suprimentos)
      .minus(sangrias),
  );

  return {
    id: session.id,
    openedAt: session.openedAt,
    openedByName: session.openedBy.name,
    openingFloat: Number(roundMoney(session.openingFloat)),
    cashSales: Number(roundMoney(cashSales)),
    suprimentos: Number(roundMoney(suprimentos)),
    sangrias: Number(roundMoney(sangrias)),
    expectedCash: Number(expected),
    notes: session.notes,
    movements: session.movements.map((m) => ({
      id: m.id,
      type: m.type,
      amount: Number(roundMoney(m.amount)),
      reason: m.reason,
      createdAt: m.createdAt,
      byName: m.createdBy?.name ?? null,
    })),
  };
}

// ---------- Histórico de caixas fechados ----------

export async function listClosedSessionsView(limit = 30) {
  const sessions = await prisma.cashSession.findMany({
    where: { status: CashSessionStatus.FECHADA },
    orderBy: { closedAt: "desc" },
    take: limit,
    include: {
      openedBy: { select: { name: true } },
      closedBy: { select: { name: true } },
      _count: { select: { movements: true } },
    },
  });
  return sessions.map((s) => ({
    id: s.id,
    openedAt: s.openedAt,
    closedAt: s.closedAt,
    openedByName: s.openedBy.name,
    closedByName: s.closedBy?.name ?? null,
    openingFloat: Number(roundMoney(s.openingFloat)),
    cashSales: s.cashSales === null ? null : Number(roundMoney(s.cashSales)),
    expectedCash:
      s.expectedCash === null ? null : Number(roundMoney(s.expectedCash)),
    countedCash:
      s.countedCash === null ? null : Number(roundMoney(s.countedCash)),
    difference: s.difference === null ? null : Number(roundMoney(s.difference)),
    movementCount: s._count.movements,
  }));
}

// ---------- Abrir ----------

export async function openSession(data: CashOpenData, userId: string) {
  // Fast-path amigável: se já houver caixa aberto, avisa sem tentar inserir.
  const existing = await prisma.cashSession.findFirst({
    where: { status: CashSessionStatus.ABERTA },
    select: { id: true },
  });
  if (existing) {
    throw new BusinessError(
      "Já existe um caixa aberto. Feche o atual antes de abrir outro.",
    );
  }
  // Garantia real (DATA-004): índice único parcial WHERE status='ABERTA'.
  // Sob corrida, dois inserts simultâneos → o perdedor recebe P2002.
  try {
    return await prisma.cashSession.create({
      data: {
        openingFloat: roundMoney(data.openingFloat).toString(),
        notes: data.notes,
        openedById: userId,
        status: CashSessionStatus.ABERTA,
      },
      select: { id: true },
    });
  } catch (e) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2002"
    ) {
      throw new BusinessError(
        "Já existe um caixa aberto. Feche o atual antes de abrir outro.",
      );
    }
    throw e;
  }
}

// ---------- Sangria / Suprimento ----------

export async function addMovement(
  sessionId: string,
  data: CashMovementData,
  userId: string,
) {
  const session = await prisma.cashSession.findUnique({
    where: { id: sessionId },
    select: { id: true, status: true },
  });
  if (!session) throw new BusinessError("Caixa não encontrado.");
  if (session.status !== CashSessionStatus.ABERTA) {
    throw new BusinessError("Este caixa já foi fechado.");
  }
  return prisma.cashMovement.create({
    data: {
      sessionId,
      type: data.type as CashMovementType,
      amount: roundMoney(data.amount).toString(),
      reason: data.reason,
      createdById: userId,
    },
    select: { id: true },
  });
}

// ---------- Fechar (calcula esperado × contado) ----------

export async function closeSession(
  id: string,
  data: CashCloseData,
  userId: string,
) {
  return prisma.$transaction(async (tx) => {
    const session = await tx.cashSession.findUnique({
      where: { id },
      include: { movements: { select: { type: true, amount: true } } },
    });
    if (!session) throw new BusinessError("Caixa não encontrado.");
    if (session.status !== CashSessionStatus.ABERTA) {
      throw new BusinessError("Este caixa já foi fechado.");
    }

    const now = new Date();
    const cashSales = await computeCashSales(tx, session.openedAt, now);
    const suprimentos = sumByType(
      session.movements,
      CashMovementType.SUPRIMENTO,
    );
    const sangrias = sumByType(session.movements, CashMovementType.SANGRIA);
    const expected = roundMoney(
      toDecimal(session.openingFloat)
        .plus(cashSales)
        .plus(suprimentos)
        .minus(sangrias),
    );
    const counted = roundMoney(data.countedCash);
    const difference = roundMoney(counted.minus(expected));

    // DATA-010A: claim atômico ABERTA→FECHADA. Só a primeira operação vence
    // (count===1) e persiste a conferência; uma segunda concorrente recebe
    // count===0 e é rejeitada — NUNCA sobrescreve valor/operador/timestamps
    // (proíbe last-writer-wins / lost update).
    const claim = await tx.cashSession.updateMany({
      where: { id, status: CashSessionStatus.ABERTA },
      data: {
        status: CashSessionStatus.FECHADA,
        closedAt: now,
        closedById: userId,
        cashSales: roundMoney(cashSales).toString(),
        expectedCash: expected.toString(),
        countedCash: counted.toString(),
        difference: difference.toString(),
        notes: data.notes ?? session.notes,
      },
    });
    if (claim.count === 0) {
      throw new BusinessError("Este caixa já foi fechado.");
    }

    return {
      openingFloat: Number(roundMoney(session.openingFloat)),
      cashSales: Number(roundMoney(cashSales)),
      suprimentos: Number(roundMoney(suprimentos)),
      sangrias: Number(roundMoney(sangrias)),
      expectedCash: Number(expected),
      countedCash: Number(counted),
      difference: Number(difference),
    };
  });
}
