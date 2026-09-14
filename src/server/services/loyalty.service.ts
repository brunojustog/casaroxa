/**
 * Cartão fidelidade da Casa Roxa.
 *
 * Regra:
 *   - 1 ponto por R$ 1 gasto em vendas CONCLUIDAS com customerId definido.
 *     Base de cálculo: totalRevenue - couponDiscount (líquido de cupom).
 *   - A cada 100 pontos acumulados, sistema gera automaticamente um
 *     CUPOM FIXED de R$ 10 com código FID_<8chars> válido por 30 dias,
 *     e debita 100 pontos via REDEEM.
 *   - Pontos não expiram.
 *
 * O fluxo de earn é disparado por `applyEarnForSale` chamado dentro da
 * transação de concludeSale (sales.service). Reentrante: detecta venda já
 * processada (verificando LoyaltyTransaction com saleId) e ignora.
 */
import { LoyaltyTransactionType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BusinessError } from "@/server/auth-helpers";

const POINTS_PER_REAL = 1;
const REDEEM_THRESHOLD = 100;
const REDEEM_VALUE_REAIS = 10;
// Regra do cupom de fidelidade (2026-09): validade 15 dias.
// (Mínimo de compra R$ 60 e "1 cupom ativo por cliente" ficaram pra um GO
// próprio — ambos mexem em comportamento auditado do cupom.)
const REDEEM_VALIDITY_DAYS = 15;

function generateLoyaltyCouponCode(): string {
  const rand = Math.random().toString(36).slice(2, 10).toUpperCase();
  return `FID_${rand}`;
}

/**
 * Aplica EARN pra uma venda concluída — somente se houver customerId,
 * a venda ainda não foi creditada e o líquido for > 0.
 *
 * Retorna { earned, balance, redeemedCoupon? } para o caller.
 */
export async function applyEarnForSale(
  tx: Prisma.TransactionClient,
  saleId: string,
): Promise<{
  earned: number;
  balance: number;
  redeemedCouponCode: string | null;
  /// OPS/EXT-02: id da última LoyaltyTransaction REDEEM criada (chave da intenção de notificação).
  redeemedTransactionId: string | null;
} | null> {
  const sale = await tx.sale.findUnique({
    where: { id: saleId },
    select: {
      id: true,
      customerId: true,
      totalRevenue: true,
      couponDiscount: true,
    },
  });
  if (!sale || !sale.customerId) return null;

  // Fast-path de idempotência (retry sequencial já creditado) — no-op.
  const existing = await tx.loyaltyTransaction.findFirst({
    where: { saleId: sale.id, type: LoyaltyTransactionType.EARN },
    select: { id: true },
  });
  if (existing) return null;

  const liquido =
    Number(sale.totalRevenue) - Number(sale.couponDiscount);
  if (liquido <= 0) return null;

  const earned = Math.floor(liquido) * POINTS_PER_REAL;
  if (earned <= 0) return null;

  // DATA-009: GATE atômico do invariant "1 EARN por Sale". Sob corrida, o
  // fast-path acima não basta (READ COMMITTED). Tentamos inserir o EARN com
  // ON CONFLICT DO NOTHING (via createMany skipDuplicates) — o índice único
  // parcial `ux_loyalty_earn_one_per_sale` serializa: exatamente um caller
  // insere (count=1); os demais recebem count=0 SEM erro (não envenena a
  // transação chamadora, ao contrário de create→catch P2002). `balanceAfter`
  // provisório: corrigido abaixo só pelo vencedor, depois do increment.
  const insert = await tx.loyaltyTransaction.createMany({
    data: [
      {
        customerId: sale.customerId,
        type: LoyaltyTransactionType.EARN,
        points: earned,
        balanceAfter: 0,
        saleId: sale.id,
      },
    ],
    skipDuplicates: true,
  });
  if (insert.count === 0) {
    // Outro caller venceu a corrida → no-op idempotente. Confirma que o EARN
    // realmente existe (senão é estado inesperado, não engolir silenciosamente).
    const now = await tx.loyaltyTransaction.findFirst({
      where: { saleId: sale.id, type: LoyaltyTransactionType.EARN },
      select: { id: true },
    });
    if (!now) {
      throw new BusinessError(
        "DATA-009: EARN não inserido por conflito, mas nenhum EARN existe para a venda — estado inconsistente.",
      );
    }
    return null;
  }

  // Vencedor do gate: credita o saldo (increment atômico) e corrige o
  // balanceAfter do EARN recém-criado com o saldo pós-crédito.
  const customer = await tx.customer.update({
    where: { id: sale.customerId },
    data: { loyaltyPoints: { increment: earned } },
    select: { id: true, loyaltyPoints: true },
  });
  await tx.loyaltyTransaction.updateMany({
    where: { saleId: sale.id, type: LoyaltyTransactionType.EARN },
    data: { balanceAfter: customer.loyaltyPoints },
  });

  // Resgate automático: bateu o limiar? Cria cupom + REDEEM.
  // Loop pra cobrir caso de venda muito grande que cruze múltiplos limiares.
  // Regra do cupom (2026-09): validade 15 dias.
  let balance = customer.loyaltyPoints;
  let lastRedeemedCode: string | null = null;
  let lastRedeemedTxId: string | null = null;
  while (balance >= REDEEM_THRESHOLD) {
    const code = generateLoyaltyCouponCode();
    const validUntil = new Date(
      Date.now() + REDEEM_VALIDITY_DAYS * 24 * 60 * 60 * 1000,
    );
    const coupon = await tx.coupon.create({
      data: {
        code,
        description: `Resgate fidelidade — cliente ${customer.id}`,
        type: "FIXED",
        value: REDEEM_VALUE_REAIS,
        maxUses: 1,
        validUntil,
        active: true,
      },
    });
    const updated = await tx.customer.update({
      where: { id: customer.id },
      data: { loyaltyPoints: { decrement: REDEEM_THRESHOLD } },
      select: { loyaltyPoints: true },
    });
    const redeemTx = await tx.loyaltyTransaction.create({
      data: {
        customerId: customer.id,
        type: LoyaltyTransactionType.REDEEM,
        points: REDEEM_THRESHOLD,
        balanceAfter: updated.loyaltyPoints,
        couponId: coupon.id,
        // DATA-019: vínculo determinístico REDEEM→Sale que provocou o auto-redeem.
        // Prospectivo (REDEEMs históricos têm saleId NULL; não são revertidos — sem backfill).
        saleId: sale.id,
        notes: `Cupom ${code} gerado — válido até ${validUntil.toISOString().slice(0, 10)}`,
      },
      select: { id: true },
    });
    balance = updated.loyaltyPoints;
    lastRedeemedCode = code;
    lastRedeemedTxId = redeemTx.id;
  }

  return {
    earned,
    balance,
    redeemedCouponCode: lastRedeemedCode,
    redeemedTransactionId: lastRedeemedTxId,
  };
}

/**
 * DATA-019 (Regra D) — estorno contábil da fidelidade ao cancelar uma Sale CONCLUIDA.
 * Chamado DENTRO da transação de `cancelSale` (só o vencedor do claim DATA-010A).
 *
 * Política:
 *   - EARN da Sale → REVERSAL(EARN) de `-earn.points` SEMPRE (saldo pode ficar negativo).
 *   - Cada REDEEM (auto-redeem) da Sale cujo cupom NÃO foi usado → invalida o cupom
 *     (active=false, preservado p/ auditoria) + REVERSAL(REDEEM) de `+100`.
 *   - REDEEM cujo cupom JÁ foi usado → NÃO reverte (benefício consumido preservado);
 *     o saldo naturalmente fica menor/negativo.
 *   - Idempotente por DB: UNIQUE(reversesTransactionId) + createMany skipDuplicates →
 *     retry de cancelamento não cria 2ª reversão. EARN/REDEEM originais NUNCA são alterados.
 *
 * Retorna null quando não há EARN (Sale sem customer / líquido<=0 / não concluída).
 */
export async function reverseLoyaltyForCancelledSale(
  tx: Prisma.TransactionClient,
  saleId: string,
): Promise<{
  earnReversed: number;
  redeemsReversed: number;
  couponsInvalidated: string[];
  balanceAfter: number;
  reversalEarnTxId: string;
} | null> {
  const earn = await tx.loyaltyTransaction.findFirst({
    where: { saleId, type: LoyaltyTransactionType.EARN },
    select: { id: true, customerId: true, points: true },
  });
  if (!earn) return null; // sem fidelidade a reverter

  // Cria (idempotente) uma REVERSAL apontando `reversesId`; aplica `delta` ao saldo só
  // se a REVERSAL foi realmente criada agora (skipDuplicates count===1). Corrige balanceAfter.
  async function applyReversal(reversesId: string, points: number, delta: number, notes: string): Promise<string> {
    const ins = await tx.loyaltyTransaction.createMany({
      data: [{
        customerId: earn!.customerId,
        type: LoyaltyTransactionType.REVERSAL,
        points,
        balanceAfter: 0,
        saleId,
        reversesTransactionId: reversesId,
        notes,
      }],
      skipDuplicates: true,
    });
    let balance: number | null = null;
    if (ins.count === 1) {
      const c = await tx.customer.update({
        where: { id: earn!.customerId },
        data: { loyaltyPoints: { increment: delta } },
        select: { loyaltyPoints: true },
      });
      balance = c.loyaltyPoints;
      await tx.loyaltyTransaction.updateMany({
        where: { reversesTransactionId: reversesId, type: LoyaltyTransactionType.REVERSAL },
        data: { balanceAfter: balance },
      });
    }
    const row = await tx.loyaltyTransaction.findFirstOrThrow({
      where: { reversesTransactionId: reversesId, type: LoyaltyTransactionType.REVERSAL },
      select: { id: true },
    });
    return row.id;
  }

  // 1) REDEEMs da Sale (auto-redeems). Cupom NÃO usado → invalida + reverte (+100). Usado → preserva.
  const redeems = await tx.loyaltyTransaction.findMany({
    where: { saleId, type: LoyaltyTransactionType.REDEEM },
    select: { id: true, points: true, couponId: true },
  });
  const couponsInvalidated: string[] = [];
  let redeemsReversed = 0;
  for (const r of redeems) {
    if (!r.couponId) continue;
    const coupon = await tx.coupon.findUnique({ where: { id: r.couponId }, select: { id: true, code: true, usedCount: true, active: true } });
    if (!coupon || coupon.usedCount > 0) continue; // usado (ou inexistente) → preserva, não reverte
    await applyReversal(r.id, r.points, r.points, `Estorno de resgate (venda cancelada) — cupom ${coupon.code} invalidado.`);
    // invalida o cupom (idempotente); preserva a linha p/ auditoria
    if (coupon.active) {
      await tx.coupon.update({ where: { id: coupon.id }, data: { active: false } });
    }
    couponsInvalidated.push(coupon.code);
    redeemsReversed += 1;
  }

  // 2) REVERSAL do EARN (sempre) — saldo pode ficar negativo (aprovado).
  const reversalEarnTxId = await applyReversal(earn.id, earn.points, -earn.points, "Estorno de pontos por cancelamento da venda.");

  const cust = await tx.customer.findUniqueOrThrow({ where: { id: earn.customerId }, select: { loyaltyPoints: true } });
  return {
    earnReversed: earn.points,
    redeemsReversed,
    couponsInvalidated,
    balanceAfter: cust.loyaltyPoints,
    reversalEarnTxId,
  };
}

// ---------- Histórico / consulta ----------

export async function listLoyaltyTransactions(
  customerId: string,
  limit = 50,
) {
  return prisma.loyaltyTransaction.findMany({
    where: { customerId },
    orderBy: { createdAt: "desc" },
    take: Math.min(limit, 200),
  });
}

export async function getLoyaltyStatus(customerId: string) {
  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: {
      id: true,
      name: true,
      loyaltyPoints: true,
    },
  });
  if (!customer) throw new BusinessError("Cliente não encontrado.");

  const lifetime = await prisma.loyaltyTransaction.aggregate({
    where: { customerId, type: LoyaltyTransactionType.EARN },
    _sum: { points: true },
  });
  const redeemed = await prisma.loyaltyTransaction.aggregate({
    where: { customerId, type: LoyaltyTransactionType.REDEEM },
    _sum: { points: true },
  });

  return {
    customerId: customer.id,
    customerName: customer.name,
    currentPoints: customer.loyaltyPoints,
    pointsToNextReward: Math.max(
      0,
      REDEEM_THRESHOLD - customer.loyaltyPoints,
    ),
    rewardThreshold: REDEEM_THRESHOLD,
    rewardValueReais: REDEEM_VALUE_REAIS,
    lifetimeEarned: Number(lifetime._sum.points ?? 0),
    lifetimeRedeemed: Number(redeemed._sum.points ?? 0),
  };
}

/** Ajuste manual (ADMIN) — soma ou subtrai pontos com nota. */
export async function adjustLoyaltyPoints(
  customerId: string,
  delta: number,
  notes: string,
  userId?: string,
): Promise<{ balance: number }> {
  if (!Number.isInteger(delta) || delta === 0) {
    throw new BusinessError("Ajuste precisa ser um inteiro diferente de zero.");
  }
  return prisma.$transaction(async (tx) => {
    const c = await tx.customer.findUnique({
      where: { id: customerId },
      select: { id: true, loyaltyPoints: true },
    });
    if (!c) throw new BusinessError("Cliente não encontrado.");
    const newBalance = c.loyaltyPoints + delta;
    if (newBalance < 0) {
      throw new BusinessError(
        `Ajuste deixaria saldo negativo (saldo atual: ${c.loyaltyPoints}).`,
      );
    }
    const updated = await tx.customer.update({
      where: { id: customerId },
      data: { loyaltyPoints: newBalance },
      select: { loyaltyPoints: true },
    });
    await tx.loyaltyTransaction.create({
      data: {
        customerId,
        type: LoyaltyTransactionType.ADJUST,
        points: Math.abs(delta),
        balanceAfter: updated.loyaltyPoints,
        notes: `${delta > 0 ? "+" : "-"}${Math.abs(delta)} (ajuste manual)${userId ? ` — userId ${userId}` : ""} · ${notes}`,
      },
    });
    return { balance: updated.loyaltyPoints };
  });
}

// Constantes pra UI
export const LOYALTY_RULE = {
  pointsPerReal: POINTS_PER_REAL,
  redeemThreshold: REDEEM_THRESHOLD,
  redeemValueReais: REDEEM_VALUE_REAIS,
  validityDays: REDEEM_VALIDITY_DAYS,
};
