/**
 * Wrapper da API do Asaas (gateway de pagamento brasileiro).
 *
 * Docs: https://docs.asaas.com/reference/comecando-com-a-api
 *
 * Configuração via env:
 *   ASAAS_API_KEY  — token gerado no painel Asaas em Integrações → API
 *   ASAAS_ENV      — "sandbox" (default) ou "production"
 *
 * Auth: header `access_token: <key>` (não é Bearer).
 *
 * Endpoints usados:
 *   POST /v3/customers            — cria/atualiza customer
 *   POST /v3/payments             — cria cobrança
 *   GET  /v3/payments/:id         — consulta status
 *   GET  /v3/payments/:id/pixQrCode — pega QR + chave copia-cola
 */

const SANDBOX_BASE = "https://api-sandbox.asaas.com";
const PRODUCTION_BASE = "https://api.asaas.com";

function getConfig(): { url: string; key: string } | null {
  const key = process.env.ASAAS_API_KEY?.trim();
  if (!key) return null;
  const env = (process.env.ASAAS_ENV ?? "sandbox").toLowerCase();
  const url = env === "production" ? PRODUCTION_BASE : SANDBOX_BASE;
  return { url, key };
}

export function isAsaasConfigured(): boolean {
  return getConfig() !== null;
}

/**
 * PAY-13a (docs 155/156) — classificação FAIL-CLOSED do desfecho de uma chamada mutativa ao provedor.
 *   DEFINITE_NO_CREATE = há EVIDÊNCIA POSITIVA de que o provedor recusou o request ANTES de criar qualquer objeto:
 *       • nenhum request foi enviado (config ausente);
 *       • HTTP 400 com o contrato de erro estruturado do Asaas (`errors: [{ code, description }]`, ex.: `invalid_*`) —
 *         rejeição de validação síncrona documentada (a resposta descreve o campo inválido; nada é criado);
 *       • HTTP 401 com `errors[]` (`invalid_access_token`): autenticação rejeitada antes de qualquer processamento
 *         (observado ao vivo no sandbox: `{"errors":[{"code":"invalid_access_token",…}]}`).
 *   AMBIGUOUS = TUDO o mais: timeout/abort, erro de rede/DNS/reset (o request pode ter sido despachado), 5xx, 403/404/
 *       409/422/429 (o Asaas não documenta garantia de "não criado" para esses códigos — 429 pode ser aplicado depois
 *       do processamento), corpo sem `errors[]`, JSON inválido, códigos futuros/desconhecidos. Um retry cego pode
 *       duplicar a cobrança; o chamador trata como RECONCILE_REQUIRED.
 * A lista de DEFINITE é uma allow-list; qualquer coisa não reconhecida explicitamente cai em AMBIGUOUS.
 */
export type AsaasFailureKind = "DEFINITE_NO_CREATE" | "AMBIGUOUS";
const DEFINITE_NO_CREATE_STATUSES = new Set([400, 401]);

function structuredErrors(data: unknown): { code?: string; description?: string }[] | null {
  const errs = (data as { errors?: unknown } | null)?.errors;
  if (!Array.isArray(errs) || errs.length === 0) return null;
  if (!errs.every((e) => e && typeof e === "object" && (typeof (e as { code?: unknown }).code === "string" || typeof (e as { description?: unknown }).description === "string"))) return null;
  return errs as { code?: string; description?: string }[];
}

/** Exposto para teste unitário da matriz de classificação (sem I/O). */
export function classifyAsaasHttpFailure(status: number, data: unknown): { kind: AsaasFailureKind; code?: string } {
  const errs = structuredErrors(data);
  if (errs && DEFINITE_NO_CREATE_STATUSES.has(status)) {
    return { kind: "DEFINITE_NO_CREATE", code: errs[0]?.code };
  }
  return { kind: "AMBIGUOUS", code: errs?.[0]?.code };
}

async function asaasCall<T = Record<string, unknown>>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string; kind: AsaasFailureKind; code?: string }> {
  const config = getConfig();
  if (!config) {
    return { ok: false, status: 0, error: "Asaas não configurado (env vars faltando).", kind: "DEFINITE_NO_CREATE", code: "not_configured" };
  }
  try {
    const res = await fetch(`${config.url}${path}`, {
      method,
      headers: {
        access_token: config.key,
        "Content-Type": "application/json",
        "User-Agent": "casaroxa-gestao/1.0",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });

    const data = (await res.json().catch(() => null)) as
      | Record<string, unknown>
      | null;

    if (!res.ok) {
      // Asaas retorna erro em data.errors: [{description: "..."}, ...]
      const errors = (data as { errors?: { description?: string }[] } | null)
        ?.errors;
      const msg =
        (errors && errors[0]?.description) ??
        (data as { message?: string } | null)?.message ??
        `HTTP ${res.status}`;
      const cls = classifyAsaasHttpFailure(res.status, data);
      return { ok: false, status: res.status, error: msg, kind: cls.kind, code: cls.code };
    }
    return { ok: true, data: data as T };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      error: e instanceof Error ? e.message : "Erro de rede.",
      kind: "AMBIGUOUS",
      code: "network",
    };
  }
}

// ---------- Customer ----------

export type AsaasCustomer = {
  id: string;
  name: string;
  cpfCnpj?: string;
  email?: string;
  phone?: string;
  mobilePhone?: string;
};

/**
 * Asaas exige `mobilePhone` no formato brasileiro: só DDD + número (10
 * ou 11 dígitos), SEM o DDI 55. Mandar com DDI (ex.: 5514997445729) faz
 * o Asaas reclamar por email "número incorreto". Nosso Customer.phone é
 * salvo com DDI 55 pra usar com a Wuzapi; aqui a gente remove.
 */
function toAsaasPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) {
    return digits.slice(2);
  }
  return digits;
}

export async function createAsaasCustomer(input: {
  name: string;
  phone: string;
  email?: string | null;
  cpfCnpj: string;
}): Promise<{ ok: true; customerId: string } | { ok: false; error: string }> {
  const r = await asaasCall<AsaasCustomer>("POST", "/v3/customers", {
    name: input.name,
    mobilePhone: toAsaasPhone(input.phone),
    email: input.email ?? undefined,
    cpfCnpj: input.cpfCnpj,
    // notificationDisabled: true → não dispara notificações próprias do Asaas
    notificationDisabled: true,
  });
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, customerId: r.data.id };
}

/**
 * Atualiza um customer existente no Asaas. Útil quando o customer foi criado
 * sem CPF (versão antiga) e precisamos preencher pra emitir cobrança PIX.
 */
export async function updateAsaasCustomer(
  asaasCustomerId: string,
  patch: { cpfCnpj?: string; email?: string | null; phone?: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const body: Record<string, unknown> = {};
  if (patch.cpfCnpj) body.cpfCnpj = patch.cpfCnpj;
  if (patch.email !== undefined) body.email = patch.email ?? undefined;
  if (patch.phone) body.mobilePhone = toAsaasPhone(patch.phone);
  const r = await asaasCall<AsaasCustomer>(
    "POST",
    `/v3/customers/${asaasCustomerId}`,
    body,
  );
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true };
}

// ---------- Payment ----------

export type AsaasPayment = {
  id: string;
  status: string; // PENDING, RECEIVED, CONFIRMED, OVERDUE, REFUNDED, etc.
  value: number;
  billingType: string; // PIX, CREDIT_CARD, BOLETO, UNDEFINED
  invoiceUrl?: string;
  bankSlipUrl?: string;
  dueDate: string;
  description?: string;
  externalReference?: string;
  /** Cobrança removida no provedor (DELETE /v3/payments/{id}); restaurável com o mesmo id. */
  deleted?: boolean;
};

export async function createAsaasPayment(input: {
  customerId: string;
  billingType: "PIX" | "CREDIT_CARD" | "BOLETO" | "UNDEFINED";
  value: number;
  dueDate: Date;
  description: string;
  externalReference?: string;
}): Promise<{ ok: true; payment: AsaasPayment } | { ok: false; error: string; kind: AsaasFailureKind; status: number; code?: string }> {
  const r = await asaasCall<AsaasPayment>("POST", "/v3/payments", {
    customer: input.customerId,
    billingType: input.billingType,
    value: Number(input.value.toFixed(2)),
    dueDate: input.dueDate.toISOString().slice(0, 10),
    description: input.description.slice(0, 500),
    externalReference: input.externalReference,
  });
  if (!r.ok) return { ok: false, error: r.error, kind: r.kind, status: r.status, code: r.code };
  return { ok: true, payment: r.data };
}

/**
 * PAY-13a (doc 155) — recovery por correlação pré-HTTP: lista cobranças cujo `externalReference` é o id da
 * tentativa local. Somente leitura. A doc oficial permite o filtro mas NÃO garante unicidade → o chamador trata
 * 0 / 1 / >1 resultados. Inclui removidas (`deleted`) para que o chamador decida.
 */
export async function listAsaasPaymentsByExternalReference(
  externalReference: string,
): Promise<{ ok: true; payments: AsaasPayment[] } | { ok: false; error: string; kind: AsaasFailureKind }> {
  const r = await asaasCall<{ data?: AsaasPayment[]; totalCount?: number }>(
    "GET",
    `/v3/payments?externalReference=${encodeURIComponent(externalReference)}&limit=20`,
  );
  if (!r.ok) return { ok: false, error: r.error, kind: r.kind };
  return { ok: true, payments: Array.isArray(r.data?.data) ? r.data.data : [] };
}

/**
 * Troca o billingType de uma cobrança PENDENTE (ex.: cliente clicou em
 * Cartão, mudou de ideia e quer PIX). Asaas só permite em cobrança não paga.
 */
export async function updateAsaasPaymentBillingType(
  paymentId: string,
  billingType: "PIX" | "CREDIT_CARD",
): Promise<{ ok: true; payment: AsaasPayment } | { ok: false; error: string }> {
  const r = await asaasCall<AsaasPayment>("PUT", `/v3/payments/${paymentId}`, {
    billingType,
  });
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, payment: r.data };
}

/**
 * PAY-13b1 (schema59, docs 171/172) — PUT do VALOR de uma cobrança PENDENTE/vencida (sync in-place).
 * O provedor só aceita alterar `value` em cobrança não paga (PENDING/OVERDUE). Devolve o `kind` de falha para o
 * chamador decidir (conservador: após envio, qualquer falha é AMBÍGUA → o chamador cai em RECONCILE_REQUIRED).
 * NÃO altera dueDate/description/billingType/customer (só `value`).
 */
export async function updateAsaasPaymentValue(
  paymentId: string,
  value: number,
): Promise<{ ok: true; payment: AsaasPayment } | { ok: false; error: string; kind: AsaasFailureKind; status: number; code?: string }> {
  const r = await asaasCall<AsaasPayment>("PUT", `/v3/payments/${paymentId}`, {
    value: Number(value.toFixed(2)),
  });
  if (!r.ok) return { ok: false, error: r.error, kind: r.kind, status: r.status, code: r.code };
  return { ok: true, payment: r.data };
}

// ---------- Cartão (checkout transparente) ----------

/** Dados do cartão — trafegam pelo servidor mas NUNCA são salvos nem logados. */
export type AsaasCreditCard = {
  holderName: string;
  number: string;
  expiryMonth: string;
  expiryYear: string;
  ccv: string;
};

export type AsaasCreditCardHolderInfo = {
  name: string;
  email: string;
  cpfCnpj: string;
  postalCode: string;
  addressNumber: string;
  phone?: string;
};

/**
 * Paga uma cobrança PENDENTE existente com cartão de crédito (checkout
 * transparente — mesmo modelo do projeto IRC). O Asaas processa na hora e
 * devolve o status (CONFIRMED = aprovado; erro = recusado).
 * `remoteIp` é o IP do CLIENTE final — obrigatório pro antifraude.
 */
export async function payAsaasPaymentWithCreditCard(
  paymentId: string,
  input: {
    creditCard: AsaasCreditCard;
    holderInfo: AsaasCreditCardHolderInfo;
    remoteIp?: string | null;
  },
): Promise<{ ok: true; payment: AsaasPayment } | { ok: false; error: string }> {
  const r = await asaasCall<AsaasPayment>(
    "POST",
    `/v3/payments/${paymentId}/payWithCreditCard`,
    {
      creditCard: input.creditCard,
      creditCardHolderInfo: input.holderInfo,
      ...(input.remoteIp ? { remoteIp: input.remoteIp } : {}),
    },
  );
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, payment: r.data };
}

export type AsaasPixQrCode = {
  encodedImage: string; // base64 PNG
  payload: string; // chave copia-cola
  expirationDate?: string;
};

export async function getAsaasPixQrCode(
  paymentId: string,
): Promise<{ ok: true; qr: AsaasPixQrCode } | { ok: false; error: string }> {
  const r = await asaasCall<AsaasPixQrCode>(
    "GET",
    `/v3/payments/${paymentId}/pixQrCode`,
  );
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, qr: r.data };
}

export async function getAsaasPayment(
  paymentId: string,
): Promise<{ ok: true; payment: AsaasPayment } | { ok: false; error: string }> {
  const r = await asaasCall<AsaasPayment>("GET", `/v3/payments/${paymentId}`);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, payment: r.data };
}

// ---------- Status check (pra testar conexão) ----------

export async function ping(): Promise<{
  ok: boolean;
  env: "sandbox" | "production";
  error?: string;
}> {
  const config = getConfig();
  if (!config) {
    return { ok: false, env: "sandbox", error: "Não configurado." };
  }
  const env: "sandbox" | "production" =
    config.url === PRODUCTION_BASE ? "production" : "sandbox";
  // /v3/customers?limit=1 é uma chamada leve só pra validar credenciais
  const r = await asaasCall("GET", "/v3/customers?limit=1");
  if (!r.ok) {
    return { ok: false, env, error: r.error };
  }
  return { ok: true, env };
}

// ---------- Mapeamento de status Asaas → nosso ----------

import type { OnlinePaymentStatus } from "@prisma/client";

export function mapAsaasStatus(asaasStatus: string): OnlinePaymentStatus {
  switch (asaasStatus.toUpperCase()) {
    case "RECEIVED":
    case "RECEIVED_IN_CASH":
      return "RECEIVED";
    case "CONFIRMED":
      return "CONFIRMED";
    case "OVERDUE":
      return "OVERDUE";
    case "REFUNDED":
    case "REFUND_REQUESTED":
    case "REFUND_IN_PROGRESS":
      return "REFUNDED";
    case "CHARGEBACK_REQUESTED":
    case "CHARGEBACK_DISPUTE":
    case "AWAITING_CHARGEBACK_REVERSAL":
    case "DUNNING_REQUESTED":
    case "DUNNING_RECEIVED":
      return "FAILED";
    case "PENDING":
    case "AWAITING_RISK_ANALYSIS":
    default:
      return "PENDING";
  }
}
