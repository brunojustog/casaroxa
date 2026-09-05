import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Spinner — indicador de carregamento acessível (A0 / doc 89). `role="status"` +
 * rótulo sr-only; `aria-hidden` no gráfico. Sem lib externa.
 */
const SIZE = { sm: "h-4 w-4 border-2", md: "h-6 w-6 border-2", lg: "h-8 w-8 border-[3px]" } as const;

export interface SpinnerProps extends React.HTMLAttributes<HTMLSpanElement> {
  size?: keyof typeof SIZE;
  /** Rótulo para leitores de tela (default "Carregando"). */
  label?: string;
  /**
   * Decorativo: sem role=status nem texto sr-only (aria-hidden). Use dentro de um
   * elemento que já anuncia o estado (ex.: botão com aria-busy) para não duplicar
   * "Carregando" no nome acessível.
   */
  decorative?: boolean;
}

export function Spinner({ size = "md", label = "Carregando", decorative = false, className, ...rest }: SpinnerProps) {
  if (decorative) {
    return (
      <span
        aria-hidden="true"
        className={cn("inline-block animate-spin rounded-full border-slate-300 border-t-roxa-600", SIZE[size], className)}
        {...rest}
      />
    );
  }
  return (
    <span role="status" className={cn("inline-flex items-center", className)} {...rest}>
      <span
        aria-hidden="true"
        className={cn("animate-spin rounded-full border-slate-300 border-t-roxa-600", SIZE[size])}
      />
      <span className="sr-only">{label}</span>
    </span>
  );
}
