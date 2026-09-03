"use client";

import { useRouter } from "next/navigation";

/**
 * E-B §20/§21 — seletor compacto de subcategoria para quando há MUITAS opções (acima de SUBCATEGORY_CHIPS_MAX).
 * Navega por URL (deep-link/refresh/back sobrevivem); sem dependência nova. Com poucas opções a página usa chips.
 */
export function SubcategorySelect({ options, value, baseHref }: { options: string[]; value: string | null; baseHref: string }) {
  const router = useRouter();
  return (
    <label className="inline-flex items-center gap-2 text-sm text-slate-700">
      <span className="font-medium">Subcategoria</span>
      <select
        aria-label="Filtrar por subcategoria"
        className="rounded-lg border border-roxa-200 bg-white px-3 py-2 text-sm text-roxa-900"
        value={value ?? ""}
        onChange={(e) => {
          const v = e.target.value;
          router.push(v ? `${baseHref}${baseHref.includes("?") ? "&" : "?"}sub=${encodeURIComponent(v)}` : baseHref);
        }}
      >
        <option value="">Todas</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  );
}
