/**
 * Campanhas (Sprint 5).
 *
 * Admin define mensagem + escolhe audiência fixa + opcionalmente cria
 * cupom pra atribuição. Disparo é manual (botão "Disparar agora") com
 * rate limit conservador pra não tomar ban do WhatsApp (10s entre msgs).
 *
 * Atribuição automática: quando o cliente usa o cupom da campanha no
 * checkout, ao concluir/pagar é criada uma CampaignOrderAttribution.
 */
import {
  CampaignAudienceKey,
  CampaignDeliveryStatus,
  CampaignStatus,
  Prisma,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BusinessError } from "@/server/auth-helpers";
import { randomUUID } from "node:crypto";
import { listCustomersForAudience } from "./audience.service";
import { sendText } from "./whatsapp.service";

const RATE_LIMIT_MS = 10_000; // 10s entre mensagens (não estourar wuzapi/WhatsApp)

/**
 * Bucket determinístico 0..99 a partir de uma string (djb2). Usado com um seed
 * fixo por campanha pra sortear treatment/holdout de forma reprodutível.
 */
function hashBucket(input: string): number {
  let h = 5381;
  for (let i = 0; i < input.length; i++) {
    h = ((h << 5) + h + input.charCodeAt(i)) >>> 0;
  }
  return h % 100;
}

/**
 * Braço do experimento pra um cliente, determinístico e reprodutível dado o seed.
 * holdoutPercent=0 → todo mundo TREATMENT. Exportado pra teste.
 */
export function campaignArm(
  customerId: string,
  seed: string,
  holdoutPercent: number,
): "TREATMENT" | "HOLDOUT" {
  return holdoutPercent > 0 &&
    hashBucket(`${customerId}:${seed}`) < holdoutPercent
    ? "HOLDOUT"
    : "TREATMENT";
}

// ---------- Listagem / leitura ----------

export async function listCampaigns(filters: { status?: CampaignStatus | "all" }) {
  const where: Prisma.CampaignWhereInput = {};
  if (filters.status && filters.status !== "all") where.status = filters.status;
  return prisma.campaign.findMany({
    where,
    orderBy: { createdAt: "desc" },
    include: {
      coupon: { select: { id: true, code: true } },
      _count: {
        select: {
          deliveries: true,
          attributions: true,
        },
      },
    },
  });
}

export async function getCampaignById(id: string) {
  return prisma.campaign.findUnique({
    where: { id },
    include: {
      coupon: { select: { id: true, code: true, value: true, type: true } },
      createdBy: { select: { id: true, name: true } },
      _count: {
        select: {
          deliveries: true,
          attributions: true,
        },
      },
    },
  });
}

export async function getCampaignWithDeliveries(id: string) {
  return prisma.campaign.findUnique({
    where: { id },
    include: {
      coupon: { select: { id: true, code: true, value: true, type: true } },
      createdBy: { select: { id: true, name: true } },
      deliveries: {
        include: {
          customer: { select: { id: true, name: true, phone: true } },
        },
        orderBy: { createdAt: "asc" },
      },
      attributions: {
        include: {
          sale: {
            select: {
              id: true,
              number: true,
              totalRevenue: true,
              couponDiscount: true,
              occurredAt: true,
              customerName: true,
            },
          },
        },
      },
    },
  });
}

// ---------- Criação / edição ----------

export async function createCampaign(
  input: {
    name: string;
    message: string;
    audienceKey: CampaignAudienceKey;
    couponCode?: string | null;
    couponType?: "PERCENT" | "FIXED";
    couponValue?: number;
    couponMaxUses?: number | null;
    couponValidDays?: number;
    holdoutPercent?: number;
  },
  userId: string,
) {
  return prisma.$transaction(async (tx) => {
    // Cria cupom (opcional)
    let couponId: string | null = null;
    if (input.couponCode && input.couponType && input.couponValue) {
      const code = input.couponCode.trim().toUpperCase();
      if (!/^[A-Z0-9_-]{3,30}$/.test(code)) {
        throw new BusinessError(
          "Código do cupom: 3-30 caracteres, letras, números, _ e -.",
        );
      }
      const validUntil = new Date(
        Date.now() + (input.couponValidDays ?? 30) * 24 * 60 * 60 * 1000,
      );
      const coupon = await tx.coupon.create({
        data: {
          code,
          description: `Campanha: ${input.name}`,
          type: input.couponType,
          value: input.couponValue.toString(),
          maxUses: input.couponMaxUses ?? null,
          validUntil,
        },
        select: { id: true },
      });
      couponId = coupon.id;
    }

    const holdoutPercent = Math.min(
      90,
      Math.max(0, Math.round(input.holdoutPercent ?? 0)),
    );

    return tx.campaign.create({
      data: {
        name: input.name,
        message: input.message,
        audienceKey: input.audienceKey,
        couponId,
        holdoutPercent,
        createdById: userId,
        status: "DRAFT",
      },
      select: { id: true },
    });
  });
}

export async function deleteCampaign(id: string) {
  const c = await prisma.campaign.findUnique({
    where: { id },
    select: { status: true },
  });
  if (!c) throw new BusinessError("Campanha não encontrada.");
  if (c.status === "DISPATCHING") {
    throw new BusinessError("Campanha em disparo não pode ser excluída.");
  }
  await prisma.campaign.delete({ where: { id } });
}

// ---------- Preview da audiência ----------

export async function previewAudience(key: CampaignAudienceKey) {
  return listCustomersForAudience(key);
}

// ---------- Dispatch ----------

/**
 * Renderiza a mensagem substituindo variáveis:
 *   {nome}  → primeiro nome do cliente
 *   {cupom} → código do cupom (se houver)
 */
function renderMessage(
  template: string,
  customer: { name: string },
  couponCode?: string | null,
): string {
  const firstName = customer.name.split(/\s+/)[0];
  return template
    .replace(/\{nome\}/gi, firstName)
    .replace(/\{cupom\}/gi, couponCode ?? "");
}

/**
 * Dispara a campanha: pega audiência atual, cria deliveries, envia 1 a 1
 * respeitando RATE_LIMIT_MS. Atualiza status pra DISPATCHING durante
 * e SENT no fim. Idempotente: se já estiver SENT, recusa; se DRAFT,
 * roda; se DISPATCHING, recusa (anti-double-click).
 */
export async function dispatchCampaign(id: string): Promise<{
  sent: number;
  failed: number;
  skipped: number;
  heldOut: number;
}> {
  const campaign = await prisma.campaign.findUnique({
    where: { id },
    include: { coupon: { select: { code: true } } },
  });
  if (!campaign) throw new BusinessError("Campanha não encontrada.");
  if (campaign.status !== "DRAFT") {
    throw new BusinessError(
      `Campanha já está em status ${campaign.status} — só DRAFT pode disparar.`,
    );
  }

  // Resolve audiência agora (snapshot)
  const customers = await listCustomersForAudience(campaign.audienceKey);
  if (customers.length === 0) {
    await prisma.campaign.update({
      where: { id },
      data: {
        status: "SENT",
        audienceSnapshot: 0,
        startedAt: new Date(),
        finishedAt: new Date(),
      },
    });
    return { sent: 0, failed: 0, skipped: 0, heldOut: 0 };
  }

  // Sorteio reprodutível de braço (seed fixo por campanha). HOLDOUT é o grupo de
  // controle: registrado como delivery HELD_OUT e NÃO recebe mensagem — é o que
  // permite medir o lift depois (treatment vs holdout).
  const seed = campaign.seed ?? randomUUID();
  const holdoutPercent = campaign.holdoutPercent ?? 0;
  const armOf = (customerId: string) =>
    campaignArm(customerId, seed, holdoutPercent);
  const treatment = customers.filter((c) => armOf(c.id) === "TREATMENT");
  const holdout = customers.filter((c) => armOf(c.id) === "HOLDOUT");

  // Marca DISPATCHING + grava seed + cria deliveries com braço.
  // Holdout já entra como HELD_OUT (nunca será enviado).
  await prisma.$transaction(async (tx) => {
    await tx.campaign.update({
      where: { id },
      data: {
        status: "DISPATCHING",
        audienceSnapshot: customers.length,
        seed,
        startedAt: new Date(),
      },
    });
    for (const c of customers) {
      const arm = armOf(c.id);
      await tx.campaignDelivery.upsert({
        where: {
          campaignId_customerId: { campaignId: id, customerId: c.id },
        },
        update: { arm },
        create: {
          campaignId: id,
          customerId: c.id,
          phoneSnapshot: c.phone,
          arm,
          status: arm === "HOLDOUT" ? "HELD_OUT" : "PENDING",
        },
      });
    }
  });

  // Envia 1 a 1 com rate limit — SOMENTE o grupo de tratamento.
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  const couponCode = campaign.coupon?.code ?? null;

  for (let i = 0; i < treatment.length; i++) {
    const c = treatment[i];
    const message = renderMessage(campaign.message, c, couponCode);

    const result = await sendText({
      phone: c.phone,
      message,
      event: "MANUAL",
      customerId: c.id,
    });

    let newStatus: CampaignDeliveryStatus;
    if (result.status === "SENT") {
      newStatus = "SENT";
      sent++;
    } else if (result.status === "FAILED") {
      newStatus = "FAILED";
      failed++;
    } else {
      newStatus = "SKIPPED";
      skipped++;
    }

    await prisma.campaignDelivery.update({
      where: {
        campaignId_customerId: { campaignId: id, customerId: c.id },
      },
      data: {
        status: newStatus,
        messageSnapshot: message,
        whatsappLogId: result.logId,
        errorMessage:
          result.status === "FAILED"
            ? result.error
            : result.status === "SKIPPED"
              ? result.reason
              : null,
        sentAt: result.status === "SENT" ? new Date() : null,
      },
    });

    // Rate limit (não dorme depois do último)
    if (i < treatment.length - 1) {
      await new Promise((r) => setTimeout(r, RATE_LIMIT_MS));
    }
  }

  await prisma.campaign.update({
    where: { id },
    data: { status: "SENT", finishedAt: new Date() },
  });

  return { sent, failed, skipped, heldOut: holdout.length };
}

/**
 * Resultado do experimento por braço (read-only). Compara treatment vs holdout:
 * quantos clientes, quantos compraram (venda CONCLUIDA desde o disparo), receita
 * e taxa de compra. `lift` = taxa(treatment) − taxa(holdout). N pequeno → tratar
 * como direcional (não alegar significância).
 */
export async function getCampaignResults(id: string) {
  const campaign = await prisma.campaign.findUnique({
    where: { id },
    select: {
      id: true,
      startedAt: true,
      holdoutPercent: true,
      audienceSnapshot: true,
      status: true,
    },
  });
  if (!campaign) throw new BusinessError("Campanha não encontrada.");
  const since = campaign.startedAt ?? new Date(0);

  const rows = await prisma.$queryRaw<
    Array<{ arm: string; customers: bigint; buyers: bigint; revenue: string }>
  >`
    SELECT d.arm::text AS arm,
      count(DISTINCT d."customerId") AS customers,
      count(DISTINCT s."customerId") AS buyers,
      COALESCE(sum(s."totalRevenue"), 0)::text AS revenue
    FROM "CampaignDelivery" d
    LEFT JOIN "Sale" s
      ON s."customerId" = d."customerId"
      AND s.status = 'CONCLUIDA'
      AND s."occurredAt" >= ${since}
    WHERE d."campaignId" = ${id}
    GROUP BY d.arm
  `;

  const arm = (name: "TREATMENT" | "HOLDOUT") => {
    const r = rows.find((x) => x.arm === name);
    const customers = r ? Number(r.customers) : 0;
    const buyers = r ? Number(r.buyers) : 0;
    const revenue = r ? Number(r.revenue) : 0;
    return {
      customers,
      buyers,
      revenue,
      purchaseRate: customers > 0 ? buyers / customers : 0,
      revenuePerCustomer: customers > 0 ? revenue / customers : 0,
    };
  };

  const treatment = arm("TREATMENT");
  const holdout = arm("HOLDOUT");
  return {
    status: campaign.status,
    startedAt: campaign.startedAt,
    holdoutPercent: campaign.holdoutPercent,
    treatment,
    holdout,
    // Direcional (N normalmente pequeno). Só faz sentido se houve holdout.
    liftPurchaseRate:
      holdout.customers > 0
        ? treatment.purchaseRate - holdout.purchaseRate
        : null,
  };
}

/**
 * Cria CampaignOrderAttribution se a Sale usou um cupom de campanha.
 * Chamado do public-order.service no momento do checkout.
 *
 * Idempotente: se já existe attribution pra essa Sale, retorna silenciosamente.
 */
export async function attributeSaleToCampaign(
  tx: Prisma.TransactionClient,
  saleId: string,
  couponId: string,
): Promise<void> {
  const campaign = await tx.campaign.findFirst({
    where: { couponId },
    select: { id: true },
  });
  if (!campaign) return;
  await tx.campaignOrderAttribution.upsert({
    where: { saleId },
    update: {},
    create: {
      campaignId: campaign.id,
      saleId,
    },
  });
}
