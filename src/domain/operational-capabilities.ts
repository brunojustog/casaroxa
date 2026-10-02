import type { OperationalOrderStatus, OperationalConsistency } from "./operational-order";
import type { OperationalAction } from "@/schemas/operational-order.schema";

/**
 * Capabilities do OperationalOrder (B3 / doc 101) — FONTE ÚNICA server-side de "quais ações
 * o usuário pode disparar agora". A UI NÃO tem máquina de estado própria (nada de `if status`
 * espalhado em React): ela renderiza `actions`/`primary` derivados daqui. Puro/testável.
 *
 * As ações são as canônicas do orchestrator (B2.5): CONFIRM / START_PRODUCTION / MARK_READY /
 * START_DELIVERY / COMPLETE. Nenhuma ação destrutiva (CANCEL/REOPEN/CORRECT) nem pagamento aqui.
 *
 * Fluxos (derivados do read model + orchestrator):
 *   Encomenda: RECEBIDO→CONFIRM · CONFIRMADO→START_PRODUCTION · EM_PRODUCAO→MARK_READY · PRONTO→COMPLETE
 *              (encomenda NÃO tem etapa 'saiu para entrega' — o orchestrator rejeita START_DELIVERY).
 *   Venda pura: RECEBIDO→CONFIRM · CONFIRMADO→START_PRODUCTION · EM_PRODUCAO→MARK_READY ·
 *               PRONTO→COMPLETE (primária) + START_DELIVERY (secundária p/ entrega) · EM_ENTREGA→COMPLETE.
 */
export type OrderKind = "orderRequest" | "sale";

export interface CapabilityInput {
  status: OperationalOrderStatus;
  kind: OrderKind;
  /** "PICKUP" | "DELIVERY" (encomenda) | null (venda pura — Sale não modela retirada/entrega). */
  deliveryMode: string | null;
  consistency: OperationalConsistency;
  role: "ADMIN" | "OPERADOR" | "COZINHA";
}

export interface OperationalCapabilities {
  /** Ação principal do momento (botão destacado no card). null = nenhuma ação normal. */
  primary: OperationalAction | null;
  /** Todas as ações disponíveis (detalhe pode oferecer secundárias, ex. START_DELIVERY). */
  actions: OperationalAction[];
  terminal: boolean;   // ENTREGUE/CANCELADO
  /** DIVERGENT: não oferecer ação (ambígua) — só abrir detalhe (ponto 30). */
  blockedByDivergence: boolean;
}

const NONE: OperationalCapabilities = { primary: null, actions: [], terminal: false, blockedByDivergence: false };

/**
 * O que a COZINHA pode disparar.
 *
 * Ela controla a panela, nao o balcao nem o caixa:
 *
 *   START_PRODUCTION  comecou a fazer        SIM
 *   MARK_READY        acabou de fazer        SIM
 *   CONFIRM           validar o pedido       NAO -- e decisao comercial
 *   START_DELIVERY    saiu para entrega      NAO -- e o entregador
 *   COMPLETE          entregue ao cliente    NAO -- e o balcao
 *
 * Ate aqui `role` existia em `CapabilityInput` e NAO era usado por ninguem. Passa a ter
 * efeito, e so para o papel novo: ADMIN e OPERADOR continuam exatamente como estavam.
 */
export const ACOES_DA_COZINHA: OperationalAction[] = ["START_PRODUCTION", "MARK_READY"];

/**
 * O mesmo recorte, no vocabulario de `SaleProgress` — o KDS avanca venda pura por aqui,
 * nao pela acao canonica.
 *
 * Os dois ficam LADO A LADO de proposito: sao a mesma regra em duas linguagens, e separa-los
 * em arquivos diferentes e como alguem lembra de fechar um caminho e esquece o outro.
 * `ENTREGUE` esta fora e e o que mais importa: ele CONCLUI a venda e carimba quem fechou.
 */
export const PROGRESSOS_DA_COZINHA = ["PREPARANDO", "PRONTO"] as const;

/**
 * Recorta as capabilities pelo papel. Se a acao primaria sai, a primaria vira a primeira
 * que sobrou — nunca um botao que o servidor vai recusar. Botao que aparece e falha e pior
 * que botao que nao aparece.
 */
function recortarPorPapel(c: OperationalCapabilities, role: CapabilityInput["role"]): OperationalCapabilities {
  if (role !== "COZINHA") return c;
  const actions = c.actions.filter((a) => ACOES_DA_COZINHA.includes(a));
  return { ...c, actions, primary: actions.includes(c.primary as OperationalAction) ? c.primary : (actions[0] ?? null) };
}

export function deriveCapabilities(i: CapabilityInput): OperationalCapabilities {
  return recortarPorPapel(capabilitiesPorEstado(i), i.role);
}

function capabilitiesPorEstado(i: CapabilityInput): OperationalCapabilities {
  if (i.status === "ENTREGUE" || i.status === "CANCELADO") {
    // F1.1-UX: terminal DIVERGENTE (ex.: venda ABERTA × progress ENTREGUE) segue sem ação, mas o flag de
    // divergência é preservado para diagnóstico (consistência ≠ capability; nada de reparo automático).
    return { primary: null, actions: [], terminal: true, blockedByDivergence: i.consistency === "DIVERGENT" };
  }
  // Divergência (ponto 30): efeito ambíguo → nenhuma ação automática; só abrir o detalhe.
  if (i.consistency === "DIVERGENT") {
    return { ...NONE, blockedByDivergence: true };
  }

  switch (i.status) {
    case "RECEBIDO":
      return one("CONFIRM");
    case "CONFIRMADO":
      return one("START_PRODUCTION");
    case "EM_PRODUCAO":
      return one("MARK_READY");
    case "PRONTO":
      if (i.kind === "orderRequest") {
        // Encomenda: deliveryMode é REAL. ENTREGA → START_DELIVERY (bridge: avança a Sale vinculada
        // p/ SAIU_ENTREGA; força a etapa, sem COMPLETE aqui — ponto 11). RETIRADA → COMPLETE.
        return i.deliveryMode === "DELIVERY" ? one("START_DELIVERY") : one("COMPLETE");
      }
      // Venda pura: Sale não distingue retirada/entrega estruturalmente (ponto 26) → oferece
      // COMPLETE (primária, retirada) + START_DELIVERY (secundária, entrega). Operador decide.
      return { primary: "COMPLETE", actions: ["COMPLETE", "START_DELIVERY"], terminal: false, blockedByDivergence: false };
    case "EM_ENTREGA":
      // Já saiu para entrega (encomenda-bridge ou venda pura) → concluir.
      return one("COMPLETE");
    default:
      return NONE;
  }
}

function one(a: OperationalAction): OperationalCapabilities {
  return { primary: a, actions: [a], terminal: false, blockedByDivergence: false };
}
