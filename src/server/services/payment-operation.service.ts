// PAY-13b1 (schema59, docs 171/172) — sincronização in-place do VALOR de uma cobrança ACTIVE obsoleta,
// via journal durável `OnlinePaymentOperation` (tipo UPDATE_VALUE). NÃO altera o ciclo de CRIAÇÃO (PAY-13a),
// NÃO conclui Sale (PAY-13 é a última barreira), NÃO faz DELETE/REPLACE/REFUND.
//
// Ordem canônica de locks (doc 172 §5): OnlinePayment → Sale → OnlinePaymentOperation. HTTP SEMPRE fora de TX.
// Máx 1 PUT por operação: o PUT só é despachado na transição CLAIMED→PROVIDER_CALL_AUTHORIZED, que é atômica e
// commitada ANTES do PUT (doc 172 §7/§22). Uma vez AUTHORIZED, recovery é GET-only (nunca 2º PUT).
import { Prisma } from "@prisma/client";
import type { OnlinePaymentOperation, OnlinePaymentStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BusinessError } from "@/server/auth-helpers";
import { readCurrentPayableLocked } from "./sales.service";
import {
  getAsaasPayment,
  getAsaasPixQrCode,
  updateAsaasPaymentValue,
  mapAsaasStatus,
} from "./asaas.service";
import {
  isUpdateValueMutationAllowed,
  isProviderValueUpdatable,
  normalizeProviderFact,
  resolveMonotonicStatus,
  classifyUpdatePutFailure,
  NON_TERMINAL_OPERATION_STATES,
} from "@/domain/payment-operation";

type Tx = Prisma.TransactionClient;
const toDecimal = (v: Prisma.Decimal | number | string) => new Prisma.Decimal(v);

// ---------- Erros dedicados (não confundir com o kill switch global) ----------

export class PaymentUpdateDisabledError extends BusinessError {
  readonly code = "PAYMENT_UPDATE_DISABLED" as const;
}
export class ChargeUpdatingError extends BusinessError {
  readonly code = "CHARGE_UPDATING" as const;
}
export class ChargeReconciliationRequiredError extends BusinessError {
  readonly code = "CHARGE_RECONCILIATION_REQUIRED" as const;
}
export class UpdateNotEligibleError extends BusinessError {
  readonly code = "UPDATE_NOT_ELIGIBLE" as const;
}
export const PAYMENT_UPDATE_DISABLED_MESSAGE =
  "Atualização de cobrança temporariamente desabilitada.";
export const CHARGE_UPDATING_MESSAGE =
  "A cobrança está sendo atualizada. Aguarde alguns instantes.";
export const CHARGE_RECONCILIATION_MESSAGE =
  "A cobrança requer verificação. Use “Verificar estado”.";

/** Gate COMPOSTO (doc 172 §1): global Asaas ligado E feature dedicada ligada. */
async function assertMutationAllowed(): Promise<void> {
  const settings = await prisma.settings.findUnique({
    where: { id: 1 },
    select: { asaasEnabled: true },
  });
  if (!isUpdateValueMutationAllowed(settings)) {
    throw new PaymentUpdateDisabledError(PAYMENT_UPDATE_DISABLED_MESSAGE);
  }
}

// ---------- Helpers de lock / consulta ----------

/** Lock da linha da OnlinePayment (1º na ordem canônica). */
async function lockOnlinePaymentForUpdate(tx: Tx, onlinePaymentId: string): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "OnlinePayment" WHERE "id" = ${onlinePaymentId} FOR UPDATE`;
  if (rows.length === 0) throw new BusinessError("Cobrança não encontrada.");
}

/** A operação NÃO-terminal aberta desta OnlinePayment (0 ou 1, garantido pelo índice parcial). */
export async function getNonTerminalOperation(
  client: Tx | typeof prisma,
  onlinePaymentId: string,
): Promise<OnlinePaymentOperation | null> {
  return client.onlinePaymentOperation.findFirst({
    where: { onlinePaymentId, state: { in: [...NON_TERMINAL_OPERATION_STATES] } },
  });
}

export async function hasNonTerminalOperation(
  client: Tx | typeof prisma,
  onlinePaymentId: string,
): Promise<boolean> {
  const n = await client.onlinePaymentOperation.count({
    where: { onlinePaymentId, state: { in: [...NON_TERMINAL_OPERATION_STATES] } },
  });
  return n > 0;
}

// ---------- TX1: claim durável (doc 172 §6) — OnlinePayment → Sale → INSERT operation, SEM HTTP ----------

export interface ClaimResult {
  operationId: string;
  onlinePaymentId: string;
  asaasPaymentId: string;
  targetValue: Prisma.Decimal;
}

export async function claimUpdateValueOperation(saleId: string, userId: string): Promise<ClaimResult> {
  await assertMutationAllowed();
  try {
    return await prisma.$transaction(async (tx) => {
      const payment = await tx.onlinePayment.findUnique({ where: { saleId } });
      if (!payment) throw new UpdateNotEligibleError("Pedido não tem cobrança online.");
      // 1º lock: a linha da OnlinePayment.
      await lockOnlinePaymentForUpdate(tx, payment.id);
      // 2º lock: a Sale (FOR UPDATE) + currentPayable canônico relido sob lock.
      const cur = await readCurrentPayableLocked(tx, saleId);

      // Elegibilidade (doc 172 §8).
      if (payment.initiationState !== "ACTIVE") throw new UpdateNotEligibleError("Cobrança não está ativa.");
      if (!payment.asaasPaymentId) throw new UpdateNotEligibleError("Cobrança sem identidade no provedor.");
      if (cur.status !== "ABERTA") throw new UpdateNotEligibleError("Pedido não está aberto.");
      if (payment.billingType !== "PIX") throw new UpdateNotEligibleError("Só PIX suporta atualização in-place.");
      if (!isProviderValueUpdatable(payment.status)) throw new UpdateNotEligibleError("Cobrança não é atualizável neste status.");
      if (toDecimal(payment.value).eq(cur.currentPayable)) throw new UpdateNotEligibleError("Cobrança já está no valor atual.");

      // 0 operação ativa (defesa em profundidade; o índice parcial é a garantia final).
      const open = await getNonTerminalOperation(tx, payment.id);
      if (open) throw new ChargeUpdatingError(CHARGE_UPDATING_MESSAGE);

      const op = await tx.onlinePaymentOperation.create({
        data: {
          onlinePaymentId: payment.id,
          type: "UPDATE_VALUE",
          state: "CLAIMED",
          targetValue: cur.currentPayable.toFixed(2),
          createdById: userId,
        },
      });
      return {
        operationId: op.id,
        onlinePaymentId: payment.id,
        asaasPaymentId: payment.asaasPaymentId,
        targetValue: cur.currentPayable,
      };
    });
  } catch (e) {
    // Corrida perdida no índice parcial → traduz para "atualizando".
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new ChargeUpdatingError(CHARGE_UPDATING_MESSAGE);
    }
    throw e;
  }
}

// ---------- Motor de avanço/recovery da operação ----------
// Chamável repetidamente e a partir de qualquer estado (sync inicial OU recovery). `allowMutation` controla se um
// PUT novo pode ser AUTORIZADO (só na transição CLAIMED→AUTHORIZED). GET/QR/finalize nunca dependem de allowMutation.

export interface AdvanceOptions {
  /** Se false, nunca autoriza um PUT novo (usado por "Verificar estado" e quando o gate está desligado). */
  allowMutation: boolean;
}

async function loadOp(operationId: string) {
  const op = await prisma.onlinePaymentOperation.findUnique({
    where: { id: operationId },
    include: { onlinePayment: { select: { id: true, asaasPaymentId: true, status: true, value: true } } },
  });
  if (!op) throw new BusinessError("Operação não encontrada.");
  if (!op.onlinePayment.asaasPaymentId) throw new BusinessError("Cobrança sem identidade no provedor.");
  return op;
}

/** Persiste um errorCode/errorDetail curtos e move de estado (sem HTTP). */
async function setOpState(
  operationId: string,
  data: Prisma.OnlinePaymentOperationUpdateInput,
): Promise<void> {
  await prisma.onlinePaymentOperation.update({ where: { id: operationId }, data });
}

/**
 * Aplica o fato normalizado do provedor à OnlinePayment respeitando a monotonicidade (doc 172 §8/§9).
 * NÃO conclui Sale (PAY-13 é a última barreira). NÃO é um webhook sintético: só reconcilia status/valor local.
 * Retorna `regressed` quando o fato verificado seria um rebaixamento (o persistido mais forte é mantido).
 */
async function applyProviderFactMonotonic(
  onlinePaymentId: string,
  providerRawStatus: string,
  providerValue: number | null,
): Promise<{ regressed: boolean; persistedStatus: OnlinePaymentStatus }> {
  return prisma.$transaction(async (tx) => {
    await lockOnlinePaymentForUpdate(tx, onlinePaymentId);
    const p = await tx.onlinePayment.findUniqueOrThrow({ where: { id: onlinePaymentId }, select: { status: true } });
    const fact = normalizeProviderFact({ status: providerRawStatus, value: providerValue }, mapAsaasStatus);
    const { status, regressed } = resolveMonotonicStatus(p.status, fact.status);
    if (!regressed && status !== p.status) {
      await tx.onlinePayment.update({ where: { id: onlinePaymentId }, data: { status } });
    }
    return { regressed, persistedStatus: regressed ? p.status : status };
  });
}

/**
 * FINALIZE atômico (doc 172 §7): OnlinePayment → Sale → operation, tudo sob lock. Grava value/QR/status monotônico
 * e COMPLETED. Se um fato mais forte já estiver persistido (webhook durante o sync, §42) → NÃO completa: deixa a
 * operação em RECONCILE_REQUIRED e preserva o fato recebido (não rebaixa, não sobrescreve value).
 */
async function finalizeOperation(
  operationId: string,
  verifiedStatusRaw: string,
  verifiedValue: number,
  qr: { payload: string; encodedImage: string },
): Promise<"COMPLETED" | "RECONCILE_REQUIRED"> {
  return prisma.$transaction(async (tx) => {
    const op = await tx.onlinePaymentOperation.findUniqueOrThrow({ where: { id: operationId } });
    await lockOnlinePaymentForUpdate(tx, op.onlinePaymentId);
    const p = await tx.onlinePayment.findUniqueOrThrow({ where: { id: op.onlinePaymentId }, select: { status: true } });
    const fact = normalizeProviderFact({ status: verifiedStatusRaw, value: verifiedValue }, mapAsaasStatus);
    const { status, regressed } = resolveMonotonicStatus(p.status, fact.status);
    if (regressed) {
      // Fato persistido mais forte (ex.: RECEIVED chegou por webhook durante o sync). Não completa a mudança de valor.
      await tx.onlinePaymentOperation.update({
        where: { id: operationId },
        data: {
          state: "RECONCILE_REQUIRED",
          providerStatusVerified: fact.rawStatus,
          providerValueVerified: verifiedValue.toFixed(2),
          errorCode: "STRONGER_FACT_PERSISTED",
          errorDetail: `persisted=${p.status} verified=${fact.status}`,
        },
      });
      return "RECONCILE_REQUIRED" as const;
    }
    await tx.onlinePayment.update({
      where: { id: op.onlinePaymentId },
      data: {
        value: verifiedValue.toFixed(2),
        status,
        pixPayload: qr.payload,
        pixQrCodeBase64: qr.encodedImage,
      },
    });
    await tx.onlinePaymentOperation.update({
      where: { id: operationId },
      data: {
        state: "COMPLETED",
        providerStatusVerified: fact.rawStatus,
        providerValueVerified: verifiedValue.toFixed(2),
        verifiedAt: new Date(),
        completedAt: new Date(),
      },
    });
    return "COMPLETED" as const;
  });
}

/** Obtém QR fresco e finaliza. QR anterior NUNCA é reusado (doc 172 §11 §30). Falha de QR → FINALIZATION_PENDING. */
async function verifyQrAndFinalize(
  operationId: string,
  asaasPaymentId: string,
  verifiedStatusRaw: string,
  verifiedValue: number,
): Promise<OnlinePaymentOperation> {
  const qr = await getAsaasPixQrCode(asaasPaymentId);
  if (!qr.ok) {
    // Provider já verificado, mas QR não veio → estado honesto FINALIZATION_PENDING (recovery = GET-QR-only).
    await setOpState(operationId, {
      state: "FINALIZATION_PENDING",
      providerStatusVerified: verifiedStatusRaw,
      providerValueVerified: verifiedValue.toFixed(2),
      verifiedAt: new Date(),
      errorCode: "QR_FETCH_FAILED",
      errorDetail: qr.error.slice(0, 200),
    });
    return prisma.onlinePaymentOperation.findUniqueOrThrow({ where: { id: operationId } });
  }
  await finalizeOperation(operationId, verifiedStatusRaw, verifiedValue, { payload: qr.qr.payload, encodedImage: qr.qr.encodedImage });
  return prisma.onlinePaymentOperation.findUniqueOrThrow({ where: { id: operationId } });
}

/**
 * GET-only: consulta o provedor e decide o próximo estado sem NENHUMA mutação externa. Usado após uma autorização
 * (verificação do PUT) e em todo recovery de AUTHORIZED/RECONCILE_REQUIRED/FINALIZATION_PENDING.
 */
async function verifyViaGet(
  operationId: string,
  asaasPaymentId: string,
  targetValue: Prisma.Decimal,
): Promise<OnlinePaymentOperation> {
  const got = await getAsaasPayment(asaasPaymentId);
  if (!got.ok) {
    await setOpState(operationId, { state: "RECONCILE_REQUIRED", errorCode: "GET_FAILED", errorDetail: got.error.slice(0, 200) });
    return prisma.onlinePaymentOperation.findUniqueOrThrow({ where: { id: operationId } });
  }
  const providerStatus = got.payment.status.toUpperCase();
  const providerValue = got.payment.value;
  await setOpState(operationId, { providerResponseAt: new Date() });

  if (!isProviderValueUpdatable(providerStatus)) {
    // Provedor saiu de PENDING/OVERDUE (RECEIVED/CONFIRMED/REFUNDED/CANCELLED/FAILED/desconhecido). Nenhum PUT.
    const known = ["RECEIVED", "CONFIRMED", "REFUNDED", "CANCELLED", "FAILED"].includes(mapAsaasStatus(providerStatus));
    await applyProviderFactMonotonic(
      (await prisma.onlinePaymentOperation.findUniqueOrThrow({ where: { id: operationId }, select: { onlinePaymentId: true } })).onlinePaymentId,
      providerStatus,
      providerValue,
    );
    // Verdade conhecida (RECEIVED/etc) → reconciliação humana; status desconhecido → também reconciliar (não FAILED_DEFINITE genérico).
    await setOpState(operationId, {
      state: "RECONCILE_REQUIRED",
      providerStatusVerified: providerStatus,
      providerValueVerified: providerValue.toFixed(2),
      errorCode: known ? "PROVIDER_LEFT_PAYABLE" : "PROVIDER_STATUS_UNKNOWN",
    });
    return prisma.onlinePaymentOperation.findUniqueOrThrow({ where: { id: operationId } });
  }

  if (toDecimal(providerValue).eq(targetValue)) {
    // PUT aplicou (ou não era necessário) → QR fresco + finalize.
    return verifyQrAndFinalize(operationId, asaasPaymentId, providerStatus, providerValue);
  }
  // Ainda no valor antigo (ou outro) após autorização → ambíguo; nunca retry cego (doc 172 §18/§45).
  await setOpState(operationId, {
    state: "RECONCILE_REQUIRED",
    providerStatusVerified: providerStatus,
    providerValueVerified: providerValue.toFixed(2),
    errorCode: "VALUE_NOT_TARGET",
    errorDetail: `provider=${providerValue} target=${targetValue.toFixed(2)}`,
  });
  return prisma.onlinePaymentOperation.findUniqueOrThrow({ where: { id: operationId } });
}

/**
 * Motor principal. A partir do estado atual, dá o próximo passo seguro. HTTP fora de TX.
 * - CLAIMED: GET-first; se elegível e allowMutation → autoriza (commit) + 1 PUT + verify; senão para em CLAIMED.
 * - PROVIDER_CALL_AUTHORIZED / RECONCILE_REQUIRED: GET-only (verify), nunca PUT.
 * - FINALIZATION_PENDING: GET QR + finalize.
 */
export async function advanceOperation(operationId: string, opts: AdvanceOptions): Promise<OnlinePaymentOperation> {
  const op = await loadOp(operationId);
  const asaasPaymentId = op.onlinePayment.asaasPaymentId!;
  const targetValue = toDecimal(op.targetValue);

  switch (op.state) {
    case "COMPLETED":
    case "FAILED_DEFINITE":
      return op; // terminal
    case "FINALIZATION_PENDING":
    case "PROVIDER_CALL_AUTHORIZED":
    case "RECONCILE_REQUIRED":
      // doc 173 §1–§4: recovery NUNCA confia no status verificado ANTES (o cliente pode ter pago no intervalo, ou o
      // provedor ter ido a RECEIVED/REFUNDED, ou o valor divergido). SEMPRE re-GET, reconcilia o fato atual
      // (monotônico) e só busca QR/finaliza se o provedor ainda estiver PAGÁVEL (PENDING/OVERDUE) no alvo. Nunca PUT.
      return verifyViaGet(operationId, asaasPaymentId, targetValue);
    case "CLAIMED": {
      // GET-first (nenhuma mutação).
      const got = await getAsaasPayment(asaasPaymentId);
      if (!got.ok) {
        // Nada foi enviado; seguro permanecer CLAIMED para retry posterior.
        throw new ChargeReconciliationRequiredError("Não foi possível consultar o provedor. Tente novamente.");
      }
      const providerStatus = got.payment.status.toUpperCase();
      const providerValue = got.payment.value;
      await setOpState(operationId, {
        providerValueBefore: providerValue.toFixed(2),
        providerStatusBefore: providerStatus,
      });
      if (!isProviderValueUpdatable(providerStatus)) {
        // Nenhum PUT jamais autorizado ⇒ mutação não ocorreu. Registra o fato e encerra honestamente.
        await applyProviderFactMonotonic(op.onlinePayment.id, providerStatus, providerValue);
        const known = ["RECEIVED", "CONFIRMED", "REFUNDED", "CANCELLED", "FAILED"].includes(mapAsaasStatus(providerStatus));
        await setOpState(operationId, {
          state: known ? "FAILED_DEFINITE" : "RECONCILE_REQUIRED",
          providerStatusVerified: providerStatus,
          providerValueVerified: providerValue.toFixed(2),
          errorCode: known ? "PROVIDER_NOT_ELIGIBLE" : "PROVIDER_STATUS_UNKNOWN",
        });
        return prisma.onlinePaymentOperation.findUniqueOrThrow({ where: { id: operationId } });
      }
      if (toDecimal(providerValue).eq(targetValue)) {
        // Provedor já está no alvo → PUT count 0 → QR fresco + finalize.
        return verifyQrAndFinalize(operationId, asaasPaymentId, providerStatus, providerValue);
      }
      // Precisa PUT. Sem permissão de mutação → para em CLAIMED (recovery/flip pode continuar depois).
      if (!opts.allowMutation) {
        return op;
      }
      // ---- Autorização durável (doc 172 §22): commit ANTES do PUT, gate re-checado, transição atômica. ----
      const settings = await prisma.settings.findUnique({ where: { id: 1 }, select: { asaasEnabled: true } });
      if (!isUpdateValueMutationAllowed(settings)) {
        return op; // flag/global desligou entre o claim e agora → não autoriza (doc 172 §24). Fica CLAIMED.
      }
      const authorized = await prisma.onlinePaymentOperation.updateMany({
        where: { id: operationId, state: "CLAIMED" },
        data: { state: "PROVIDER_CALL_AUTHORIZED", providerCallAuthorizedAt: new Date() },
      });
      if (authorized.count !== 1) {
        // Outro processo já avançou; recarrega e segue como AUTHORIZED (GET-only).
        return advanceOperation(operationId, { allowMutation: false });
      }
      // doc 173 §5: janela authorize→PUT. Se o gate (flag OU global) desligou DEPOIS do commit de AUTHORIZED, NÃO
      // despacha o PUT (PUT=0). O estado permanece PROVIDER_CALL_AUTHORIZED (autorização durável já ocorreu) — nunca
      // volta a CLAIMED/FAILED_DEFINITE; o próximo passo é recovery GET-only (fail-closed/recuperável).
      const gateBeforePut = await prisma.settings.findUnique({ where: { id: 1 }, select: { asaasEnabled: true } });
      if (!isUpdateValueMutationAllowed(gateBeforePut)) {
        return prisma.onlinePaymentOperation.findUniqueOrThrow({ where: { id: operationId } });
      }
      // ---- ÚNICO PUT desta operação. Fora de qualquer TX. ----
      const put = await updateAsaasPaymentValue(asaasPaymentId, Number(targetValue.toFixed(2)));
      if (!put.ok) {
        // PUT foi enviado; qualquer falha é ambígua (doc 172 §13/§27). Nunca retry cego → GET-only decide.
        await setOpState(operationId, {
          errorCode: `PUT_${put.status || "NETWORK"}`,
          errorDetail: put.error.slice(0, 200),
          providerResponseAt: new Date(),
        });
      }
      // Resposta do PUT nunca é verdade final (doc 172 §17/§26): sempre verificar por GET.
      return verifyViaGet(operationId, asaasPaymentId, targetValue);
    }
    default:
      return op;
  }
}

// ---------- Entradas públicas (actions) ----------

/** "Atualizar cobrança" (ADMIN) — claim + sync completo. Gate composto exigido. */
export async function updateStaleChargeForSale(saleId: string, userId: string): Promise<OnlinePaymentOperation> {
  const claim = await claimUpdateValueOperation(saleId, userId);
  return advanceOperation(claim.operationId, { allowMutation: true });
}

/**
 * "Verificar estado" (ADMIN) — recovery GET-only de uma operação existente. Funciona MESMO com o gate desligado
 * (doc 172 §39): nunca autoriza PUT novo, mas pode finalizar por GET/QR (allowMutation=false).
 */
export async function verifyOperation(operationId: string): Promise<OnlinePaymentOperation> {
  return advanceOperation(operationId, { allowMutation: false });
}
