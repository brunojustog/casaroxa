/**
 * IA com aprovação humana (Sprint 9).
 *
 * Fluxo:
 *   1. IA propõe (proposeToolApproval para tools destrutivas do chat; ou
 *      proposeAction para kinds legados) → AiActionApproval PENDING, TTL curto.
 *   2. Admin vê em /aprovacoes-ia, aprova ou rejeita.
 *   3. approveAction: claim atômico PENDING→EXECUTING, executa, marca
 *      EXECUTED (ok) / FAILED (falha conhecida) / NEEDS_REVIEW (incerto).
 *   4. Cron marca PENDING vencidas como EXPIRED e EXECUTING travadas como
 *      NEEDS_REVIEW (sem reexecução automática).
 *
 * AI-02 3.1: TTL centralizado (APPROVAL_TTL_MINUTES), máquina de estados
 * explícita, ownership pessoal, e nenhuma reexecução de ação já reivindicada.
 */
import { AiActionKind, AiActionStatus, Prisma, type UserRole } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { BusinessError } from "@/server/auth-helpers";
import { argsHash, canonicalize } from "@/server/ai/args-hash";
import { describeToolEffect } from "@/server/ai/describe-tool-effect";
import { failureStatusFor } from "@/server/ai/tool-execution-semantics";

/**
 * AI-02 3.2 — falha CONTROLADA de uma write tool (retornou `{ok:false}`). É
 * distinta de um throw ESCAPADO: a política de estado (FAILED × NEEDS_REVIEW)
 * depende dessa distinção + da classe de execução da tool.
 */
class ToolSoftFailure extends Error {
  constructor(
    public readonly toolName: string,
    message: string,
  ) {
    super(message);
    this.name = "ToolSoftFailure";
  }
}

/**
 * AI-02 3.1 — TTL curto e centralizado. Uma proposta destrutiva não deve ficar
 * aprovável por muito tempo. Default 10 min; override via env.
 */
export const APPROVAL_TTL_MINUTES = Math.max(
  1,
  Number(process.env.AI_APPROVAL_TTL_MINUTES ?? 10),
);
export function approvalExpiryFromNow(now: Date = new Date()): Date {
  return new Date(now.getTime() + APPROVAL_TTL_MINUTES * 60 * 1000);
}

/**
 * AI-02 3.1 — janela para considerar uma execução TRAVADA (processo caiu depois
 * do claim, status preso em EXECUTING). Acima disso, a varredura move para
 * NEEDS_REVIEW — nunca reexecuta.
 */
export const EXECUTING_STUCK_MINUTES = Math.max(
  1,
  Number(process.env.AI_EXECUTING_STUCK_MINUTES ?? 5),
);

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
  const expiresAt = approvalExpiryFromNow();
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
  const expiresAt = approvalExpiryFromNow();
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
 * Máquina de estados (AI-02 3.1):
 *   PENDING ──(claim atômico)──▶ EXECUTING ──ok──▶ EXECUTED
 *                                          └─falha conhecida──▶ FAILED
 *                                          └─erro incerto─────▶ NEEDS_REVIEW
 *   PENDING ──expirou──▶ EXPIRED    PENDING ──rejeita──▶ REJECTED
 *
 * Revalidação ANTES de consumir a proposta:
 *   - existe e está PENDING; não expirada (TTL curto); approver active;
 *   - OWNERSHIP: só o próprio proponente (`requestedById`) confirma;
 *   - (CHAT_TOOL) toolName registrada+destrutiva; argsHash confere; role atual
 *     permite; `expectToolName`/`expectArgsHash` batem.
 *
 * Uso único / concorrência: a transição PENDING→EXECUTING é um **claim atômico**
 * (`updateMany` condicional). Exatamente uma confirmação vence (executa 1×); as
 * demais (concorrência ou replay) veem `count===0` e são recusadas ANTES de
 * qualquer efeito. Uma ação já reivindicada (EXECUTING/EXECUTED) nunca reexecuta.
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

  // OWNERSHIP (política pessoal 3.1): só quem propôs confirma/executa. Outro
  // ADMIN não consome uma proposta criada na sessão de outro ADMIN.
  if (action.requestedById && action.requestedById !== approver.id) {
    throw new BusinessError(
      "Só quem solicitou a ação pode confirmá-la (aprovação pessoal).",
    );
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

  // --- Claim atômico: PENDING → EXECUTING (uso único / concorrência) ---
  const claim = await prisma.aiActionApproval.updateMany({
    where: { id, status: AiActionStatus.PENDING, expiresAt: { gt: now } },
    data: {
      status: AiActionStatus.EXECUTING,
      approvedById: approver.id,
      decidedById: approver.id,
      decidedAt: now,
      executingAt: now,
    },
  });
  if (claim.count === 0) {
    // Perdeu a corrida, já foi reivindicada/processada ou expirou entre a
    // checagem e o claim. NUNCA reexecuta.
    const cur = await prisma.aiActionApproval.findUnique({
      where: { id },
      select: { status: true },
    });
    throw new BusinessError(
      `Ação já ${cur?.status === "EXECUTED" ? "executada" : `em ${cur?.status ?? "estado inválido"}`} — nada a fazer.`,
    );
  }

  // --- Só o vencedor do claim executa (status já EXECUTING) ---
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
    // Política de resultado (3.2): decidida pela CLASSE de execução da tool +
    // o TIPO de falha. Nunca reexecuta automaticamente.
    //   - CHAT_TOOL:
    //       ToolSoftFailure ({ok:false}) → failureStatusFor(tool, "soft"):
    //         TRANSACTIONAL_DB/IDEMPOTENT → FAILED (rollback comprovado);
    //         EXTERNAL/UNKNOWN            → NEEDS_REVIEW (efeito possivelmente parcial).
    //       throw escapado (timeout/erro) → failureStatusFor(_, "thrown") = NEEDS_REVIEW.
    //   - kinds legados: BusinessError → FAILED; senão → NEEDS_REVIEW.
    let status: AiActionStatus;
    if (action.kind === AiActionKind.CHAT_TOOL) {
      const kind = e instanceof ToolSoftFailure ? "soft" : "thrown";
      const toolName =
        e instanceof ToolSoftFailure ? e.toolName : action.toolName;
      status =
        failureStatusFor(toolName, kind) === "FAILED"
          ? AiActionStatus.FAILED
          : AiActionStatus.NEEDS_REVIEW;
    } else {
      status =
        e instanceof BusinessError
          ? AiActionStatus.FAILED
          : AiActionStatus.NEEDS_REVIEW;
    }
    await prisma.aiActionApproval.update({
      where: { id },
      data: { status, failedAt: new Date(), failureMessage: msg },
    });
    throw new BusinessError(
      status === AiActionStatus.FAILED
        ? `Não executada (falha conhecida, sem efeito): ${msg}`
        : `Resultado INCERTO — marcada para revisão manual (sem reexecução): ${msg}`,
    );
  }
}

/**
 * AI-02 3.1 — varredura de execuções TRAVADAS: se o processo caiu depois do
 * claim, a proposta fica presa em EXECUTING. Move para NEEDS_REVIEW (nunca
 * reexecuta). Idempotente; roda no mesmo cron da expiração.
 */
export async function sweepStuckExecuting(
  stuckMinutes = EXECUTING_STUCK_MINUTES,
): Promise<{ flagged: number }> {
  const cutoff = new Date(Date.now() - stuckMinutes * 60 * 1000);
  const result = await prisma.aiActionApproval.updateMany({
    where: { status: AiActionStatus.EXECUTING, executingAt: { lt: cutoff } },
    data: {
      status: AiActionStatus.NEEDS_REVIEW,
      failedAt: new Date(),
      failureMessage:
        "Processo interrompido durante a execução — resultado incerto, revisar manualmente (sem reexecução automática).",
    },
  });
  return { flagged: result.count };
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
  const result = await tool.run(payload as Record<string, unknown>, {
    userId: approver.id,
    userRole: approver.role,
  });
  // Convenção das write tools do chat: `{ ok:false, erro }` numa falha
  // CONTROLADA (a tool capturou o erro). Sinalizamos como ToolSoftFailure — a
  // política de estado (FAILED × NEEDS_REVIEW) é decidida no catch conforme a
  // CLASSE da tool (3.2). Um throw ESCAPADO (não capturado pela tool) sobe como
  // erro comum → sempre NEEDS_REVIEW (resultado incerto).
  if (result && typeof result === "object" && (result as { ok?: unknown }).ok === false) {
    const erro = (result as { erro?: unknown }).erro;
    throw new ToolSoftFailure(
      toolName ?? "",
      typeof erro === "string" ? erro : "Falha ao executar a ação.",
    );
  }
  return result;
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
