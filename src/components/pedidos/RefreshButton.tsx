"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";

/**
 * Atualizar manual do cockpit (B3 / doc 101). `router.refresh()` revalida os server components
 * preservando o estado dos client components (toasts/diálogos). Auto-polling foi DEFERIDO nesta
 * fase (ponto 39): evita reordenar cards/interromper toque; a revalidação pós-ação já mantém a
 * fila fresca. Dois terminais operando: cada um usa Atualizar quando quiser o estado do outro.
 */
export function RefreshButton() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  return (
    <button
      type="button"
      onClick={() => startTransition(() => router.refresh())}
      aria-busy={pending}
      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
      disabled={pending}
    >
      <RefreshCw className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} /> Atualizar
    </button>
  );
}
