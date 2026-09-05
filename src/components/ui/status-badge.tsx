import * as React from "react";
import { Badge, type BadgeProps } from "./badge";

/**
 * StatusBadge — primitive ÚNICO para estados do sistema (A0 / doc 89).
 * Não hardcoda enums: recebe apresentação (`label`/`tone`/`icon`) OU resolve de um
 * `registry` centralizado (ver `src/lib/status-registry.ts`). Reutiliza o `Badge`
 * existente (não duplica o span). NÃO importa Prisma/server — só apresentação.
 */
export type StatusTone = "neutral" | "info" | "warning" | "success" | "danger";

export interface StatusPresentation {
  label: string;
  tone: StatusTone;
  icon?: React.ComponentType<{ className?: string }>;
}

export type StatusRegistry<K extends string = string> = Record<K, StatusPresentation>;

export const STATUS_FALLBACK: StatusPresentation = { label: "—", tone: "neutral" };

/**
 * Resolve puro (testável sem DOM): valor conhecido → presentation do registry;
 * valor desconhecido não-nulo → usa o próprio valor como label, tom neutral;
 * null/undefined → fallback.
 */
export function resolveStatus<K extends string>(
  registry: StatusRegistry<K>,
  value: string | null | undefined,
  fallback: StatusPresentation = STATUS_FALLBACK,
): StatusPresentation {
  if (value != null && Object.prototype.hasOwnProperty.call(registry, value)) {
    return registry[value as K];
  }
  if (value != null && value !== "") return { label: value, tone: fallback.tone };
  return fallback;
}

export interface StatusBadgeProps extends Omit<BadgeProps, "tone" | "children"> {
  /** Apresentação direta. */
  label?: string;
  tone?: StatusTone;
  icon?: React.ComponentType<{ className?: string }>;
  /** OU resolução por registry. */
  registry?: StatusRegistry;
  value?: string | null;
}

export function StatusBadge({ label, tone, icon, registry, value, ...rest }: StatusBadgeProps) {
  const p: StatusPresentation = registry
    ? resolveStatus(registry, value)
    : { label: label ?? STATUS_FALLBACK.label, tone: tone ?? STATUS_FALLBACK.tone, icon };
  const Icon = p.icon;
  return (
    <Badge tone={p.tone} {...rest}>
      {Icon ? <Icon className="h-3 w-3 shrink-0" aria-hidden="true" /> : null}
      {p.label}
    </Badge>
  );
}
