import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Skeleton — placeholder de carregamento (A0 / doc 89). `aria-hidden` — NÃO é
 * anunciado por leitor de tela (o texto de status fica no Spinner/região aria-live).
 */
export function Skeleton({ className, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-md bg-slate-200/70", className)}
      {...rest}
    />
  );
}
