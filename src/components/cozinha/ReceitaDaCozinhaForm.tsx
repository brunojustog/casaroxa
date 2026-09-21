"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { salvarReceitaDaCozinhaAction } from "@/server/actions/cozinha";
import type { IngredienteBusca, ProdutoParaReceita } from "@/server/services/cozinha.service";
import {
  unidadePorExtenso,
  lerQuantidade,
  quantidadeSuspeita,
  avisoDeQuantidade,
} from "@/domain/quantidade-cozinha";

/**
 * Cadastro de receita pela cozinha.
 *
 * Regras de linguagem: é "Receita", nunca "ficha técnica". Nenhum preço, custo, margem ou
 * CMV aparece — ela cadastra o que vai na panela.
 *
 * A unidade nunca é escolhida: vem do próprio ingrediente. Ela digita só o número, com
 * teclado numérico.
 *
 * Duas defesas contra o erro de ordem de grandeza (os ingredientes estão em unidades
 * misturadas — grama, quilo, ml, unidade):
 *
 *  1. A quantidade só abre DEPOIS do ingrediente escolhido, e o campo já diz a unidade
 *     ("Quanto vai, em gramas?"). Com o campo vazio ela não tem como adivinhar.
 *  2. Antes de salvar, valor fora de escala pergunta em vez de gravar calado. Digitar 500
 *     num ingrediente medido em quilos erra o custo em 1000× e a cascata leva isso pro CMV
 *     sem nada na tela gritar.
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
  /** Avisos de quantidade fora de escala, aguardando ela confirmar. */
  const [conferir, setConferir] = useState<string[] | null>(null);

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

  /**
   * `confirmado` só vem true depois que ela olhou os avisos e disse que é isso mesmo.
   * A trava nunca bloqueia: ela é quem sabe a receita — a tela só se recusa a gravar
   * um número fora de escala sem perguntar.
   */
  function salvar(confirmado = false) {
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

    if (!confirmado) {
      const avisos = linhas.flatMap((l) => {
        const ing = l.ingredientId ? porId.get(l.ingredientId) : null;
        if (!ing) return [];
        const valor = lerQuantidade(l.quantidade);
        if (valor === null || !quantidadeSuspeita(ing.unidade, valor)) return [];
        return [avisoDeQuantidade(ing.nome, ing.unidade, valor)];
      });
      if (avisos.length > 0) {
        setConferir(avisos);
        return;
      }
    }
    setConferir(null);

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

              {/*
                Sem ingrediente escolhido não existe unidade, e sem unidade o número não
                quer dizer nada. Por isso o campo fica fechado até ela escolher — em vez de
                aceitar um "500" que tanto pode ser meio quilo quanto meia tonelada.
              */}
              <div className="mt-3 flex items-center gap-3">
                <label htmlFor={`qtd-${l.chave}`} className="sr-only">
                  {ing ? `Quantidade em ${unidadePorExtenso(ing.unidade)}` : "Quantidade"}
                </label>
                <input
                  id={`qtd-${l.chave}`}
                  inputMode="decimal"
                  value={l.quantidade}
                  disabled={!ing}
                  onChange={(e) => atualizar(l.chave, { quantidade: e.target.value })}
                  placeholder={ing ? `Quanto vai, em ${unidadePorExtenso(ing.unidade)}?` : "Escolha o ingrediente primeiro"}
                  className="min-h-[56px] w-full rounded-xl border-2 border-slate-300 px-4 text-xl font-semibold text-slate-900 placeholder:text-base placeholder:font-normal focus:border-roxa-600 focus:outline-none disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400"
                />
                {ing && (
                  <span className="flex-none text-xl font-semibold text-slate-500">
                    {unidadePorExtenso(ing.unidade)}
                  </span>
                )}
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

      {/* Pergunta, não bloqueia: quem sabe a receita é ela. */}
      {conferir && (
        <div role="alert" className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-4">
          <p className="text-lg font-bold text-amber-900">Confere esta quantidade?</p>
          <ul className="mt-2 flex flex-col gap-2">
            {conferir.map((aviso) => (
              <li key={aviso} className="text-base text-amber-900">
                {aviso}
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() => setConferir(null)}
              className="min-h-[56px] flex-1 rounded-xl bg-amber-600 px-4 text-lg font-bold text-white"
            >
              Vou corrigir
            </button>
            <button
              type="button"
              onClick={() => salvar(true)}
              disabled={pendente}
              className="min-h-[56px] flex-1 rounded-xl border-2 border-amber-600 px-4 text-lg font-semibold text-amber-900 disabled:opacity-60"
            >
              Está certo, pode salvar
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => salvar()}
        disabled={pendente}
        className="min-h-[64px] rounded-2xl bg-roxa-900 px-6 text-xl font-bold text-white disabled:opacity-60"
      >
        {pendente ? "Salvando…" : "Salvar receita"}
      </button>
    </div>
  );
}
