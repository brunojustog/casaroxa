/**
 * Orquestração de pagamento online (Asaas).
 *
 * Subjects suportados:
 *  - Sale (pedido) — PIX ou CREDIT_CARD
 *  - "Rifa cesta"  — N RaffleEntries reservadas de uma vez (1 PIX só)
 *
 * Fluxo de rifa:
 *   1. raffle.service.reserveRaffleNumbersForPurchase cria N entries
 *      confirmed=false retornando entryIds + totalCents.
 *   2. payment.service.initiateOnlinePayment({ raffleEntryIds, raffleId,
 *      customerId, valueCents }) cria 1 OnlinePayment + linka as entries
 *      via RaffleEntry.onlinePaymentId.
 *   3. Webhook PAYMENT_RECEIVED → confirmRaffleEntriesFromPayment marca
 *      todas confirmed=true + WhatsApp.
 *   4. Webhook OVERDUE/CANCELLED → releasePendingRaffleEntries deleta as
 *      pendentes (libera os números).
 */
import {
  OnlinePaymentBillingType,
  OnlinePaymentStatus,
  Prisma,
  SaleStatus,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BusinessError } from "@/server/auth-helpers";
import {
  createAsaasCustomer,
  createAsaasPayment,
  getAsaasPixQrCode,
  isAsaasConfigured,
  listAsaasPaymentsByExternalReference,
  mapAsaasStatus,
  payAsaasPaymentWithCreditCard,
  updateAsaasCustomer,
  updateAsaasPaymentBillingType,
  type AsaasCreditCard,
  type AsaasCreditCardHolderInfo,
} from "./asaas.service";
import { sendText } from "./whatsapp.service";
import { sendPushToAllUsers } from "./push.service";
import {
  confirmRaffleEntriesFromPayment,
  releasePendingRaffleEntries,
} from "./raffle.service";
import { concludeSaleCore, readCurrentPayableLocked } from "./sales.service";
import {
  computeBasePayable,
  computeRemaining,
  classifyOnlineChargeAmounts,
  isStalePayableCharge,
  formatPayableBRL as brl,
  type OnlineChargeMismatch,
  type OnlineChargeMismatchType,
} from "@/domain/payable";
import { toDecimal } from "@/lib/decimal";
import { NON_TERMINAL_OPERATION_STATES } from "@/domain/payment-operation";
import {
  ChargeUpdatingError,
  ChargeReconciliationRequiredError,
  CHARGE_UPDATING_MESSAGE,
  CHARGE_RECONCILIATION_MESSAGE,
} from "./payment-operation.service";
import {
  ensureProviderMismatchCase,
  ensureCancelledProviderReceiptCase,
} from "./payment-reconciliation.service";

// PAY-13 (doc 149) — erros humanos da iniciação. Subclasses de BusinessError: a rota pública devolve `code`
// para a UI derivar o estado sem depender do texto.
/** Cobrança PENDING cujo valor ≠ valor atual da venda: NÃO é reutilizável (nem QR nem link antigos). */
export class StaleChargeError extends BusinessError {
  readonly code = "STALE_CHARGE" as const;
}
/** Pagamento já RECEBIDO para venda ainda ABERTA (valor divergente): em conferência — nunca pedir novo pagamento. */
export class PaymentUnderReviewError extends BusinessError {
  readonly code = "UNDER_REVIEW" as const;
}
export const PAY13_STALE_CHARGE_MESSAGE =
  "Esta cobrança foi gerada antes da última alteração do pedido e não pode mais ser utilizada. Fale com a Casa Roxa pelo WhatsApp para receber uma nova cobrança.";
export const PAY13_UNDER_REVIEW_MESSAGE =
  "Pagamento recebido. Seu pedido está em conferência pela Casa Roxa — não realize outro pagamento.";

// PAY-13a (schema58, doc 155) — estados da iniciação expostos ao cliente. Nunca resultam em novo POST ao provedor.
/** Claim em voo (outra requisição está criando a cobrança) ou ausência ainda não conclusiva: aguardar e repetir. */
export class ChargeCreatingError extends BusinessError {
  readonly code = "CHARGE_CREATING" as const;
}
/** Desfecho externo ambíguo ou >1 cobrança para a mesma tentativa: reconciliação administrativa; nunca pagar de novo. */
export class ChargeReconcileError extends BusinessError {
  readonly code = "CHARGE_RECONCILE" as const;
}
export const PAY13A_CHARGE_CREATING_MESSAGE =
  "Sua cobrança está sendo gerada. Aguarde alguns segundos e tente novamente.";
export const PAY13A_CHARGE_RECONCILE_MESSAGE =
  "Não conseguimos confirmar a cobrança com o banco. Nossa equipe vai verificar — não realize outro pagamento.";
/**
 * Janela em que uma claim CLAIMED é considerada "em voo" (HTTP do provedor tem timeout de 20 s + TX2). Depois dela a
 * claim entra em reconciliação (consulta por externalReference). É apenas o MOMENTO de iniciar a consulta — nunca uma
 * autorização para criar cobrança (doc 156: nenhuma quantidade de tempo prova inexistência no provedor).
 */
export const CLAIM_IN_FLIGHT_GRACE_MS = 45_000;
/** Kill switch server-side (doc 156): `Settings.asaasEnabled=false` bloqueia NOVAS iniciações (POST ao provedor); reuso de
 *  cobrança ACTIVE, recovery/reconciliação, status e webhook continuam. Linha de Settings ausente ⇒ fail-closed (negado). */
export class InitiationDisabledError extends BusinessError {
  readonly code = "INITIATION_DISABLED" as const;
}
export const PAY13A_INITIATION_DISABLED_MESSAGE =
  "Pagamento online temporariamente indisponível. Fale com a Casa Roxa pelo WhatsApp para combinar o pagamento.";
function assertInitiationEnabled(settings: { asaasEnabled: boolean } | null): void {
  if (settings?.asaasEnabled !== true) throw new InitiationDisabledError(PAY13A_INITIATION_DISABLED_MESSAGE);
}
import { isValidCpfOrCnpj } from "@/lib/cpf-cnpj";

/** Erro vindo do Asaas significa que o CPF/CNPJ é ruim de verdade. */
function isAsaasCpfError(msg: string): boolean {
  const m = msg.toLowerCase();
  return m.includes("cpf") || m.includes("cnpj");
}

const DEFAULT_TTL_HOURS = 24;
/** Asaas exige R$ 5,00 mínimo por cobrança (PIX ou cartão). */
const ASAAS_MIN_VALUE_CENTS = 500;

export class NeedCpfError extends BusinessError {
  constructor() {
    super("Precisamos do seu CPF pra emitir a cobrança. Informe abaixo.");
    this.name = "NeedCpfError";
  }
}

async function getOrCreateAsaasCustomer(
  customerId: string,
  cpfCnpjOverride?: string,
): Promise<{ asaasCustomerId: string }> {
  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      asaasCustomerId: true,
      cpfCnpj: true,
    },
  });
  if (!customer) throw new BusinessError("Cliente não encontrado.");

  const cpfCnpj = cpfCnpjOverride ?? customer.cpfCnpj;
  if (!cpfCnpj) {
    throw new NeedCpfError();
  }
  // Valida DV antes de mandar pro Asaas. Se o que está salvo no DB é
  // inválido, limpa e pede de novo.
  if (!isValidCpfOrCnpj(cpfCnpj)) {
    if (customer.cpfCnpj) {
      await prisma.customer.update({
        where: { id: customer.id },
        data: { cpfCnpj: null },
      });
    }
    throw new NeedCpfError();
  }

  if (cpfCnpjOverride && cpfCnpjOverride !== customer.cpfCnpj) {
    // PAY-03: o CPF/CNPJ só pode ser PREENCHIDO quando ainda está nulo. Nunca
    // sobrescrever um valor já cadastrado e divergente — isso evita (a) IDOR de
    // escrita (terceiro com o id do recurso corromper o dado fiscal de outro
    // cliente) e (b) troca acidental silenciosa. Correção de um CPF já salvo
    // exige um fluxo dedicado com a loja, não este caminho público.
    if (customer.cpfCnpj) {
      throw new BusinessError(
        "O CPF/CNPJ informado diverge do já cadastrado neste contato. Por segurança não alteramos automaticamente — fale com a loja para corrigir.",
      );
    }
    await prisma.customer.update({
      where: { id: customer.id },
      data: { cpfCnpj: cpfCnpjOverride },
    });
  }

  if (customer.asaasCustomerId) {
    const updated = await updateAsaasCustomer(customer.asaasCustomerId, {
      cpfCnpj,
      phone: customer.phone,
      email: customer.email,
    });
    if (!updated.ok) {
      // Asaas reclamou de CPF/CNPJ — limpa e pede novamente
      if (isAsaasCpfError(updated.error)) {
        await prisma.customer.update({
          where: { id: customer.id },
          data: { cpfCnpj: null },
        });
        throw new NeedCpfError();
      }
      throw new BusinessError(
        `Falha ao atualizar cliente no Asaas: ${updated.error}`,
      );
    }
    return { asaasCustomerId: customer.asaasCustomerId };
  }

  const created = await createAsaasCustomer({
    name: customer.name,
    phone: customer.phone,
    email: customer.email,
    cpfCnpj,
  });
  if (!created.ok) {
    if (isAsaasCpfError(created.error)) {
      await prisma.customer.update({
        where: { id: customer.id },
        data: { cpfCnpj: null },
      });
      throw new NeedCpfError();
    }
    throw new BusinessError(
      `Falha ao criar cliente no Asaas: ${created.error}`,
    );
  }

  await prisma.customer.update({
    where: { id: customer.id },
    data: { asaasCustomerId: created.customerId },
  });

  return { asaasCustomerId: created.customerId };
}

export type InitiateOnlinePaymentResult = {
  paymentId: string;
  billingType: OnlinePaymentBillingType;
  status: OnlinePaymentStatus;
  pixPayload?: string | null;
  pixQrCodeBase64?: string | null;
  invoiceUrl?: string | null;
  value: number;
  dueDate: Date;
};

type InitiateInput =
  | {
      kind: "sale";
      saleId: string;
      billingType: OnlinePaymentBillingType;
      cpfCnpj?: string;
      /** PAY-03: cliente autenticado que inicia o pagamento (posse). */
      actingCustomerId?: string | null;
    }
  | {
      kind: "raffle";
      raffleId: string;
      customerId: string;
      entryIds: string[];
      valueCents: number;
      description: string;
      cpfCnpj?: string;
      /** RIFA PAGA: indicador (cookie ref) — ganha número-bônus quando este pagamento confirma. */
      raffleReferrerCustomerId?: string | null;
    };

export async function initiateOnlinePayment(
  input: InitiateInput,
): Promise<InitiateOnlinePaymentResult> {
  if (!isAsaasConfigured()) {
    throw new BusinessError(
      "Pagamento online não configurado. Avise o administrador da Casa Roxa.",
    );
  }
  if (input.kind === "sale") {
    return initiateSalePayment(input);
  }
  return initiateRafflePayment(input);
}

async function initiateSalePayment(input: {
  saleId: string;
  billingType: OnlinePaymentBillingType;
  cpfCnpj?: string;
  actingCustomerId?: string | null;
}): Promise<InitiateOnlinePaymentResult> {
  const sale = await prisma.sale.findUnique({
    where: { id: input.saleId },
    select: {
      id: true,
      number: true,
      status: true,
      totalRevenue: true,
      couponDiscount: true,
      totalPaid: true,
      customerId: true,
      salesEventId: true,
      onlinePayment: {
        include: {
          // PAY-13b1 (doc 172 §11): operações NÃO-terminais bloqueiam exposição, mesmo com value == currentPayable.
          operations: { where: { state: { in: [...NON_TERMINAL_OPERATION_STATES] } }, select: { state: true } },
        },
      },
    },
  });
  if (!sale) throw new BusinessError("Pedido não encontrado.");
  // DATA-013 (Opção 1): pré-venda (Sale vinculada a SalesEvent) é paga NA RETIRADA
  // — nunca inicia pagamento online, em NENHUM método (PIX/cartão/qualquer um que
  // passe por aqui). Rejeita ANTES de tocar no provider ou criar/retornar
  // OnlinePayment, fechando o cenário cleanup×late-payment por construção.
  if (sale.salesEventId) {
    throw new BusinessError("Pré-vendas são pagas na retirada.");
  }
  // PAY-03: posse explícita — cliente autenticado ≠ dono do pedido é negado.
  if (
    sale.customerId &&
    input.actingCustomerId &&
    input.actingCustomerId !== sale.customerId
  ) {
    throw new BusinessError("Você não tem acesso a este pedido.");
  }
  if (sale.status === SaleStatus.CANCELADA) {
    throw new BusinessError("Pedido cancelado — não pode pagar.");
  }
  // DATA-034 / PAY-13 / PAY-13-REMAINING (doc 193) / CANONICALIZATION (doc 194 §7): `currentPayable` = valor AINDA
  // DEVIDO agora = basePayable (Σ itens − cupom) − Σ recebidos, pela MESMA fórmula canônica `computeRemaining`. Aqui a
  // origem de "pago" é o CACHE `Sale.totalPaid` (leitura fora de lock, pré-checagem fail-early): é PROVADAMENTE igual a
  // Σ SalePayment.amount em todo commit — `recomputeSaleTotals` é o único writer de `totalPaid` e roda na mesma tx de
  // cada um dos 3 mutadores de SalePayment (doc 194 §8). O valor AUTORITATIVO da cobrança é relido sob lock a partir
  // dos FACTS em `readCurrentPayableLocked` (TX1 :461). Desconto explícito NÃO entra (doc 194 §3/§4: manual-only).
  const currentPayable = computeRemaining({
    basePayable: computeBasePayable({ totalRevenue: sale.totalRevenue, couponDiscount: sale.couponDiscount }),
    currentPaid: sale.totalPaid ?? 0,
  });
  if (sale.onlinePayment && sale.onlinePayment.initiationState === "ACTIVE") {
    const { operations: openOps, ...pBase } = sale.onlinePayment;
    let p = pBase;
    const asaasPaymentId = requireProviderId(p);

    // PAY-13 §15: pagamento já recebido mas a venda continua ABERTA (valor divergente detectado pelo webhook) →
    // em conferência. Nunca devolver QR/link nem induzir novo pagamento. providerCalls = 0.
    if (
      (p.status === OnlinePaymentStatus.RECEIVED || p.status === OnlinePaymentStatus.CONFIRMED) &&
      sale.status === SaleStatus.ABERTA
    ) {
      throw new PaymentUnderReviewError(PAY13_UNDER_REVIEW_MESSAGE);
    }
    // PAY-13 §14 + PAY-13b1a (doc 168): cobrança obsoleta AINDA PAGÁVEL (PENDING **ou OVERDUE**, value ≠ currentPayable)
    // NÃO é reutilizável — nega ANTES de qualquer chamada ao provedor (troca de billingType / refetch de QR) e NÃO
    // expõe o QR/link antigo. OVERDUE permanece pagável (QR 12 meses; OVERDUE→RECEIVED já visto), logo tem o mesmo
    // cuidado da PENDING. A sincronização in-place (PUT value + refresh de QR) fica para PAY-13b1/schema59.
    if (
      isStalePayableCharge({
        initiationState: p.initiationState,
        providerStatus: p.status,
        value: p.value,
        currentPayable,
      })
    ) {
      throw new StaleChargeError(PAY13_STALE_CHARGE_MESSAGE);
    }

    // PAY-13b1 (doc 172 §11/§19): operação externa NÃO-terminal aberta ⇒ cobrança indisponível, INDEPENDENTE de
    // value == currentPayable (o provedor pode ter divergido do local durante um sync incompleto). Nunca QR/link/create.
    const openOp = openOps[0];
    if (openOp) {
      if (openOp.state === "RECONCILE_REQUIRED" || openOp.state === "FINALIZATION_PENDING") {
        throw new ChargeReconciliationRequiredError(CHARGE_RECONCILIATION_MESSAGE);
      }
      throw new ChargeUpdatingError(CHARGE_UPDATING_MESSAGE);
    }

    // Cobrança PENDENTE mas o cliente trocou de método (ex.: clicou em
    // Cartão, mudou de ideia e quer PIX): atualiza o billingType no Asaas
    // e re-hidrata os dados. Sem isso o PIX ficava sem QR pra sempre.
    if (
      p.status === OnlinePaymentStatus.PENDING &&
      p.billingType !== input.billingType
    ) {
      const updated = await updateAsaasPaymentBillingType(
        asaasPaymentId,
        input.billingType === "CREDIT_CARD" ? "CREDIT_CARD" : "PIX",
      );
      if (updated.ok) {
        p = await prisma.onlinePayment.update({
          where: { id: p.id },
          data: {
            billingType: input.billingType,
            invoiceUrl: updated.payment.invoiceUrl ?? p.invoiceUrl,
            // QR antigo não vale mais pro novo tipo — rebusca abaixo se PIX.
            pixPayload: null,
            pixQrCodeBase64: null,
          },
        });
      }
    }

    // PIX pendente sem QR salvo (busca falhou na criação ou acabou de
    // trocar de método): tenta buscar de novo e persiste.
    if (
      p.status === OnlinePaymentStatus.PENDING &&
      p.billingType === "PIX" &&
      !p.pixPayload
    ) {
      const qr = await getAsaasPixQrCode(asaasPaymentId);
      if (qr.ok) {
        p = await prisma.onlinePayment.update({
          where: { id: p.id },
          data: {
            pixPayload: qr.qr.payload,
            pixQrCodeBase64: qr.qr.encodedImage,
          },
        });
      }
    }

    return toInitiateResult(p);
  }
  if (!sale.customerId) {
    throw new BusinessError(
      "Pedido sem cliente identificado. Identifique-se pelo WhatsApp primeiro.",
    );
  }

  // ---------------------------------------------------------------------------------------------------------------
  // PAY-13a (schema58, doc 155) — CLAIM DURÁVEL ANTES DO HTTP.
  //   TX1: lock da Sale → currentPayable → tentativa existente? → cria/reativa a claim (CLAIMED, asaasPaymentId NULL,
  //        externalReference = id da própria tentativa) → COMMIT.
  //   HTTP: POST /v3/payments com externalReference = claim.id — NENHUMA transação aberta.
  //   TX2: relê a claim (ainda CLAIMED?) → grava identidade/QR/status → ACTIVE (providerBoundAt) → COMMIT.
  //   Desfechos: 4xx com corpo (DEFINITE) → FAILED_BEFORE_CREATE (retry permitido); timeout/5xx/rede (AMBIGUOUS) →
  //   RECONCILE_REQUIRED (novo POST proibido até o recovery por externalReference decidir 0 / 1 / >1).
  //   Concorrência: o lock da Sale serializa as TX1; `saleId @unique` é o backstop do banco. O perdedor encontra a
  //   claim recente e devolve CHARGE_CREATING (409) sem tocar o provedor.
  // ---------------------------------------------------------------------------------------------------------------
  const existing = sale.onlinePayment;
  if (existing && existing.initiationState !== "ACTIVE") {
    const outcome = await recoverOrGateClaim(existing, sale.id);
    if (outcome.kind === "bound") return toInitiateResult(outcome.row);
    // outcome.kind === "reclaimable": cai para a criação abaixo (mesma linha, FAILED_BEFORE_CREATE → CLAIMED)
  }

  // Pré-validação do valor (leitura fora do lock, só para falhar cedo sem tocar o provedor/cliente);
  // a TX1 revalida o valor autoritativo sob o lock da Sale.
  const preValue = Number(currentPayable.toFixed(2));
  if (preValue <= 0) throw new BusinessError("Valor do pedido inválido pra cobrança online.");
  if (preValue * 100 < ASAAS_MIN_VALUE_CENTS) {
    throw new BusinessError("Valor mínimo de cobrança é R$ 5,00 (regra do banco).");
  }

  // Kill switch (doc 156): novas iniciações negadas com `asaasEnabled=false` — ANTES de tocar cliente/provedor.
  const settings = await prisma.settings.findUnique({
    where: { id: 1 },
    select: { asaasPaymentTtlHours: true, asaasEnabled: true },
  });
  assertInitiationEnabled(settings);
  const { asaasCustomerId } = await getOrCreateAsaasCustomer(
    sale.customerId,
    input.cpfCnpj,
  );
  const ttlHours = settings?.asaasPaymentTtlHours ?? DEFAULT_TTL_HOURS;
  const dueDate = new Date(Date.now() + ttlHours * 60 * 60 * 1000);
  const billingType = input.billingType;

  // ---- TX1: claim durável (sem I/O externo) ----
  const claim = await prisma.$transaction(async (tx) => {
    const cur = await readCurrentPayableLocked(tx, sale.id); // SELECT … FOR UPDATE na Sale
    if (cur.status !== SaleStatus.ABERTA) {
      throw new BusinessError("Pedido não está aberto para pagamento.");
    }
    const value = Number(cur.currentPayable.toFixed(2));
    if (value <= 0) throw new BusinessError("Valor do pedido inválido pra cobrança online.");
    if (value * 100 < ASAAS_MIN_VALUE_CENTS) {
      throw new BusinessError("Valor mínimo de cobrança é R$ 5,00 (regra do banco).");
    }
    const row = await tx.onlinePayment.findUnique({ where: { saleId: sale.id } });
    if (row) {
      if (row.initiationState !== "FAILED_BEFORE_CREATE") {
        // Outra requisição ganhou a corrida (ou virou ACTIVE/ambígua entre a leitura e o lock): nunca POSTar.
        return { row, fresh: false as const };
      }
      // Retry após falha definitiva: mesma linha e mesma externalReference (= id) — segura porque a tentativa
      // anterior comprovadamente NÃO criou cobrança (4xx com corpo, ou recovery que provou 0 objetos).
      const re = await tx.onlinePayment.update({
        where: { id: row.id },
        data: {
          initiationState: "CLAIMED",
          claimedAt: new Date(),
          initiationError: null,
          value,
          billingType,
          dueDate,
          asaasCustomerId,
          status: OnlinePaymentStatus.PENDING,
          invoiceUrl: null,
          pixPayload: null,
          pixQrCodeBase64: null,
        },
      });
      return { row: re, fresh: true as const };
    }
    const created = await tx.onlinePayment.create({
      data: {
        saleId: sale.id,
        customerId: sale.customerId!,
        asaasPaymentId: null,
        asaasCustomerId,
        billingType,
        value,
        status: OnlinePaymentStatus.PENDING,
        dueDate,
        initiationState: "CLAIMED",
        claimedAt: new Date(),
      },
    });
    // Correlação pré-HTTP = o próprio id (cuid gerado no create). Persistida ANTES de qualquer chamada externa.
    const withRef = await tx.onlinePayment.update({
      where: { id: created.id },
      data: { externalReference: created.id },
    });
    return { row: withRef, fresh: true as const };
  });
  if (!claim.fresh) {
    // Perdedor da corrida: relê o estado canônico e devolve algo seguro (nunca um segundo POST).
    const outcome = await recoverOrGateClaim(claim.row, sale.id);
    if (outcome.kind === "bound") return toInitiateResult(outcome.row);
    throw new ChargeCreatingError(PAY13A_CHARGE_CREATING_MESSAGE);
  }

  return createProviderChargeForClaim(claim.row, {
    asaasCustomerId,
    billingType,
    description: `Casa Roxa — Pedido #${sale.number}`,
  });
}

/** Resultado padronizado devolvido ao cliente (público/cartão). */
function toInitiateResult(p: {
  id: string;
  billingType: OnlinePaymentBillingType;
  status: OnlinePaymentStatus;
  pixPayload: string | null;
  pixQrCodeBase64: string | null;
  invoiceUrl: string | null;
  value: Prisma.Decimal;
  dueDate: Date;
}): InitiateOnlinePaymentResult {
  return {
    paymentId: p.id,
    billingType: p.billingType,
    status: p.status,
    pixPayload: p.pixPayload,
    pixQrCodeBase64: p.pixQrCodeBase64,
    invoiceUrl: p.invoiceUrl,
    value: Number(p.value),
    dueDate: p.dueDate,
  };
}

function requireProviderId(p: { asaasPaymentId: string | null; initiationState: string }): string {
  if (!p.asaasPaymentId) {
    // Impossível por CHECK (ACTIVE ⇒ id); defesa em profundidade.
    throw new ChargeReconcileError(PAY13A_CHARGE_RECONCILE_MESSAGE);
  }
  return p.asaasPaymentId;
}

type ClaimRow = Prisma.OnlinePaymentGetPayload<Record<string, never>>;

/**
 * PAY-13a — HTTP + TX2 para uma claim CLAIMED já commitada. Nenhuma transação aberta durante o POST.
 */
async function createProviderChargeForClaim(
  claim: ClaimRow,
  ctx: { asaasCustomerId: string; billingType: OnlinePaymentBillingType; description: string },
): Promise<InitiateOnlinePaymentResult> {
  const asaasResult = await createAsaasPayment({
    customerId: ctx.asaasCustomerId,
    billingType: ctx.billingType === "CREDIT_CARD" ? "CREDIT_CARD" : "PIX",
    value: Number(claim.value),
    dueDate: claim.dueDate,
    description: ctx.description,
    externalReference: claim.externalReference ?? claim.id,
  });
  if (!asaasResult.ok) {
    if (asaasResult.kind === "DEFINITE_NO_CREATE") {
      // Evidência positiva de recusa ANTES de criar (400/401 com `errors[]` estruturado do Asaas, ou request não enviado):
      // retry permitido (mesma linha volta a CLAIMED na próxima iniciação).
      await prisma.onlinePayment.updateMany({
        where: { id: claim.id, initiationState: "CLAIMED" },
        data: { initiationState: "FAILED_BEFORE_CREATE", initiationError: `DEFINITE_NO_CREATE ${asaasResult.status} ${asaasResult.code ?? "-"}: ${asaasResult.error}`.slice(0, 500) },
      });
      throw new BusinessError(`Falha no Asaas: ${asaasResult.error}`);
    }
    // FAIL-CLOSED (doc 156): tudo o mais (timeout/rede/5xx/403/404/409/422/429/corpo desconhecido) — a cobrança PODE existir.
    // Bloqueia qualquer novo POST até a reconciliação por externalReference decidir (1 → bind); 0 NÃO libera.
    await prisma.onlinePayment.updateMany({
      where: { id: claim.id, initiationState: "CLAIMED" },
      data: { initiationState: "RECONCILE_REQUIRED", initiationError: `AMBIGUOUS ${asaasResult.status} ${asaasResult.code ?? "-"}: ${asaasResult.error}`.slice(0, 500) },
    });
    notifyInitiationException(claim, `desfecho ambíguo no provedor (${asaasResult.error})`);
    throw new ChargeReconcileError(PAY13A_CHARGE_RECONCILE_MESSAGE);
  }
  const bound = await bindProviderPayment(claim.id, asaasResult.payment, ctx.billingType);
  return toInitiateResult(bound);
}

/**
 * PAY-13a — TX2: persiste a identidade do provedor numa claim CLAIMED/RECONCILE_REQUIRED (bind normal ou tardio).
 * QR (PIX) é buscado ANTES da TX2 (I/O fora da transação); falha do QR não impede o bind (refetch no reuso).
 */
async function bindProviderPayment(
  claimId: string,
  payment: { id: string; status: string; invoiceUrl?: string },
  billingType: OnlinePaymentBillingType,
): Promise<ClaimRow> {
  let pixPayload: string | null = null;
  let pixQrCodeBase64: string | null = null;
  if (billingType === "PIX") {
    const qr = await getAsaasPixQrCode(payment.id);
    if (qr.ok) {
      pixPayload = qr.qr.payload;
      pixQrCodeBase64 = qr.qr.encodedImage;
    }
  }
  const bound = await prisma.$transaction(async (tx) => {
    const n = await tx.onlinePayment.updateMany({
      where: { id: claimId, initiationState: { in: ["CLAIMED", "RECONCILE_REQUIRED"] } },
      data: {
        asaasPaymentId: payment.id,
        status: mapAsaasStatus(payment.status),
        invoiceUrl: payment.invoiceUrl ?? null,
        pixPayload,
        pixQrCodeBase64,
        providerBoundAt: new Date(),
        initiationState: "ACTIVE",
        initiationError: null,
      },
    });
    if (n.count !== 1) {
      throw new ChargeReconcileError(PAY13A_CHARGE_RECONCILE_MESSAGE);
    }
    return tx.onlinePayment.findUniqueOrThrow({ where: { id: claimId } });
  });
  return bound;
}

/**
 * PAY-13a — tentativa existente NÃO ACTIVE: decide entre esperar (claim em voo), reconciliar pelo provedor
 * (externalReference = id) ou permitir re-claim (falha definitiva / ausência provada).
 *   CLAIMED recente (< CLAIM_IN_FLIGHT_GRACE_MS)        → CHARGE_CREATING (409), providerCalls 0.
 *   CLAIMED antigo / RECONCILE_REQUIRED                 → GET por externalReference:
 *       1 resultado → bind tardio (ACTIVE) · >1 → RECONCILE_REQUIRED + exceção (STOP) ·
 *       0 resultados → RECONCILE_REQUIRED permanece/entra; POST bloqueado indefinidamente (doc 156: GET vazio não
 *                      prova inexistência; só prova positiva — recusa documentada ou decisão administrativa — libera).
 *   FAILED_BEFORE_CREATE (só por DEFINITE_NO_CREATE)    → re-claim (mesma linha).
 * `asaasPaymentId IS NULL` nunca autoriza um novo POST por si só.
 */
async function recoverOrGateClaim(
  row: ClaimRow,
  saleId: string,
): Promise<{ kind: "bound"; row: ClaimRow } | { kind: "reclaimable" }> {
  if (row.initiationState === "ACTIVE") return { kind: "bound", row };
  if (row.initiationState === "FAILED_BEFORE_CREATE") return { kind: "reclaimable" };
  const ageMs = Date.now() - row.claimedAt.getTime();
  if (row.initiationState === "CLAIMED" && ageMs < CLAIM_IN_FLIGHT_GRACE_MS) {
    throw new ChargeCreatingError(PAY13A_CHARGE_CREATING_MESSAGE);
  }
  const ref = row.externalReference ?? row.id;
  const found = await listAsaasPaymentsByExternalReference(ref);
  if (!found.ok) {
    // Não conseguimos consultar: nada muda; nunca POSTar.
    throw new ChargeReconcileError(PAY13A_CHARGE_RECONCILE_MESSAGE);
  }
  const live = found.payments.filter((p) => !p.deleted);
  if (live.length === 1) {
    const bound = await bindProviderPayment(row.id, live[0], row.billingType);
    return { kind: "bound", row: bound };
  }
  if (live.length > 1 || found.payments.length > 1) {
    await prisma.onlinePayment.updateMany({
      where: { id: row.id, initiationState: { in: ["CLAIMED", "RECONCILE_REQUIRED"] } },
      data: { initiationState: "RECONCILE_REQUIRED", initiationError: `RECOVERY: ${found.payments.length} cobranças com externalReference=${ref}`.slice(0, 500) },
    });
    notifyInitiationException(row, `${found.payments.length} cobranças no provedor para a mesma tentativa`);
    throw new ChargeReconcileError(PAY13A_CHARGE_RECONCILE_MESSAGE);
  }
  // 0 resultados — FAIL-CLOSED (doc 156, R1): um GET vazio NÃO prova que a cobrança não existe (latência/consistência do
  // provedor, request despachado sem resposta). Nenhuma quantidade de tempo autoriza novo POST. A tentativa fica/vira
  // RECONCILE_REQUIRED até: (a) uma consulta futura devolver 1 (bind tardio) ou (b) decisão administrativa com prova
  // positiva de inexistência (fora deste GO). Notifica 1× na transição CLAIMED → RECONCILE_REQUIRED.
  const note = `RECOVERY: 0 cobranças com externalReference=${ref} após ${Math.round(ageMs / 1000)}s — inexistência NÃO provada; POST bloqueado`;
  if (row.initiationState === "CLAIMED") {
    const n = await prisma.onlinePayment.updateMany({
      where: { id: row.id, initiationState: "CLAIMED" },
      data: { initiationState: "RECONCILE_REQUIRED", initiationError: note.slice(0, 500) },
    });
    if (n.count === 1) notifyInitiationException(row, "claim sem confirmação do provedor e consulta por referência vazia");
  } else {
    await prisma.onlinePayment.updateMany({
      where: { id: row.id, initiationState: "RECONCILE_REQUIRED" },
      data: { initiationError: note.slice(0, 500) },
    });
  }
  void saleId;
  throw new ChargeReconcileError(PAY13A_CHARGE_RECONCILE_MESSAGE);
}

function notifyInitiationException(row: { id: string; saleId: string | null; value: Prisma.Decimal }, reason: string) {
  console.warn(`[PAY-13a] tentativa ${row.id} (venda ${row.saleId ?? "-"}) requer reconciliação: ${reason}`);
  sendPushToAllUsers({
    title: "Cobrança online precisa de reconciliação",
    body: `Tentativa ${row.id.slice(-8)} de ${brl(toDecimal(row.value))}: ${reason}. Não gere nova cobrança antes de conferir no Asaas (referência = id da tentativa).`,
    url: row.saleId ? `/vendas/${row.saleId}` : "/vendas",
  }).catch((e) => console.error("[payment] push admin PAY-13a:", e));
}

async function initiateRafflePayment(input: {
  raffleId: string;
  customerId: string;
  entryIds: string[];
  valueCents: number;
  description: string;
  cpfCnpj?: string;
  raffleReferrerCustomerId?: string | null;
}): Promise<InitiateOnlinePaymentResult> {
  // Rifa = sempre PIX. Recupera a "cesta" pra confirmar consistência.
  const entries = await prisma.raffleEntry.findMany({
    where: { id: { in: input.entryIds } },
    select: {
      id: true,
      number: true,
      confirmed: true,
      raffleId: true,
      customerId: true,
      onlinePaymentId: true,
    },
  });
  if (entries.length !== input.entryIds.length) {
    throw new BusinessError("Algum número da cesta não existe mais.");
  }
  if (entries.some((e) => e.raffleId !== input.raffleId)) {
    throw new BusinessError("Cesta tem números de rifas diferentes.");
  }
  if (entries.some((e) => e.customerId !== input.customerId)) {
    throw new BusinessError("Cesta tem números de clientes diferentes.");
  }
  if (entries.some((e) => e.confirmed)) {
    throw new BusinessError("Algum número já foi confirmado.");
  }

  // Asaas exige R$ 5 mínimo. Avisa cliente quantos números precisa.
  if (input.valueCents < ASAAS_MIN_VALUE_CENTS) {
    throw new BusinessError(
      `Valor mínimo de cobrança é R$ 5,00 (regra do banco). Selecione mais números pra completar.`,
    );
  }

  // Se TODOS já têm o mesmo payment vinculado, retorna idempotente.
  const allPaymentIds = new Set(entries.map((e) => e.onlinePaymentId));
  if (allPaymentIds.size === 1 && entries[0].onlinePaymentId) {
    const existing = await prisma.onlinePayment.findUnique({
      where: { id: entries[0].onlinePaymentId },
    });
    if (existing) {
      return {
        paymentId: existing.id,
        billingType: existing.billingType,
        status: existing.status,
        pixPayload: existing.pixPayload,
        pixQrCodeBase64: existing.pixQrCodeBase64,
        invoiceUrl: existing.invoiceUrl,
        value: Number(existing.value),
        dueDate: existing.dueDate,
      };
    }
  }

  const value = input.valueCents / 100;

  const { asaasCustomerId } = await getOrCreateAsaasCustomer(
    input.customerId,
    input.cpfCnpj,
  );

  const settings = await prisma.settings.findUnique({
    where: { id: 1 },
    select: { asaasPaymentTtlHours: true, asaasEnabled: true },
  });
  assertInitiationEnabled(settings); // kill switch (doc 156) — nenhuma cobrança nova com asaasEnabled=false
  const ttlHours = settings?.asaasPaymentTtlHours ?? DEFAULT_TTL_HOURS;
  const dueDate = new Date(Date.now() + ttlHours * 60 * 60 * 1000);

  const asaasResult = await createAsaasPayment({
    customerId: asaasCustomerId,
    billingType: "PIX",
    value,
    dueDate,
    description: input.description,
    externalReference: `raffle:${input.raffleId}`,
  });
  if (!asaasResult.ok) {
    throw new BusinessError(`Falha no Asaas: ${asaasResult.error}`);
  }
  const asaasPayment = asaasResult.payment;

  let pixPayload: string | null = null;
  let pixQrCodeBase64: string | null = null;
  const qr = await getAsaasPixQrCode(asaasPayment.id);
  if (qr.ok) {
    pixPayload = qr.qr.payload;
    pixQrCodeBase64 = qr.qr.encodedImage;
  }

  // Cria payment e vincula entries dentro de transação
  const created = await prisma.$transaction(async (tx) => {
    const p = await tx.onlinePayment.create({
      data: {
        raffleId: input.raffleId,
        customerId: input.customerId,
        // RIFA PAGA: indicador (se veio pelo link) — premiado quando este pagamento confirmar.
        raffleReferrerCustomerId:
          input.raffleReferrerCustomerId && input.raffleReferrerCustomerId !== input.customerId
            ? input.raffleReferrerCustomerId
            : null,
        asaasPaymentId: asaasPayment.id,
        asaasCustomerId,
        billingType: "PIX",
        value,
        status: mapAsaasStatus(asaasPayment.status),
        invoiceUrl: asaasPayment.invoiceUrl ?? null,
        pixPayload,
        pixQrCodeBase64,
        dueDate,
        // schema58: fluxo de rifa continua "create após POST" (fora do escopo PAY-13a); identidade já conhecida.
        initiationState: "ACTIVE",
        providerBoundAt: new Date(),
        externalReference: `raffle:${input.raffleId}`,
      },
    });
    await tx.raffleEntry.updateMany({
      where: { id: { in: input.entryIds } },
      data: { onlinePaymentId: p.id },
    });
    return p;
  });

  return {
    paymentId: created.id,
    billingType: created.billingType,
    status: created.status,
    pixPayload: created.pixPayload,
    pixQrCodeBase64: created.pixQrCodeBase64,
    invoiceUrl: created.invoiceUrl,
    value: Number(created.value),
    dueDate: created.dueDate,
  };
}

/**
 * Cria charge Asaas pra sinal de encomenda. Idempotente: se já existe
 * OnlinePayment vinculado ao OrderRequest, retorna ele. Sempre PIX.
 *
 * Pré-requisitos:
 *   - OrderRequest tem customerId (cliente cadastrado)
 *   - Customer tem cpfCnpj (Asaas exige)
 *   - depositRequiredCents >= ASAAS_MIN_VALUE_CENTS (R$ 5,00)
 */
export async function initiateOrderRequestDepositPayment(input: {
  orderRequestId: string;
  cpfCnpj?: string;
  /**
   * PAY-03: contexto de posse. `actingCustomerId` = cliente autenticado
   * (sessão) que está iniciando o pagamento, ou null p/ guest. Quando o
   * recurso já tem dono (`customerId`), um cliente autenticado DIFERENTE do dono
   * é negado (IDOR). Guest (sem sessão) é tolerado só porque o CPF alheio já
   * está protegido pelo hardening acima; a autorização forte de guest é o
   * access token de capability (ver 16-LOTE2-IMPLEMENTATION.md).
   */
  actingCustomerId?: string | null;
}): Promise<InitiateOnlinePaymentResult> {
  const req = await prisma.orderRequest.findUnique({
    where: { id: input.orderRequestId },
    select: {
      id: true,
      number: true,
      customerId: true,
      customerName: true,
      customerPhone: true,
      depositRequiredCents: true,
      depositPaidAt: true,
    },
  });
  if (!req) throw new BusinessError("Encomenda não encontrada.");
  // PAY-03: posse explícita — cliente autenticado que não é o dono do recurso
  // não pode agir sobre ele (não confiar no id não-enumerável como autorização).
  if (
    req.customerId &&
    input.actingCustomerId &&
    input.actingCustomerId !== req.customerId
  ) {
    throw new BusinessError("Você não tem acesso a esta encomenda.");
  }
  if (!req.depositRequiredCents || req.depositRequiredCents <= 0) {
    throw new BusinessError("Encomenda sem sinal configurado.");
  }
  if (req.depositPaidAt) {
    throw new BusinessError("Sinal já foi pago.");
  }

  // Fallback: encomendas antigas podem não ter customerId vinculado.
  // Tenta upsert pelo telefone do request agora.
  let customerId = req.customerId;
  if (!customerId) {
    try {
      const { upsertCustomerFromCheckout } = await import("./customer.service");
      customerId = await prisma.$transaction((tx) =>
        upsertCustomerFromCheckout(tx, {
          name: req.customerName,
          phone: req.customerPhone,
        }),
      );
      await prisma.orderRequest.update({
        where: { id: req.id },
        data: { customerId },
      });
    } catch {
      throw new BusinessError(
        "Não foi possível identificar o cliente. Confira seu telefone.",
      );
    }
  }
  if (req.depositRequiredCents < ASAAS_MIN_VALUE_CENTS) {
    throw new BusinessError(
      "Valor mínimo de cobrança é R$ 5,00 (regra do banco).",
    );
  }

  // Idempotência: se já existe payment, retorna
  const existing = await prisma.onlinePayment.findUnique({
    where: { orderRequestId: req.id },
  });
  if (existing) {
    return {
      paymentId: existing.id,
      billingType: existing.billingType,
      status: existing.status,
      pixPayload: existing.pixPayload,
      pixQrCodeBase64: existing.pixQrCodeBase64,
      invoiceUrl: existing.invoiceUrl,
      value: Number(existing.value),
      dueDate: existing.dueDate,
    };
  }

  const value = req.depositRequiredCents / 100;

  const { asaasCustomerId } = await getOrCreateAsaasCustomer(
    customerId,
    input.cpfCnpj,
  );

  const settings = await prisma.settings.findUnique({
    where: { id: 1 },
    select: { asaasPaymentTtlHours: true, asaasEnabled: true },
  });
  assertInitiationEnabled(settings); // kill switch (doc 156) — nenhuma cobrança nova com asaasEnabled=false
  const ttlHours = settings?.asaasPaymentTtlHours ?? DEFAULT_TTL_HOURS;
  const dueDate = new Date(Date.now() + ttlHours * 60 * 60 * 1000);

  const asaasResult = await createAsaasPayment({
    customerId: asaasCustomerId,
    billingType: "PIX",
    value,
    dueDate,
    description: `Casa Roxa — Sinal encomenda ER-${req.number}`,
    externalReference: `orderRequest:${req.id}`,
  });
  if (!asaasResult.ok) {
    throw new BusinessError(`Falha no Asaas: ${asaasResult.error}`);
  }
  const asaasPayment = asaasResult.payment;

  let pixPayload: string | null = null;
  let pixQrCodeBase64: string | null = null;
  const qr = await getAsaasPixQrCode(asaasPayment.id);
  if (qr.ok) {
    pixPayload = qr.qr.payload;
    pixQrCodeBase64 = qr.qr.encodedImage;
  }

  const created = await prisma.onlinePayment.create({
    data: {
      orderRequestId: req.id,
      customerId,
      asaasPaymentId: asaasPayment.id,
      asaasCustomerId,
      billingType: "PIX",
      value,
      status: mapAsaasStatus(asaasPayment.status),
      invoiceUrl: asaasPayment.invoiceUrl ?? null,
      pixPayload,
      pixQrCodeBase64,
      dueDate,
      // schema58: sinal de encomenda continua "create após POST" (fora do escopo PAY-13a); identidade já conhecida.
      initiationState: "ACTIVE",
      providerBoundAt: new Date(),
      externalReference: `orderRequest:${req.id}`,
    },
  });

  return {
    paymentId: created.id,
    billingType: created.billingType,
    status: created.status,
    pixPayload: created.pixPayload,
    pixQrCodeBase64: created.pixQrCodeBase64,
    invoiceUrl: created.invoiceUrl,
    value: Number(created.value),
    dueDate: created.dueDate,
  };
}

// ---------- Cartão transparente (Sale) ----------

/** Status do Asaas que significam "pagamento aprovado". */
const PAID_ASAAS_STATUSES = new Set(["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"]);

/**
 * Paga o pedido com cartão SEM sair do site (checkout transparente, padrão
 * IRC). A cobrança PENDENTE já deve existir (o front chama initiate antes);
 * se não existir, criamos aqui. Dados do cartão passam direto pro Asaas —
 * jamais persistidos ou logados.
 *
 * Aprovação imediata reusa handlePaymentWebhook (mesma lógica e idempotência
 * do webhook real, que chega depois e vira no-op).
 */
/** CEP da loja — fallback do endereço de fatura (negócio local, o Bruno
 *  optou por não pedir endereço do titular no formulário). */
const STORE_POSTAL_CODE = "17205010";

export async function paySaleWithCreditCard(input: {
  saleId: string;
  creditCard: AsaasCreditCard;
  /** Opcional — quando ausente, usamos CEP da loja + número do cadastro.
   *  O restante do titular (nome, CPF, e-mail, fone) vem do Customer. */
  billing?: { postalCode: string; addressNumber: string } | null;
  remoteIp?: string | null;
}): Promise<{ paid: boolean; status: OnlinePaymentStatus }> {
  const saleCustomer = await prisma.sale.findUnique({
    where: { id: input.saleId },
    select: {
      customer: {
        select: {
          name: true,
          phone: true,
          email: true,
          cpfCnpj: true,
          addressNumber: true,
        },
      },
    },
  });
  const customer = saleCustomer?.customer;
  if (!customer) {
    throw new BusinessError(
      "Pedido sem cliente identificado. Identifique-se pelo WhatsApp primeiro.",
    );
  }
  // O fluxo NEED_CPF garante o CPF antes do formulário de cartão aparecer.
  if (!customer.cpfCnpj) {
    throw new BusinessError(
      "CPF não encontrado no cadastro. Recarregue a página e informe o CPF.",
    );
  }

  const holderInfo: AsaasCreditCardHolderInfo = {
    name: input.creditCard.holderName || customer.name,
    email: customer.email?.trim() || "clientes@casaroxa.com.br",
    cpfCnpj: customer.cpfCnpj,
    postalCode: input.billing?.postalCode ?? STORE_POSTAL_CODE,
    addressNumber:
      input.billing?.addressNumber ?? customer.addressNumber?.trim() ?? "0",
    phone: customer.phone.replace(/\D/g, ""),
  };

  // Garante a cobrança (cria/converte pra CREDIT_CARD se preciso).
  await initiateOnlinePayment({
    kind: "sale",
    saleId: input.saleId,
    billingType: "CREDIT_CARD",
    cpfCnpj: holderInfo.cpfCnpj,
  });

  const payment = await prisma.onlinePayment.findUnique({
    where: { saleId: input.saleId },
    select: { id: true, asaasPaymentId: true, status: true },
  });
  if (!payment) throw new BusinessError("Cobrança não encontrada pro pedido.");
  if (
    payment.status === OnlinePaymentStatus.RECEIVED ||
    payment.status === OnlinePaymentStatus.CONFIRMED
  ) {
    throw new BusinessError("Este pedido já está pago. 🎉");
  }
  // PAY-13a: só uma tentativa ACTIVE (identidade do provedor persistida) pode ser paga com cartão.
  if (!payment.asaasPaymentId) {
    throw new ChargeCreatingError(PAY13A_CHARGE_CREATING_MESSAGE);
  }

  const result = await payAsaasPaymentWithCreditCard(payment.asaasPaymentId, {
    creditCard: input.creditCard,
    holderInfo,
    remoteIp: input.remoteIp,
  });
  if (!result.ok) {
    // Loga só a mensagem do Asaas — NUNCA dados do cartão.
    console.error(
      `[card] recusa/falha no pedido ${input.saleId}:`,
      result.error,
    );
    throw new BusinessError(
      result.error || "Cartão recusado. Confira os dados ou tente outro cartão.",
    );
  }

  // Reusa o fluxo do webhook (conclui venda + WhatsApp), idempotente.
  await handlePaymentWebhook({
    event: "PAYMENT_CONFIRMED",
    payment: { id: payment.asaasPaymentId, status: result.payment.status },
  });

  return {
    paid: PAID_ASAAS_STATUSES.has(result.payment.status),
    status: mapAsaasStatus(result.payment.status),
  };
}

// ---------- Consulta ----------

export async function getOnlinePaymentBySaleId(saleId: string) {
  return prisma.onlinePayment.findUnique({ where: { saleId } });
}

export async function getOnlinePaymentById(paymentId: string) {
  return prisma.onlinePayment.findUnique({ where: { id: paymentId } });
}

// ---------- Webhook handler ----------

export async function handlePaymentWebhook(payload: {
  event: string;
  payment?: { id: string; status: string; value?: number };
}): Promise<{ processed: boolean; reason?: string; amountMismatch?: OnlineChargeMismatchType }> {
  const asaasPaymentId = payload.payment?.id;
  if (!asaasPaymentId) {
    return { processed: false, reason: "Payload sem payment.id" };
  }

  const newStatus = mapAsaasStatus(payload.payment?.status ?? "");
  const isReceivedStatus = newStatus === "RECEIVED" || newStatus === "CONFIRMED";
  const isExpiredStatus = newStatus === "OVERDUE" || newStatus === "CANCELLED";

  // Transação: reivindica o recebimento de forma atômica (DATA-006) e conclui a
  // venda pela abstração única (DATA-007). Sem I/O externo aqui dentro.
  const outcome = await prisma.$transaction(async (tx) => {
    const local = await tx.onlinePayment.findUnique({
      where: { asaasPaymentId },
      include: {
        sale: { include: { customer: true } },
        raffleEntries: { select: { id: true, confirmed: true } },
        orderRequest: {
          select: { id: true, number: true, status: true, customerName: true, customerPhone: true },
        },
      },
    });
    if (!local) {
      return { processed: false as const, reason: "Payment não encontrado localmente" };
    }

    // DATA-006: só o PRIMEIRO webhook (sequencial ou concorrente) casa a
    // transição para recebido. Duplicatas → count 0 → isReceivedNow false.
    let isReceivedNow = false;
    if (isReceivedStatus) {
      const claim = await tx.onlinePayment.updateMany({
        where: { id: local.id, status: { notIn: ["RECEIVED", "CONFIRMED"] } },
        data: {
          status: newStatus,
          paidAt: new Date(),
          lastEventRaw: payload as unknown as Prisma.InputJsonValue,
        },
      });
      isReceivedNow = claim.count === 1;
      if (!isReceivedNow) {
        await tx.onlinePayment.update({
          where: { id: local.id },
          data: { lastEventRaw: payload as unknown as Prisma.InputJsonValue },
        });
      }
    } else {
      await tx.onlinePayment.update({
        where: { id: local.id },
        data: {
          status: newStatus,
          lastEventRaw: payload as unknown as Prisma.InputJsonValue,
        },
      });
    }

    const isExpiredNow =
      isExpiredStatus &&
      local.status !== "OVERDUE" &&
      local.status !== "CANCELLED";

    // Conclusão da venda online pela MESMA abstração do balcão (baixa estoque +
    // fidelidade + totais). closedById = null (não há operador). Idempotente.
    // OPS/EXT-02: a notificação de resgate (LOYALTY_REDEEM) é enfileirada dentro de
    // concludeSaleCore (mesma tx) — não precisamos mais capturar o loyalty aqui.
    // PAY-10 (doc 114): o FATO financeiro (RECEIVED) já foi registrado acima, sempre. A transição de NEGÓCIO da Sale
    // só acontece pela claim atômica de concludeSaleCore (status ABERTA). Se a venda foi cancelada (ou concluída) antes,
    // `concluded === false` — e é ESSE resultado (não uma pré-leitura) que decide os efeitos pós-tx: sem mensagem de
    // sucesso ao cliente, sem estoque/loyalty, e exceção de reconciliação visível ao administrativo. O webhook nunca
    // ressuscita/conclui uma venda cancelada; isso exige decisão administrativa explícita (F1).
    let saleConcludedNow = false;
    let saleStatusAfter: string | null = null;
    let amountMismatch: OnlineChargeMismatch | null = null;
    if (isReceivedNow && local.sale) {
      // PAY-13 (doc 149) — SAFE AUTO-SETTLEMENT: depois da claim da OnlinePayment, trava a Sale (FOR UPDATE, ordem
      // OnlinePayment → Sale) e relê `currentPayable` na MESMA tx. Só conclui se localChargeAmount == currentPayable
      // (e providerEventAmount == localChargeAmount quando o evento validado traz valor). Divergência → fato do
      // provedor já preservado acima; Sale intocada (0 estoque/fidelidade/SalePayment); exceção administrativa pós-tx.
      // PAY-10 tem precedência: venda NÃO ABERTA nunca entra na comparação — `concludeSaleCore` devolve `concluded=false`
      // e o caminho PAY-10 segue idêntico.
      const cur = await readCurrentPayableLocked(tx, local.sale.id);
      const ev = payload.payment?.value;
      amountMismatch =
        cur.status === SaleStatus.ABERTA
          ? classifyOnlineChargeAmounts({
              localChargeAmount: local.value,
              currentPayable: cur.currentPayable,
              providerEventAmount: typeof ev === "number" && Number.isFinite(ev) ? ev : null,
            })
          : null;
      if (amountMismatch) {
        saleStatusAfter = cur.status;
        // PAY-13 (schema61, doc 182 §27): valor divergente → case PROVIDER_AMOUNT_MISMATCH idempotente NA TX.
        // Aditivo à barreira fail-closed (não conclui a venda). ev pode ser null → observed = local.value.
        await ensureProviderMismatchCase(tx, {
          saleId: local.sale.id,
          onlinePaymentId: local.id,
          observed: typeof ev === "number" && Number.isFinite(ev) ? ev : local.value,
          expected: cur.currentPayable,
          occurredAt: new Date(),
        });
      } else {
        // R1 (doc 191): PAY-13 passou (local.value == cur.currentPayable) → contexto INTERNO do recibo do provedor.
        // amount = local.value (já validado, pré-recibo). concludeSaleCore cria o SalePayment source=PROVIDER após o claim.
        const res = await concludeSaleCore(tx, local.sale.id, {
          acceptedProviderSettlement: {
            onlinePaymentId: local.id,
            amount: local.value,
            billingType: local.billingType,
          },
        });
        saleConcludedNow = res.concluded;
        saleStatusAfter = res.closed.status;
        // PAY-10 (schema61, doc 182 §26): recibo do provedor numa venda NÃO concluída por já estar CANCELADA →
        // case CANCELLED_SALE_WITH_RECEIPT / ONLINE_PAYMENT idempotente. Fato do provedor preservado; venda intocada.
        if (!res.concluded && res.closed.status === SaleStatus.CANCELADA) {
          await ensureCancelledProviderReceiptCase(tx, {
            saleId: local.sale.id,
            onlinePaymentId: local.id,
            observed: local.value,
            occurredAt: new Date(),
          });
        }
      }
    } else if (isReceivedNow && local.orderRequest) {
      await tx.orderRequest.update({
        where: { id: local.orderRequest.id },
        data: { depositPaidAt: new Date() },
      });
    }

    return {
      processed: true as const,
      isReceivedNow,
      isExpiredNow,
      local,
      saleConcludedNow,
      saleStatusAfter,
      amountMismatch,
    };
  });

  if (!outcome.processed) return outcome;

  // ---- I/O externo e efeitos não-transacionais, FORA da transação ----
  const { local, isReceivedNow, isExpiredNow, saleConcludedNow, saleStatusAfter, amountMismatch } = outcome;
  if (isReceivedNow) {
    if (local.sale && amountMismatch) {
      // PAY-13 (doc 149): valor divergente — fato preservado (RECEIVED/paidAt/lastEventRaw), Sale ABERTA intocada,
      // ZERO sucesso ao cliente. Exceção derivável = OnlinePayment ∈ {RECEIVED, CONFIRMED} ∧ Sale.status = ABERTA ∧
      // value ≠ basePayable (banner em /vendas/<id>; público "em conferência"). Notificação 1× por OnlinePayment:
      // só o vencedor da claim (DATA-006) chega aqui — replay e CONFIRMED-após-RECEIVED dão count 0.
      const m = amountMismatch;
      console.warn(
        `[PAY-13] pagamento ${local.asaasPaymentId} ${local.status} para venda #${local.sale.number} com valor divergente (${m.type}): cobrança ${brl(m.localChargeAmount)} · valor atual ${brl(m.currentPayable)} · provedor ${m.providerEventAmount ? brl(m.providerEventAmount) : "—"} — venda NÃO concluída; requer reconciliação administrativa.`,
      );
      sendPushToAllUsers({
        title: "Pagamento online com valor divergente",
        body: `Venda #${local.sale.number}: cobrança ${brl(m.localChargeAmount)}, valor atual ${brl(m.currentPayable)}, provedor ${m.providerEventAmount ? brl(m.providerEventAmount) : "—"} (${m.type}). Venda NÃO concluída — requer conferência.`,
        url: `/vendas/${local.sale.id}`,
      }).catch((e) => console.error("[payment-webhook] push admin PAY-13:", e));
    } else if (local.sale && !saleConcludedNow) {
      // PAY-10: pagamento chegou para uma venda que NÃO estava ABERTA (cancelada antes, ou já concluída por outra via).
      // Fato financeiro preservado (RECEIVED/paidAt/lastEventRaw); Sale intocada; ZERO sucesso ao cliente; exceção
      // derivável = OnlinePayment ∈ {RECEIVED, CONFIRMED} ∧ Sale.status ≠ CONCLUIDA-por-este-evento. Sem refund automático.
      console.warn(
        `[PAY-10] pagamento ${local.asaasPaymentId} RECEIVED para venda #${local.sale.number} em status ${saleStatusAfter} — requer reconciliação administrativa (sem efeitos operacionais).`,
      );
      sendPushToAllUsers({
        title: "Pagamento recebido em venda não concluída",
        body: `Venda #${local.sale.number} está ${saleStatusAfter} e um pagamento online chegou depois. Requer reconciliação (estorno ou decisão administrativa).`,
        url: `/vendas/${local.sale.id}`,
      }).catch((e) => console.error("[payment-webhook] push admin PAY-10:", e));
    } else if (local.sale) {
      // PAYMENT_RECEIVED — responsabilidade do fluxo de pagamento (só quando ESTE evento concluiu a venda).
      if (local.sale.customer?.phone) {
        sendText({
          phone: local.sale.customer.phone,
          message: `✅ *Pagamento recebido!*\n\nPedido #${local.sale.number} — pagamento confirmado pela Casa Roxa. Já estamos preparando seu pedido. 🍗\n\nComprovante: https://casaroxa.com.br/pedido/${local.sale.id}/comprovante`,
          event: "PAYMENT_RECEIVED",
          toggleField: "whatsappNotifyPaymentReceived",
          customerId: local.sale.customerId,
          saleId: local.sale.id,
        }).catch((e) => console.error("[payment-webhook] whatsapp:", e));
      }
      // OPS/EXT-02: a notificação de resgate de fidelidade é enfileirada DENTRO de
      // `concludeSaleCore` (na tx da conclusão) — não mais enviada aqui.
    } else if (local.raffleId && local.raffleEntries.length > 0) {
      await confirmRaffleEntriesFromPayment(local.id);
    } else if (
      local.orderRequest &&
      (local.orderRequest.status === "CANCELADA" || local.orderRequest.status === "RECUSADA")
    ) {
      // PAY-10 (sinal): encomenda já cancelada/recusada — depositPaidAt registrado (fato), sem "Sinal recebido" ao cliente.
      console.warn(
        `[PAY-10] sinal ${local.asaasPaymentId} RECEIVED para encomenda ER-${local.orderRequest.number} em status ${local.orderRequest.status} — requer reconciliação administrativa.`,
      );
      sendPushToAllUsers({
        title: "Sinal recebido em encomenda cancelada/recusada",
        body: `Encomenda ER-${local.orderRequest.number} está ${local.orderRequest.status} e o sinal chegou depois. Requer reconciliação.`,
        url: `/encomendas/${local.orderRequest.id}`,
      }).catch((e) => console.error("[payment-webhook] push admin PAY-10 (sinal):", e));
    } else if (local.orderRequest) {
      sendText({
        phone: local.orderRequest.customerPhone,
        message: `✅ *Sinal recebido!*\n\nObrigado, ${local.orderRequest.customerName.split(/\s+/)[0]}! Confirmamos o sinal da encomenda ER-${local.orderRequest.number}. Já estamos planejando a produção.`,
        event: "PAYMENT_RECEIVED",
        toggleField: "whatsappNotifyPaymentReceived",
      }).catch((e) =>
        console.error("[payment-webhook order-request] whatsapp:", e),
      );
    }
  } else if (isExpiredNow && local.raffleId) {
    await releasePendingRaffleEntries(local.id);
  }

  return amountMismatch ? { processed: true, amountMismatch: amountMismatch.type } : { processed: true };
}
