/**
 * IA com aprovação humana (Sprint 9).
 *
 * Fluxo:
 *   1. IA (ou admin direto) chama proposeAction(kind, payload) → cria
 *      AiActionApproval PENDING com TTL de 24h.
 *   2. Admin vê em /aprovacoes-ia, aprova ou rejeita.
 *   3. approveAction executa o payload conforme o kind, marca EXECUTED
 *      (ou FAILED se a execução falhou).
 *   4. Cron de expiração marca PENDING > 24h como EXPIRED.
 *
 * Cada kind tem seu executor isolado e idempotência por status (não
 * executa de novo se já EXECUTED).
 */
import { AiActionKind, AiActionStatus, Prisma, type UserRole } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { BusinessError } from "@/server/auth-helpers";
import { argsHash, canonicalize } from "@/server/ai/args-hash";
import { describeToolEffect } from "@/server/ai/describe-tool-effect";

const TTL_HOURS = 24;

/** Contexto do usuário que CONFIRMA/executa a ação (revalidado na borda). */
export type Approver = { id: string; role: UserRole; active?: boolean };

function randomNonce(): string {
  return randomBytes(16).toString("hex");
}

/**
 * AI-02/AI-04 — resolve e valida que `toolName` é uma tool REGISTRADA e
 * DESTRUTIVA. Import dinâmico do registro de tools pra evitar ciclo estático
 * (tools → services/*). Lança se desconhecida ou não destrutiva.
 */
async function resolveDestructiveTool(toolName: string | null | undefined) {
  const { TOOLS_BY_NAME } = await import("@/server/ai/tools");
  const tool = toolName ? TOOLS_BY_NAME.get(toolName) : undefined;
  if (!tool) throw new BusinessError("Tool da ação não está registrada.");
  if (!tool.destructive) {
    throw new BusinessError("Tool da ação não é destrutiva — inconsistência de proposta.");
  }
  return tool;
}

// ---------- Schemas dos payloads por kind ----------

const createCouponPayload = z.object({
  code: z.string().trim().min(3).max(30).toUpperCase(),
  type: z.enum(["PERCENT", "FIXED"]),
  value: z.number().positive(),
  maxUses: z.number().int().positive().nullable().optional(),
  validDays: z.number().int().positive().max(365).default(30),
  minOrderAmount: z.number().nonnegative().nullable().optional(),
});

const updateProductPricePayload = z.object({
  productId: z.string().min(1),
  newPrice: z.number().positive(),
  reason: z.string().trim().max(500).nullable().optional(),
});

const sendWhatsappPayload = z.object({
  customerId: z.string().min(1),
  message: z.string().trim().min(1).max(2000),
});

const dispatchCampaignPayload = z.object({
  campaignId: z.string().min(1),
});

function validatePayload(kind: AiActionKind, raw: unknown): unknown {
  switch (kind) {
    case "CREATE_COUPON":
      return createCouponPayload.parse(raw);
    case "UPDATE_PRODUCT_PRICE":
      return updateProductPricePayload.parse(raw);
    case "SEND_WHATSAPP_CUSTOMER":
      return sendWhatsappPayload.parse(raw);
    case "DISPATCH_CAMPAIGN":
      return dispatchCampaignPayload.parse(raw);
  }
}

// ---------- Propose ----------

export async function proposeAction(input: {
  kind: AiActionKind;
  summary: string;
  reasoning?: string | null;
  payload: unknown;
  conversationId?: string | null;
  messageId?: string | null;
}): Promise<{ id: string }> {
  const validated = validatePayload(input.kind, input.payload);
  const expiresAt = new Date(Date.now() + TTL_HOURS * 60 * 60 * 1000);
  const created = await prisma.aiActionApproval.create({
    data: {
      kind: input.kind,
      summary: input.summary,
      reasoning: input.reasoning ?? null,
      payload: validated as Prisma.InputJsonValue,
      conversationId: input.conversationId ?? null,
      messageId: input.messageId ?? null,
      expiresAt,
    },
    select: { id: true },
  });
  return created;
}

// ---------- Propose (CHAT_TOOL — AI-02/AI-04) ----------

/**
 * Fase 1 do protocolo de aprovação em duas etapas. Chamada por
 * `executeToolUse` quando o modelo pede uma tool DESTRUTIVA: NÃO executa nada,
 * cria uma proposta PENDING vinculada a toolName + argumentos normalizados +
 * argsHash + nonce + requestedById. A execução só acontece na fase 2
 * (`approveAction`) por uma server action autenticada da UI.
 */
export async function proposeToolApproval(input: {
  toolName: string;
  args: unknown;
  requestedById: string;
  conversationId?: string | null;
  messageId?: string | null;
  reasoning?: string | null;
}): Promise<{ id: string; summary: string; expiresAt: Date }> {
  await resolveDestructiveTool(input.toolName); // só destrutivas registradas
  const normalized = (canonicalize(input.args) ?? {}) as Prisma.InputJsonValue;
  const hash = argsHash(input.args);
  const summary = await describeToolEffect(
    input.toolName,
    (input.args ?? {}) as Record<string, unknown>,
  );
  const expiresAt = new Date(Date.now() + TTL_HOURS * 60 * 60 * 1000);
  const created = await prisma.aiActionApproval.create({
    data: {
      kind: AiActionKind.CHAT_TOOL,
      status: AiActionStatus.PENDING,
      toolName: input.toolName,
      argsHash: hash,
      nonce: randomNonce(),
      requestedById: input.requestedById,
      payload: normalized,
      summary,
      reasoning: input.reasoning ?? null,
      conversationId: input.conversationId ?? null,
      messageId: input.messageId ?? null,
      expiresAt,
    },
    select: { id: true, summary: true, expiresAt: true },
  });
  return created;
}

// ---------- List / get ----------

export async function listActions(filters: {
  status?: AiActionStatus | "all";
}) {
  const where: Prisma.AiActionApprovalWhereInput = {};
  if (filters.status && filters.status !== "all") where.status = filters.status;
  return prisma.aiActionApproval.findMany({
    where,
    orderBy: [{ status: "asc" }, { proposedAt: "desc" }],
    take: 100,
    include: {
      decidedBy: { select: { id: true, name: true } },
      requestedBy: { select: { id: true, name: true } },
    },
  });
}

export async function getActionById(id: string) {
  return prisma.aiActionApproval.findUnique({
    where: { id },
    include: {
      decidedBy: { select: { id: true, name: true } },
      requestedBy: { select: { id: true, name: true } },
    },
  });
}

export async function countPending(): Promise<number> {
  return prisma.aiActionApproval.count({ where: { status: "PENDING" } });
}

// ---------- Decide (approve / reject) ----------

export async function rejectAction(id: string, userId: string) {
  const action = await prisma.aiActionApproval.findUnique({ where: { id } });
  if (!action) throw new BusinessError("Ação não encontrada.");
  if (action.status !== "PENDING") {
    throw new BusinessError(
      `Ação está em status ${action.status} — só PENDING pode ser rejeitada.`,
    );
  }
  return prisma.aiActionApproval.update({
    where: { id },
    data: {
      status: "REJECTED",
      decidedAt: new Date(),
      decidedById: userId,
    },
    select: { id: true },
  });
}

/**
 * Fase 2 — CONFIRMA e EXECUTA. `approver` vem de `requireRole("ADMIN")` na
 * server action (usuário já revalidado: existe + active + role atual).
 *
 * Revalidação de binding (para CHAT_TOOL), ANTES de consumir a proposta:
 *   - a proposta existe e está PENDING; não expirada;
 *   - toolName confere (registrada e destrutiva);
 *   - argsHash confere (payload não foi adulterado depois da proposta);
 *   - role atual do approver permite a tool;
 *   - se `opts.expectToolName` vier, tem que bater (não reaproveitar approval de
 *     outra ação para outra tool).
 *
 * Uso único / concorrência: a transição PENDING→APPROVED é um **claim atômico**
 * (`updateMany` condicional). Sob N confirmações concorrentes da MESMA proposta,
 * exatamente uma vence (executa 1×); as demais viram no-op/erro. Replay depois
 * de EXECUTED também é no-op (não está mais PENDING).
 */
export async function approveAction(
  id: string,
  approver: Approver,
  opts?: { expectToolName?: string; expectArgsHash?: string },
): Promise<{ id: string; status: AiActionStatus; result?: unknown }> {
  const now = new Date();

  const action = await prisma.aiActionApproval.findUnique({ where: { id } });
  if (!action) throw new BusinessError("Ação não encontrada.");
  if (action.status !== AiActionStatus.PENDING) {
    throw new BusinessError(
      `Ação está em status ${action.status} — só PENDING pode ser aprovada.`,
    );
  }
  if (action.expiresAt < now) {
    await prisma.aiActionApproval.updateMany({
      where: { id, status: AiActionStatus.PENDING },
      data: { status: AiActionStatus.EXPIRED },
    });
    throw new BusinessError("Ação expirou. Crie uma nova proposta.");
  }

  // Usuário inativo não executa (defesa em profundidade — a borda já revalida
  // via requireRole/AUTH-02, mas garantimos aqui também).
  if (approver.active === false) {
    throw new BusinessError("Usuário inativo não pode executar ações.");
  }

  // --- Revalidação de binding (CHAT_TOOL) ANTES do claim ---
  if (action.kind === AiActionKind.CHAT_TOOL) {
    const tool = await resolveDestructiveTool(action.toolName);
    if (opts?.expectToolName && opts.expectToolName !== action.toolName) {
      throw new BusinessError(
        "Confirmação vinculada a outra ação/tool — recusada.",
      );
    }
    const recomputed = argsHash(action.payload);
    if (recomputed !== action.argsHash) {
      throw new BusinessError(
        "Os argumentos divergem da proposta original — recusada.",
      );
    }
    if (opts?.expectArgsHash && opts.expectArgsHash !== action.argsHash) {
      throw new BusinessError("Hash de argumentos não confere — recusada.");
    }
    if (tool.requiresRole === "ADMIN" && approver.role !== "ADMIN") {
      throw new BusinessError(
        "Seu perfil atual não permite executar esta ação.",
      );
    }
  }

  // --- Claim atômico: PENDING → APPROVED (uso único / concorrência) ---
  const claim = await prisma.aiActionApproval.updateMany({
    where: { id, status: AiActionStatus.PENDING, expiresAt: { gt: now } },
    data: {
      status: AiActionStatus.APPROVED,
      decidedAt: now,
      decidedById: approver.id,
    },
  });
  if (claim.count === 0) {
    // Perdeu a corrida, já foi processada ou expirou entre a checagem e o claim.
    const cur = await prisma.aiActionApproval.findUnique({
      where: { id },
      select: { status: true },
    });
    throw new BusinessError(
      `Ação já ${cur?.status === "EXECUTED" ? "executada" : `em ${cur?.status ?? "estado inválido"}`} — nada a fazer.`,
    );
  }

  // --- Só o vencedor do claim executa ---
  try {
    const result = await executeAction(action.kind, action.payload, {
      toolName: action.toolName,
      approver,
    });
    await prisma.aiActionApproval.update({
      where: { id },
      data: {
        status: AiActionStatus.EXECUTED,
        executedAt: new Date(),
        result: result as Prisma.InputJsonValue,
      },
    });
    return { id, status: "EXECUTED", result };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro desconhecido.";
    await prisma.aiActionApproval.update({
      where: { id },
      data: { status: AiActionStatus.FAILED, failureMessage: msg },
    });
    throw new BusinessError(`Aprovada mas falhou ao executar: ${msg}`);
  }
}

// ---------- Executor por kind ----------

async function executeAction(
  kind: AiActionKind,
  payload: Prisma.JsonValue,
  ctx?: { toolName?: string | null; approver?: Approver },
): Promise<unknown> {
  switch (kind) {
    case "CREATE_COUPON":
      return executeCreateCoupon(payload);
    case "UPDATE_PRODUCT_PRICE":
      return executeUpdateProductPrice(payload);
    case "SEND_WHATSAPP_CUSTOMER":
      return executeSendWhatsapp(payload);
    case "DISPATCH_CAMPAIGN":
      return executeDispatchCampaign(payload);
    case "CHAT_TOOL":
      return executeChatTool(ctx?.toolName, payload, ctx?.approver);
  }
}

/**
 * AI-02/AI-04 — executa a tool destrutiva do chat pelo MESMO `tool.run` que o
 * chat usaria (registro único; sem executor paralelo). Roda sob a autoridade do
 * approver humano (o `userId` que audita a ação é o de quem confirmou).
 */
async function executeChatTool(
  toolName: string | null | undefined,
  payload: Prisma.JsonValue,
  approver: Approver | undefined,
): Promise<unknown> {
  if (!approver) throw new Error("Contexto do aprovador ausente.");
  const tool = await resolveDestructiveTool(toolName);
  return tool.run(payload as Record<string, unknown>, {
    userId: approver.id,
    userRole: approver.role,
  });
}

async function executeCreateCoupon(raw: Prisma.JsonValue) {
  const data = createCouponPayload.parse(raw);
  const validUntil = new Date(
    Date.now() + (data.validDays ?? 30) * 24 * 60 * 60 * 1000,
  );
  const coupon = await prisma.coupon.create({
    data: {
      code: data.code,
      description: "Sugerido pela IA",
      type: data.type,
      value: data.value.toString(),
      maxUses: data.maxUses ?? null,
      minOrderAmount: data.minOrderAmount ?? null,
      validUntil,
    },
    select: { id: true, code: true },
  });
  return coupon;
}

async function executeUpdateProductPrice(raw: Prisma.JsonValue) {
  const data = updateProductPricePayload.parse(raw);
  const product = await prisma.product.findUnique({
    where: { id: data.productId },
    select: { id: true, salePrice: true, name: true },
  });
  if (!product) throw new Error("Produto não encontrado.");
  const oldPrice = Number(product.salePrice ?? 0);
  await prisma.$transaction(async (tx) => {
    await tx.product.update({
      where: { id: data.productId },
      data: { salePrice: data.newPrice.toString() },
    });
    await tx.productPriceHistory.create({
      data: {
        productId: data.productId,
        oldPrice: oldPrice.toString(),
        newPrice: data.newPrice.toString(),
      },
    });
  });
  return {
    productId: product.id,
    productName: product.name,
    oldPrice,
    newPrice: data.newPrice,
  };
}

async function executeSendWhatsapp(raw: Prisma.JsonValue) {
  const data = sendWhatsappPayload.parse(raw);
  const customer = await prisma.customer.findUnique({
    where: { id: data.customerId },
    select: { id: true, phone: true, name: true },
  });
  if (!customer) throw new Error("Cliente não encontrado.");
  const { sendText } = await import("./whatsapp.service");
  const result = await sendText({
    phone: customer.phone,
    message: data.message,
    event: "MANUAL",
    customerId: customer.id,
  });
  if (result.status === "FAILED") {
    throw new Error(`Falha no envio: ${result.error}`);
  }
  return {
    customerId: customer.id,
    customerName: customer.name,
    whatsappStatus: result.status,
    logId: result.logId,
  };
}

async function executeDispatchCampaign(raw: Prisma.JsonValue) {
  const data = dispatchCampaignPayload.parse(raw);
  const campaign = await prisma.campaign.findUnique({
    where: { id: data.campaignId },
    select: { id: true, name: true, status: true },
  });
  if (!campaign) throw new Error("Campanha não encontrada.");
  if (campaign.status !== "DRAFT") {
    throw new Error(`Campanha está em ${campaign.status} — só DRAFT dispara.`);
  }
  const { dispatchCampaign } = await import("./campaign.service");
  const result = await dispatchCampaign(campaign.id);
  return {
    campaignId: campaign.id,
    campaignName: campaign.name,
    ...result,
  };
}

// ---------- Cron de expiração ----------

export async function expirePendingActions(): Promise<{ expired: number }> {
  const result = await prisma.aiActionApproval.updateMany({
    where: {
      status: "PENDING",
      expiresAt: { lt: new Date() },
    },
    data: { status: "EXPIRED" },
  });
  return { expired: result.count };
}
