// PAY-13b1 (schema59, docs 171/172) — domínio PURO da operação externa UPDATE_VALUE. ZERO Prisma.
// Fonte canônica de: classificação terminal/não-terminal, monotonicidade de status do provedor,
// normalização do fato do provedor (primitiva compartilhada webhook × GET), classificação conservadora
// da falha do PUT e leitura do feature flag dedicado.
import { Prisma } from "@prisma/client";
import type { OnlinePaymentStatus, OnlinePaymentOperationState } from "@prisma/client";

type Decimal = Prisma.Decimal;
type DecimalLike = Prisma.Decimal | number | string;
const toDecimal = (v: DecimalLike): Decimal => new Prisma.Decimal(v);

// ---------- Classificação de estados (doc 172 §6/§10) — fonte única ----------

/** Estados NÃO-terminais: enquanto QUALQUER um existe, a cobrança não é exposta (doc 172 §11/§19). */
export const NON_TERMINAL_OPERATION_STATES: readonly OnlinePaymentOperationState[] = [
  "CLAIMED",
  "PROVIDER_CALL_AUTHORIZED",
  "FINALIZATION_PENDING",
  "RECONCILE_REQUIRED",
] as const;

const NON_TERMINAL_SET = new Set<string>(NON_TERMINAL_OPERATION_STATES);

export function isNonTerminalOperationState(state: OnlinePaymentOperationState | string): boolean {
  return NON_TERMINAL_SET.has(state);
}

export function isTerminalOperationState(state: OnlinePaymentOperationState | string): boolean {
  return !NON_TERMINAL_SET.has(state);
}

// ---------- Feature flag dedicado (doc 172 §1, GO §10) ----------

/**
 * `PAYMENT_UPDATE_VALUE_ENABLED` — flag de ambiente, SÓ o literal "true" habilita.
 * Ausente / qualquer outro valor → desabilitado (hard rule; nunca default true).
 */
export function isUpdateValueFeatureEnabled(): boolean {
  return process.env.PAYMENT_UPDATE_VALUE_ENABLED === "true";
}

/**
 * Gate COMPOSTO da mutação UPDATE_VALUE (doc 172 §1/§2, GO §11):
 * exige o kill switch global do Asaas ligado E a feature dedicada ligada.
 * NÃO gateia leitura/recovery GET-only/exposição — só a criação de operação e a autorização de PUT.
 */
export function isUpdateValueMutationAllowed(settings: { asaasEnabled?: boolean } | null): boolean {
  return settings?.asaasEnabled === true && isUpdateValueFeatureEnabled();
}

// ---------- Elegibilidade da cobrança (doc 172 §8) ----------

const PAYABLE_PROVIDER_STATUSES = new Set<string>(["PENDING", "OVERDUE"]);

/** Status do provedor em que um PUT de valor é permitido (aguardando pagamento). */
export function isProviderValueUpdatable(providerStatus: string): boolean {
  return PAYABLE_PROVIDER_STATUSES.has(providerStatus);
}

// ---------- Monotonicidade de status (doc 172 §8, GO §20) ----------
// Rede de força do FATO financeiro. NÃO é uma ordem total inventada: os ranks só codificam os invariantes
// provados — SETTLED nunca é rebaixado por OPEN; REFUNDED nunca é apagado por OPEN/SETTLED. Pares sem
// dominância clara caem em "preserve + reconcile".

const STATUS_RANK: Record<string, number> = {
  PENDING: 1,
  OVERDUE: 1, // OPEN (fraco); PENDING↔OVERDUE são laterais (mesmo rank)
  FAILED: 2,
  CANCELLED: 2,
  RECEIVED: 3,
  CONFIRMED: 3, // SETTLED
  REFUNDED: 4, // REVERSED (evento mais tardio; nunca apagado por dado antigo)
};

const OPEN_STATUSES = new Set<string>(["PENDING", "OVERDUE"]);

/**
 * Decide o status a persistir dado o já persistido e o verificado por um GET, sem rebaixar um fato mais forte.
 * - igual → verificado (no-op).
 * - ambos OPEN (PENDING/OVERDUE) → verificado (lateral seguro).
 * - upgrade estrito (rank verificado > persistido) → verificado.
 * - qualquer outro (downgrade ou lateral não comprovável) → PRESERVA o persistido e `regressed=true` (reconciliar).
 */
export function resolveMonotonicStatus(
  persisted: OnlinePaymentStatus,
  verified: OnlinePaymentStatus,
): { status: OnlinePaymentStatus; regressed: boolean } {
  if (persisted === verified) return { status: verified, regressed: false };
  if (OPEN_STATUSES.has(persisted) && OPEN_STATUSES.has(verified)) {
    return { status: verified, regressed: false };
  }
  const rp = STATUS_RANK[persisted] ?? 0;
  const rv = STATUS_RANK[verified] ?? 0;
  if (rv > rp) return { status: verified, regressed: false };
  // downgrade, lateral entre classes diferentes, ou status desconhecido → preserva o mais forte + reconcilia.
  return { status: persisted, regressed: true };
}

// ---------- Normalização do fato do provedor (primitiva compartilhada, doc 172 §9 parte 1) ----------

export interface NormalizedProviderFact {
  /** Status do provedor traduzido para o enum local. */
  status: OnlinePaymentStatus;
  /** Valor do provedor (Decimal exato) quando presente. */
  value: Decimal | null;
  /** Status cru do provedor (para auditoria; não é PII). */
  rawStatus: string;
}

/**
 * Traduz `(status cru, value)` do provedor para um fato normalizado. Pura e reusável por webhook e por recovery GET.
 * `mapStatus` é injetado (= `mapAsaasStatus`) para manter este módulo sem dependência de I/O.
 */
export function normalizeProviderFact(
  raw: { status: string; value?: number | null },
  mapStatus: (s: string) => OnlinePaymentStatus,
): NormalizedProviderFact {
  return {
    status: mapStatus(raw.status),
    value: typeof raw.value === "number" && Number.isFinite(raw.value) ? toDecimal(raw.value) : null,
    rawStatus: raw.status,
  };
}

// ---------- Classificação conservadora da falha do PUT (doc 172 §13, GO §27/§28) ----------
// Recalibrada para PUT: o allow-list DEFINITE do `classifyAsaasHttpFailure` prova "nada CRIADO" — o que NÃO
// prova "valor NÃO alterado" num UPDATE. Portanto, uma vez que o PUT foi ENVIADO, qualquer falha é ambígua.

/**
 * @param sent  true se o PUT chegou a ser despachado (após PROVIDER_CALL_AUTHORIZED).
 * Falha ANTES de autorizar (sent=false) = nada foi enviado ⇒ FAILED_DEFINITE (mutação impossível).
 * Falha com o PUT já enviado ⇒ RECONCILE_REQUIRED (sem contrato documental que prove não-mutação; nunca retry cego).
 */
export function classifyUpdatePutFailure(sent: boolean): OnlinePaymentOperationState {
  return sent ? "RECONCILE_REQUIRED" : "FAILED_DEFINITE";
}
