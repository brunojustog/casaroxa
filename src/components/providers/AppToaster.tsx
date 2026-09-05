"use client";

import * as React from "react";
import { ToastProvider } from "@/components/ui/toast";

/**
 * Wrapper client mínimo (A0 / doc 89) — monta o ToastProvider uma única vez na
 * árvore admin, mantendo o layout server. Client boundary fica só neste wrapper,
 * não no layout inteiro. Pilot único de integração real da Fase A0.
 */
export function AppToaster({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
