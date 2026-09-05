"use client";

import * as React from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import {
  OPERATIONAL_ORDER_STATUSES, OPERATIONAL_ORDER_ORIGINS, OPERATIONAL_PAYMENT_STATUSES,
} from "@/domain/operational-order";
import { OPERATIONAL_STATUS, OPERATIONAL_PAYMENT, OPERATIONAL_ORIGIN } from "@/lib/operational-registry";

/**
 * Filtros de /pedidos (B2 / doc 97). Estado vive na URL (query params) → refresh,
 * voltar, compartilhar e bookmark funcionam (ponto 6). Client boundary pequeno:
 * só os controles; a lista continua server-rendered (ponto 26).
 */
const PERIODOS: { value: string; label: string }[] = [
  { value: "", label: "Todos os períodos" },
  { value: "today", label: "Hoje" },
  { value: "future", label: "Futuros" },
  { value: "history", label: "Histórico" },
];

const selectCls =
  "h-9 rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-700 focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500";

export function PedidosFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, startTransition] = React.useTransition();
  const [q, setQ] = React.useState(sp.get("q") ?? "");

  // sincroniza o campo de busca quando a URL muda por fora (voltar/avançar).
  React.useEffect(() => { setQ(sp.get("q") ?? ""); }, [sp]);

  const push = React.useCallback(
    (mut: (p: URLSearchParams) => void) => {
      const p = new URLSearchParams(Array.from(sp.entries()));
      mut(p);
      p.delete("page"); // qualquer mudança de filtro volta pra página 1
      startTransition(() => router.push(`${pathname}?${p.toString()}`));
    },
    [sp, pathname, router],
  );

  const setParam = (key: string, value: string) =>
    push((p) => (value ? p.set(key, value) : p.delete(key)));

  // busca com debounce
  const debounce = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onSearch = (value: string) => {
    setQ(value);
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => setParam("q", value.trim()), 350);
  };

  return (
    <div className="flex flex-wrap items-center gap-2" data-pending={pending ? "" : undefined}>
      <div className="relative min-w-[200px] flex-1">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={q}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Buscar por nº, ER-, cliente ou telefone"
          aria-label="Buscar pedidos"
          className="h-9 w-full rounded-md border border-slate-300 bg-white pl-8 pr-2 text-sm focus:border-roxa-500 focus:outline-none focus:ring-1 focus:ring-roxa-500"
        />
      </div>

      <select aria-label="Período" className={selectCls} value={sp.get("periodo") ?? ""} onChange={(e) => setParam("periodo", e.target.value)}>
        {PERIODOS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
      </select>

      <select aria-label="Status" className={selectCls} value={sp.get("status") ?? ""} onChange={(e) => setParam("status", e.target.value)}>
        <option value="">Todos os status</option>
        {OPERATIONAL_ORDER_STATUSES.map((s) => <option key={s} value={s}>{OPERATIONAL_STATUS[s].label}</option>)}
      </select>

      <select aria-label="Pagamento" className={selectCls} value={sp.get("pagamento") ?? ""} onChange={(e) => setParam("pagamento", e.target.value)}>
        <option value="">Todo pagamento</option>
        {OPERATIONAL_PAYMENT_STATUSES.map((s) => <option key={s} value={s}>{OPERATIONAL_PAYMENT[s].label}</option>)}
      </select>

      <select aria-label="Origem" className={selectCls} value={sp.get("origem") ?? ""} onChange={(e) => setParam("origem", e.target.value)}>
        <option value="">Toda origem</option>
        {OPERATIONAL_ORDER_ORIGINS.map((o) => <option key={o} value={o}>{OPERATIONAL_ORIGIN[o].label}</option>)}
      </select>
    </div>
  );
}
