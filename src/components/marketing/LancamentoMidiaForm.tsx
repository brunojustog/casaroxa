"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { salvarGastoMidiaAction, removerGastoMidiaAction } from "@/server/actions/marketing";
import { formatBRL } from "@/lib/format";

/**
 * Digitação do gasto de mídia, uma vez por semana, olhando o painel do Meta.
 *
 * Relançar o mesmo dia + plataforma + campanha SUBSTITUI o valor (upsert no servidor).
 * É o comportamento que o operador espera ao conferir e corrigir; somar silenciosamente
 * daria número inflado sem ninguém perceber.
 */

export type GastoListado = {
  id: string;
  date: string; // YYYY-MM-DD
  platform: string;
  campaign: string;
  spend: number;
  results: number | null;
  resultType: string | null;
  notes: string | null;
};

export function LancamentoMidiaForm({
  gastos,
  campanhasConhecidas,
  hoje,
}: {
  gastos: GastoListado[];
  campanhasConhecidas: string[];
  hoje: string;
}) {
  const router = useRouter();
  const [pendente, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const [date, setDate] = useState(hoje);
  const [platform, setPlatform] = useState("META");
  const [campaign, setCampaign] = useState("");
  const [spend, setSpend] = useState("");
  const [results, setResults] = useState("");
  const [resultType, setResultType] = useState("CONVERSAS");
  const [notes, setNotes] = useState("");

  function salvar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setOk(null);

    const valor = Number(spend.replace(/\./g, "").replace(",", "."));
    if (!Number.isFinite(valor)) {
      setErro("Informe quanto foi gasto, em reais.");
      return;
    }
    const qtd = results.trim() === "" ? null : Number(results.replace(/\D/g, ""));

    startTransition(async () => {
      const r = await salvarGastoMidiaAction({
        date,
        platform,
        campaign,
        spend: valor,
        results: qtd,
        resultType: resultType.trim() === "" ? null : resultType,
        notes: notes.trim() === "" ? null : notes,
      });
      if (!r.ok) {
        setErro(r.error);
        return;
      }
      setOk(`Lançamento de ${date.split("-").reverse().join("/")} salvo.`);
      setCampaign("");
      setSpend("");
      setResults("");
      setNotes("");
      router.refresh();
    });
  }

  function remover(id: string) {
    setErro(null);
    setOk(null);
    startTransition(async () => {
      const r = await removerGastoMidiaAction({ id });
      if (!r.ok) {
        setErro(r.error);
        return;
      }
      setOk("Lançamento removido.");
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={salvar} className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Campo id="mid-data" rotulo="Dia do gasto">
            <input
              id="mid-data"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={entrada}
            />
          </Campo>

          <Campo id="mid-plataforma" rotulo="Plataforma">
            <select
              id="mid-plataforma"
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
              className={entrada}
            >
              <option value="META">Meta (Instagram / Facebook)</option>
              <option value="GOOGLE">Google</option>
              <option value="OUTRO">Outro</option>
            </select>
          </Campo>

          <Campo id="mid-campanha" rotulo="Campanha" dica="Ex.: MARMITAS, ASSADOS, DISTRIBUICAO">
            <input
              id="mid-campanha"
              required
              list="campanhas-conhecidas"
              value={campaign}
              onChange={(e) => setCampaign(e.target.value)}
              placeholder="MARMITAS"
              className={entrada}
            />
            <datalist id="campanhas-conhecidas">
              {campanhasConhecidas.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Campo>

          <Campo id="mid-gasto" rotulo="Gasto no dia">
            <input
              id="mid-gasto"
              required
              inputMode="decimal"
              value={spend}
              onChange={(e) => setSpend(e.target.value)}
              placeholder="25,00"
              className={entrada}
            />
          </Campo>

          <Campo id="mid-result" rotulo="Resultados" dica="opcional">
            <input
              id="mid-result"
              inputMode="numeric"
              value={results}
              onChange={(e) => setResults(e.target.value)}
              placeholder="12"
              className={entrada}
            />
          </Campo>

          <Campo id="mid-tipo" rotulo="O que foi medido" dica="opcional">
            <input
              id="mid-tipo"
              list="tipos-resultado"
              value={resultType}
              onChange={(e) => setResultType(e.target.value)}
              placeholder="CONVERSAS"
              className={entrada}
            />
            <datalist id="tipos-resultado">
              <option value="CONVERSAS" />
              <option value="VISITAS" />
              <option value="CLIQUES" />
              <option value="ALCANCE" />
            </datalist>
          </Campo>
        </div>

        <div className="mt-4">
          <Campo id="mid-obs" rotulo="Observação" dica="opcional">
            <input
              id="mid-obs"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex.: subiu o criativo novo"
              className={entrada}
            />
          </Campo>
        </div>

        {erro && (
          <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
            {erro}
          </p>
        )}
        {ok && (
          <p role="status" className="mt-4 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">
            {ok}
          </p>
        )}

        <button
          type="submit"
          disabled={pendente}
          className="mt-5 min-h-[48px] w-full rounded-xl bg-roxa-900 px-6 text-base font-semibold text-white disabled:opacity-60 sm:w-auto"
        >
          {pendente ? "Salvando…" : "Salvar lançamento"}
        </button>
        <p className="mt-2 text-xs text-slate-500">
          Lançar o mesmo dia, plataforma e campanha de novo <strong>substitui</strong> o valor
          anterior — não soma.
        </p>
      </form>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold text-slate-900">Lançado neste mês</h2>
        {gastos.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">
            Nenhum gasto lançado ainda.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full min-w-[560px] border-collapse">
              <thead>
                <tr className="border-b border-slate-200">
                  {["Dia", "Campanha", "Plataforma", "Gasto", "Resultados", ""].map((h, i) => (
                    <th
                      key={h + i}
                      className={`px-3.5 py-2.5 text-[10px] font-medium uppercase tracking-wider text-slate-400 ${
                        i === 0 || i === 1 ? "text-left" : "text-right"
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {gastos.map((g) => (
                  <tr key={g.id} className="border-b border-slate-100 last:border-0">
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-sm tabular-nums text-slate-700">
                      {g.date.split("-").reverse().join("/")}
                    </td>
                    <td className="px-3.5 py-2.5 text-sm font-medium text-slate-900">{g.campaign}</td>
                    <td className="px-3.5 py-2.5 text-right text-xs uppercase text-slate-500">{g.platform}</td>
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-right text-sm tabular-nums text-slate-700">
                      {formatBRL(g.spend)}
                    </td>
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-right text-sm tabular-nums text-slate-700">
                      {g.results !== null
                        ? `${g.results}${g.resultType ? ` ${g.resultType.toLowerCase()}` : ""}`
                        : "—"}
                    </td>
                    <td className="px-3.5 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => remover(g.id)}
                        disabled={pendente}
                        className="min-h-[44px] rounded-lg px-3 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
                      >
                        Remover
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

const entrada =
  "min-h-[48px] w-full rounded-lg border border-slate-300 px-3 text-base text-slate-900 focus:border-roxa-600 focus:outline-none focus:ring-2 focus:ring-roxa-200";

function Campo({
  id,
  rotulo,
  dica,
  children,
}: {
  id: string;
  rotulo: string;
  dica?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-slate-700">
        {rotulo}
        {dica && <span className="ml-1.5 font-normal text-slate-400">{dica}</span>}
      </label>
      {children}
    </div>
  );
}
