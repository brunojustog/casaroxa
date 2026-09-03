import {
  kitchenConfigFromSettings, generateKitchenDays, type KitchenDaySlots,
} from "@/lib/kitchen-schedule";

/**
 * Contexto comercial público (Fase C / doc 102) — derivação PURA para a Home contextual.
 * NÃO cria estado persistido nem nova máquina de disponibilidade: compõe os estados a partir
 * de primitives existentes (Settings.cardapioClosed + kitchenHours/schedule) no fuso SP.
 *
 * ESTADOS (deriváveis das fontes reais — não há "paused" no schema, então mapeamos):
 *   PAUSADA = cardapioClosed (chave MANUAL do admin — pedidos de HOJE pausados; futuro segue).
 *   ABERTA  = !cardapioClosed E a cozinha tem slot HOJE (pode pedir assado para hoje).
 *   FECHADA = !cardapioClosed E sem slot hoje (fora dos dias/horários de cozinha; futuro segue).
 * Dia da semana NUNCA é fonte de verdade (ponto 7) — disponibilidade vem da config/estado real.
 */
/** Chave YYYY-MM-DD no fuso America/Sao_Paulo (offset fixo -03:00, como o resto do módulo público). */
function spDayKey(d: Date): string {
  const local = new Date(d.getTime() - 3 * 60 * 60 * 1000);
  return `${local.getUTCFullYear().toString().padStart(4, "0")}-${(local.getUTCMonth() + 1).toString().padStart(2, "0")}-${local.getUTCDate().toString().padStart(2, "0")}`;
}

export type OperationalState = "ABERTA" | "FECHADA" | "PAUSADA";
/** 4 famílias comerciais (Fase E fechou o gap Casa & Churrasco). */
export type CommercialFamily = "ASSADOS" | "CONGELADOS" | "EMPORIO" | "CASA_CHURRASCO";

/** Mapeamento ESTRUTURAL categoria → família (nunca por nome — ponto 3). COMBOS é categoria virtual. */
export const FAMILY_OF_CATEGORY: Record<string, CommercialFamily> = {
  COMBOS: "ASSADOS", FRANGO: "ASSADOS", COSTELA: "ASSADOS", SUINOS: "ASSADOS",
  ACOMPANHAMENTOS: "ASSADOS", EXTRAS: "ASSADOS", BEBIDAS: "ASSADOS",
  CONGELADOS: "CONGELADOS", EMPORIO: "EMPORIO",
  // Fase E: Casa & Churrasco vira família estrutural própria (enum CASA_CHURRASCO).
  CASA_CHURRASCO: "CASA_CHURRASCO",
};

export interface CommerceSettingsInput {
  cardapioClosed?: boolean | null;
  cardapioClosedMessage?: string | null;
  kitchenScheduleEnabled?: boolean | null;
  kitchenHours?: unknown;
  kitchenSlotStepMinutes?: number | null;
  kitchenScheduleWeeksAhead?: number | null;
  kitchenCutoffHours?: number | null;
}

export interface PublicCommerceContext {
  operationalState: OperationalState;
  /** Pode pedir assado (item de cozinha) para HOJE. */
  canOrderToday: boolean;
  /** Pode encomendar para outro dia (sempre true: /encomenda por lead-time; + slots futuros de cozinha). */
  canScheduleFuture: boolean;
  /** Prioridade de merchandising: ASSADOS quando dá pra pedir hoje; senão CONGELADOS. */
  primaryFamily: "ASSADOS" | "CONGELADOS";
  /** Próximo dia de cozinha (ex.: "Sábado, 06/09") se derivável — para a mensagem "encomende para…". */
  nextKitchenDateLabel: string | null;
  /** Mensagem do admin quando pausado (cardapioClosed). */
  pausedMessage: string | null;
}

export function deriveCommerceContext(
  settings: CommerceSettingsInput,
  now: Date = new Date(),
): PublicCommerceContext {
  const cardapioClosed = !!settings.cardapioClosed;
  const config = kitchenConfigFromSettings(settings);
  // Dias de cozinha à frente (respeita cutoff/janela). Vazio se schedule desligado ou nada à frente.
  const days: KitchenDaySlots[] = generateKitchenDays(config, now);
  const todayKey = spDayKey(now);
  const todayHasSlots = days.length > 0 && spDayKey(days[0].slots[0]!.startsAt) === todayKey;

  // schedule desligado = comportamento antigo (pedido imediato permitido, sem agendamento).
  const canOrderToday = !cardapioClosed && (config.enabled ? todayHasSlots : true);
  const nextKitchenDateLabel = days[0]?.dateLabel ?? null;

  const operationalState: OperationalState =
    cardapioClosed ? "PAUSADA" : canOrderToday ? "ABERTA" : "FECHADA";

  return {
    operationalState,
    canOrderToday,
    canScheduleFuture: true, // encomenda futura sempre possível (/encomenda por lead-time)
    primaryFamily: operationalState === "ABERTA" ? "ASSADOS" : "CONGELADOS",
    nextKitchenDateLabel,
    pausedMessage: cardapioClosed ? (settings.cardapioClosedMessage ?? null) : null,
  };
}

/** Rótulos humanos das 4 famílias (nunca enum cru na UI) e ordem canônica de navegação. */
export const COMMERCIAL_FAMILY_LABEL: Record<CommercialFamily, string> = {
  ASSADOS: "Assados & Combos",
  CONGELADOS: "Congelados",
  EMPORIO: "Empório",
  CASA_CHURRASCO: "Casa & Churrasco",
};
export const COMMERCIAL_FAMILY_ORDER: readonly CommercialFamily[] = ["ASSADOS", "CONGELADOS", "EMPORIO", "CASA_CHURRASCO"];
export function isCommercialFamily(v: unknown): v is CommercialFamily {
  return typeof v === "string" && (COMMERCIAL_FAMILY_ORDER as readonly string[]).includes(v);
}
