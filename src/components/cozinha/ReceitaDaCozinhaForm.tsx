"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { salvarReceitaDaCozinhaAction } from "@/server/actions/cozinha";
import type { IngredienteBusca, ProdutoParaReceita } from "@/server/services/cozinha.service";

/**
 * Cadastro de receita pela cozinha.
 *
 * Regras de linguagem: é "Receita", nunca "ficha técnica". Nenhum preço, custo, margem ou
 * CMV aparece — ela cadastra o que vai na panela.
 *
 * A unidade nunca é escolhida: vem do próprio ingrediente. Ela digita só o número, com
 * teclado numérico.
 */

type Linha = { chave: number; ingredientId: string; quantidade: string };

export function ReceitaDaCozinhaForm({
  produto,
  ingredientes,
}: {
  produto: ProdutoParaReceita;
  ingredientes: IngredienteBusca[];
}) {
  const router = useRouter();
  const [pendente, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [salvo, setSalvo] = useState(false);

  const [linhas, setLinhas] = useState<Linha[]>(() =>
    produto.itens.length > 0
      ? produto.itens.map((i, n) => ({
          chave: n,
          ingredientId: i.ingredientId,
          quantidade: i.quantidade,
        }))
      : [{ chave: 0, ingredientId: "", quantidade: "" }],
  );
  const [naoAchei, setNaoAchei] = useState("");
  const [abrirNaoAchei, setAbrirNaoAchei] = useState(false);

  const porId = useMemo(
    () => new Map(ingredientes.map((i) => [i.id, i])),
    [ingredientes],
  );

  function atualizar(chave: number, patch: Partial<Linha>) {
    setLinhas((ls) => ls.map((l) => (l.chave === chave ? { ...l, ...patch } : l)));
  }

  function adicionar() {
    setLinhas((ls) => [...ls, { chave: Math.max(...ls.map((l) => l.chave), -1) + 1, ingredientId: "", quantidade: "" }]);
  }

  function remover(chave: number) {
    setLinhas((ls) => (ls.length === 1 ? ls : ls.filter((l) => l.chave !== chave)));
  }

  function salvar() {
    setErro(null);

    const items = linhas
      .filter((l) => l.ingredientId && l.quantidade.trim() !== "")
      .map((l) => ({
        ingredientId: l.ingredientId,
        quantity: l.quantidade.replace(",", "."),
        notes: null,
      }));

    if (items.length === 0 && naoAchei.trim() === "") {
      setErro("Coloque pelo menos um ingrediente com a quantidade.");
      return;
    }

    startTransition(async () => {
      const r = await salvarReceitaDaCozinhaAction({
        productId: produto.id,
        responsible: null,
        notes: null,
        items,
        naoAchei: naoAchei.trim() === "" ? null : naoAchei.trim(),
      });
      if (!r.ok) {
        setErro(r.error);
        return;
      }
      setSalvo(true);
      router.refresh();
    });
  }

  if (salvo) {
    return (
      <div className="flex flex-col items-center gap-5 rounded-2xl border border-green-200 bg-green-50 p-8 text-center">
        <span className="text-5xl" aria-hidden>
          ✅
        </span>
        <div>
          <p className="text-2xl font-bold text-green-900">Receita salva!</p>
          <p className="mt-2 text-base text-green-800">
            A receita de <strong>{produto.name}</strong> foi guardada.
          </p>
        </div>
        <button
          type="button"
          onClick={() => router.push("/cozinha/receitas")}
          className="min-h-[56px] w-full rounded-xl bg-green-700 px-6 text-lg font-bold text-white"
        >
          Cadastrar outro prato
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <ul className="flex flex-col gap-4">
        {linhas.map((l, idx) => {
          const ing = l.ingredientId ? porId.get(l.ingredientId) : null;
          return (
            <li key={l.chave} className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold uppercase tracking-wide text-slate-400">
                  Ingrediente {idx + 1}
                </span>
                {linhas.length > 1 && (
                  <button
                    type="button"
                    onClick={() => remover(l.chave)}
                    className="min-h-[44px] px-2 text-sm font-semibold text-red-700"
                  >
                    Tirar
                  </button>
                )}
              </div>

              <label htmlFor={`ing-${l.chave}`} className="sr-only">
                Nome do ingrediente
              </label>
              <input
                id={`ing-${l.chave}`}
                list={`lista-ingredientes`}
                defaultValue={ing?.nome ?? ""}
                onChange={(e) => {
                  const achado = ingredientes.find((i) => i.nome === e.target.value);
                  atualizar(l.chave, { ingredientId: achado?.id ?? "" });
                }}
                placeholder="Digite o ingrediente"
                className="mt-2 min-h-[56px] w-full rounded-xl border-2 border-slate-300 px-4 text-lg text-slate-900 focus:border-roxa-600 focus:outline-none"
              />

              <div className="mt-3 flex items-center gap-3">
                <label htmlFor={`qtd-${l.chave}`} className="sr-only">
                  Quantidade
                </label>
                <input
                  id={`qtd-${l.chave}`}
                  inputMode="decimal"
                  value={l.quantidade}
                  onChange={(e) => atualizar(l.chave, { quantidade: e.target.value })}
                  placeholder="Quanto vai?"
                  className="min-h-[56px] w-36 rounded-xl border-2 border-slate-300 px-4 text-xl font-semibold text-slate-900 focus:border-roxa-600 focus:outline-none"
                />
                <span className="text-xl font-semibold text-slate-500">
                  {ing ? unidadePorExtenso(ing.unidade) : ""}
                </span>
              </div>
            </li>
          );
        })}
      </ul>

      <datalist id="lista-ingredientes">
        {ingredientes.map((i) => (
          <option key={i.id} value={i.nome} />
        ))}
      </datalist>

      <button
        type="button"
        onClick={adicionar}
        className="min-h-[56px] rounded-xl border-2 border-dashed border-roxa-400 text-lg font-bold text-roxa-800"
      >
        + Adicionar ingrediente
      </button>

      {/* saída para ela não travar */}
      {!abrirNaoAchei ? (
        <button
          type="button"
          onClick={() => setAbrirNaoAchei(true)}
          className="min-h-[52px] text-base font-semibold text-slate-600 underline"
        >
          Não achei um ingrediente na lista
        </button>
      ) : (
        <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
          <label htmlFor="nao-achei" className="text-base font-bold text-amber-900">
            Não achei, é isto:
          </label>
          <p className="mt-1 text-sm text-amber-800">
            Escreva do seu jeito. O Bruno resolve depois — pode salvar assim mesmo.
          </p>
          <textarea
            id="nao-achei"
            value={naoAchei}
            onChange={(e) => setNaoAchei(e.target.value)}
            rows={3}
            placeholder="Ex.: meio maço de cheiro-verde"
            className="mt-3 w-full rounded-xl border-2 border-amber-300 p-3 text-lg text-slate-900 focus:border-amber-500 focus:outline-none"
          />
        </div>
      )}

      {erro && (
        <p role="alert" className="rounded-xl bg-red-50 p-4 text-base font-semibold text-red-800">
          {erro}
        </p>
      )}

      <button
        type="button"
        onClick={salvar}
        disabled={pendente}
        className="min-h-[64px] rounded-2xl bg-roxa-900 px-6 text-xl font-bold text-white disabled:opacity-60"
      >
        {pendente ? "Salvando…" : "Salvar receita"}
      </button>
    </div>
  );
}

/** "KG" é ruído para quem cozinha; "quilos" é o que ela fala. */
function unidadePorExtenso(unidade: string): string {
  // Valores reais de IngredientUnit — não invente sigla aqui.
  const mapa: Record<string, string> = {
    KG: "quilos",
    G: "gramas",
    LITRO: "litros",
    ML: "mililitros",
    UNIDADE: "unidades",
    PACOTE: "pacotes",
    PORCAO: "porções",
    BOTIJAO: "botijões",
    CAIXA: "caixas",
  };
  return mapa[unidade] ?? unidade.toLowerCase();
}
