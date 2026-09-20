"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { marcarExigeReceitaAction } from "@/server/actions/cozinha";

export type ProdutoMarcavel = {
  id: string;
  name: string;
  category: string;
  requiresRecipe: boolean;
  temReceita: boolean;
};

/**
 * Quem exige receita e quem é revenda.
 *
 * Desmarcar tira o produto da lista da cozinha. É o que impede a cozinheira de travar em
 * "Taxa de Entrega (moto — Jaú)" ou "Pão de Queijo da Estufa", que não têm como ter ficha.
 */
export function MarcarExigeReceita({ produtos }: { produtos: ProdutoMarcavel[] }) {
  const router = useRouter();
  const [pendente, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [soPendentes, setSoPendentes] = useState(false);

  function alternar(id: string, valor: boolean) {
    setErro(null);
    startTransition(async () => {
      const r = await marcarExigeReceitaAction({ productId: id, requiresRecipe: valor });
      if (!r.ok) {
        setErro(r.error);
        return;
      }
      router.refresh();
    });
  }

  const filtrados = produtos.filter((p) => {
    if (soPendentes && (p.temReceita || !p.requiresRecipe)) return false;
    if (!busca.trim()) return true;
    return p.name.toLowerCase().includes(busca.trim().toLowerCase());
  });

  const exigem = produtos.filter((p) => p.requiresRecipe).length;
  const faltam = produtos.filter((p) => p.requiresRecipe && !p.temReceita).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-700">
        <strong>{exigem}</strong> produtos exigem receita · <strong>{faltam}</strong> ainda sem
        cadastro · <strong>{produtos.length - exigem}</strong> marcados como revenda.
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar produto"
          aria-label="Buscar produto"
          className="min-h-[44px] flex-1 rounded-lg border border-slate-300 px-3 text-sm"
        />
        <label className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-slate-700">
          <input
            type="checkbox"
            checked={soPendentes}
            onChange={(e) => setSoPendentes(e.target.checked)}
            className="h-4 w-4"
          />
          só os que faltam
        </label>
      </div>

      {erro && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {erro}
        </p>
      )}

      <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
        {filtrados.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-3 p-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-slate-900">{p.name}</p>
              <p className="text-xs text-slate-500">
                {p.category}
                {p.temReceita && " · receita cadastrada"}
              </p>
            </div>
            <label className="inline-flex min-h-[44px] items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={p.requiresRecipe}
                disabled={pendente}
                onChange={(e) => alternar(p.id, e.target.checked)}
                className="h-5 w-5"
              />
              <span className={p.requiresRecipe ? "font-semibold text-slate-800" : "text-slate-500"}>
                {p.requiresRecipe ? "exige receita" : "revenda"}
              </span>
            </label>
          </li>
        ))}
        {filtrados.length === 0 && (
          <li className="p-6 text-center text-sm text-slate-500">Nenhum produto encontrado.</li>
        )}
      </ul>
    </div>
  );
}
