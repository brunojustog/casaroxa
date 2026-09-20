"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { PERIODOS, type PeriodoKey } from "@/domain/dashboard-period";

/**
 * O período vive na URL (`?periodo=`), não em estado do componente: a página é RSC e
 * refaz as consultas no servidor a cada troca. De quebra, o operador consegue salvar ou
 * compartilhar um recorte.
 */
export function PeriodoFiltro({ atual }: { atual: PeriodoKey }) {
  const router = useRouter();
  const params = useSearchParams();
  const [abrirCustom, setAbrirCustom] = useState(atual === "custom");

  const de = params.get("de") ?? "";
  const ate = params.get("ate") ?? "";

  function escolher(key: PeriodoKey) {
    if (key === "custom") {
      setAbrirCustom(true);
      return;
    }
    setAbrirCustom(false);
    router.push(`/dashboard?periodo=${key}`);
  }

  function aplicarCustom(novoDe: string, novoAte: string) {
    if (!novoDe || !novoAte) return;
    router.push(`/dashboard?periodo=custom&de=${novoDe}&ate=${novoAte}`);
  }

  return (
    <div className="flex flex-col gap-2">
      <div
        role="group"
        aria-label="Período"
        className="inline-flex flex-wrap gap-1.5 self-start rounded-xl bg-roxa-100 p-1.5"
      >
        {PERIODOS.map((p) => {
          const ativo = p.key === atual;
          return (
            <button
              key={p.key}
              type="button"
              onClick={() => escolher(p.key)}
              aria-pressed={ativo}
              className={[
                "min-h-[44px] rounded-lg px-4 text-sm font-semibold transition-colors",
                ativo
                  ? "bg-roxa-900 text-white"
                  : "text-roxa-800 hover:bg-roxa-200",
              ].join(" ")}
            >
              {p.nome}
            </button>
          );
        })}
      </div>

      {abrirCustom && (
        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-roxa-200 bg-white p-3">
          <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">
            De
            <input
              type="date"
              defaultValue={de}
              id="periodo-de"
              className="min-h-[44px] rounded-md border border-slate-300 px-3 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">
            Até
            <input
              type="date"
              defaultValue={ate}
              id="periodo-ate"
              className="min-h-[44px] rounded-md border border-slate-300 px-3 text-sm"
            />
          </label>
          <button
            type="button"
            className="min-h-[44px] rounded-md bg-roxa-900 px-4 text-sm font-semibold text-white"
            onClick={() => {
              const d = (document.getElementById("periodo-de") as HTMLInputElement | null)?.value ?? "";
              const a = (document.getElementById("periodo-ate") as HTMLInputElement | null)?.value ?? "";
              aplicarCustom(d, a);
            }}
          >
            Aplicar
          </button>
        </div>
      )}
    </div>
  );
}
