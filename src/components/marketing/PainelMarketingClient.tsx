"use client";

import { useState } from "react";
import Link from "next/link";
import { formatBRL } from "@/lib/format";
import type { PainelMarketing, DiaDoMes } from "@/server/services/marketing.service";

/**
 * O mês dia a dia. O calendário é o coração: cada dia mostra quanto entrou, quantas
 * vendas, e um ponto quando teve anúncio no ar. Tocar num dia abre o detalhe.
 *
 * Client component porque a seleção de dia é interação pura — nada aqui refaz consulta.
 */

const DOW_CURTO = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const DOW_LONGO = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const MESES = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

/** R$ 1.234 → "1,2k"; mantém o número do dia legível numa célula pequena. */
function compacto(n: number): string {
  if (!n) return "—";
  if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(".", ",") + "k";
  return String(Math.round(n));
}

const pctTexto = (n: number) => `${n.toFixed(1).replace(".", ",")}%`;

export function PainelMarketingClient({ dados }: { dados: PainelMarketing }) {
  const comVenda = [...dados.dias].reverse().find((d) => d.vendas > 0);
  const [selecionado, setSelecionado] = useState<string>(
    comVenda?.dia ?? dados.dias[0]?.dia ?? "",
  );

  const dia = dados.dias.find((d) => d.dia === selecionado) ?? null;
  const maiorReceita = Math.max(...dados.dias.map((d) => d.receita), 1);
  const progresso = dados.meta > 0 ? (dados.receita / dados.meta) * 100 : 0;

  // Quantas células vazias antes do dia 1, para o mês cair na coluna certa.
  const lead = dados.dias[0]?.dow ?? 0;

  return (
    <div className="flex flex-col gap-7">
      {/* meta do mês */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span className="whitespace-nowrap text-3xl font-bold tabular-nums text-slate-900">
            {formatBRL(dados.receita)}
          </span>
          {dados.meta > 0 && (
            <>
              <span className="text-sm text-slate-600">de {formatBRL(dados.meta)}</span>
              <span className="ml-auto text-sm font-semibold tabular-nums text-slate-600">
                {pctTexto(progresso)}
              </span>
            </>
          )}
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-roxa-700"
            style={{ width: `${Math.min(progresso, 100)}%` }}
          />
        </div>
        <p className="mt-3 text-sm text-slate-600">
          {dados.vendas} {dados.vendas === 1 ? "venda concluída" : "vendas concluídas"} · ticket
          médio {formatBRL(dados.ticket)} · {formatBRL(dados.midia)} investidos em mídia
        </p>
      </section>

      {/* calendário */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-900">Calendário do mês</h2>
          <p className="text-xs text-slate-500">toque num dia para ver o detalhe</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3">
          <div className="mb-1.5 grid grid-cols-7 gap-1">
            {DOW_CURTO.map((w) => (
              <span key={w} className="text-center text-[10px] uppercase tracking-wider text-slate-400">
                {w}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: lead }, (_, i) => (
              <div key={`vazio-${i}`} className="min-h-[62px]" />
            ))}

            {dados.dias.map((d) => {
              if (d.futuro) {
                return (
                  <div
                    key={d.dia}
                    className="flex min-h-[62px] flex-col items-center rounded-lg border border-dashed border-slate-200 px-1 pt-1.5"
                  >
                    <span className="text-[10px] text-slate-400">{d.numero}</span>
                  </div>
                );
              }
              const intensidade = d.receita > 0 ? Math.round(12 + (d.receita / maiorReceita) * 76) : 0;
              const forte = intensidade > 45;
              const ativo = d.dia === selecionado;
              return (
                <button
                  key={d.dia}
                  type="button"
                  aria-pressed={ativo}
                  onClick={() => setSelecionado(d.dia)}
                  className={[
                    "relative flex min-h-[62px] flex-col items-center gap-0.5 rounded-lg px-1 pt-1.5 text-center transition",
                    ativo ? "border-2 border-roxa-700" : "border-2 border-transparent hover:border-roxa-300",
                    d.receita > 0 ? "" : "bg-slate-50",
                  ].join(" ")}
                  style={
                    d.receita > 0
                      ? { backgroundColor: `color-mix(in oklab, #581c87 ${intensidade}%, #ffffff)` }
                      : undefined
                  }
                >
                  <span className={`text-[10px] leading-none ${forte ? "text-roxa-100" : "text-slate-400"}`}>
                    {d.numero}
                  </span>
                  <span
                    className={`text-xs font-bold tabular-nums leading-tight ${
                      forte ? "text-white" : d.receita > 0 ? "text-slate-900" : "text-slate-400"
                    }`}
                  >
                    {compacto(d.receita)}
                  </span>
                  <span className={`text-[9px] leading-none ${forte ? "text-roxa-100" : "text-slate-400"}`}>
                    {d.vendas > 0 ? `${d.vendas} ${d.vendas === 1 ? "venda" : "vendas"}` : "sem venda"}
                  </span>
                  {d.midia > 0 && (
                    <span
                      className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-orange-500"
                      aria-label="teve anúncio no ar"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block h-2.5 w-3.5 rounded-sm" style={{ backgroundColor: "color-mix(in oklab, #581c87 18%, #ffffff)" }} />
              dia fraco
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block h-2.5 w-3.5 rounded-sm" style={{ backgroundColor: "color-mix(in oklab, #581c87 85%, #ffffff)" }} />
              dia forte
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block h-1.5 w-1.5 rounded-full bg-orange-500" />
              teve anúncio no ar
            </span>
          </div>
        </div>

        {/* detalhe do dia */}
        {dia && <DetalheDoDia dia={dia} />}
      </section>

      {/* canais */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-900">De onde veio a venda</h2>
          <p className="text-xs text-slate-500">acumulado do mês</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <ul className="flex flex-col divide-y divide-slate-100">
            {dados.porCanal.map((c) => {
              const maior = Math.max(...dados.porCanal.map((x) => x.receita), 1);
              const cor =
                c.key === "whatsapp" ? "bg-roxa-800" : c.key === "balcao" ? "bg-roxa-500" : "bg-orange-500";
              return (
                <li key={c.key} className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0">
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-sm font-semibold text-slate-900">{c.rotulo}</span>
                    <span className="text-xs text-slate-500">
                      {c.vendas} {c.vendas === 1 ? "venda" : "vendas"}
                    </span>
                    <span className="ml-auto whitespace-nowrap text-sm font-bold tabular-nums text-slate-900">
                      {formatBRL(c.receita)}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div className={`h-full rounded-full ${cor}`} style={{ width: `${(c.receita / maior) * 100}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {/* campanhas */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-900">Campanhas no mês</h2>
          <Link href="/marketing/lancamentos" className="text-xs font-semibold text-roxa-700 underline">
            lançar gasto de mídia
          </Link>
        </div>
        {dados.campanhas.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">
            Nenhum gasto de mídia lançado neste mês.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full min-w-[520px] border-collapse">
              <thead>
                <tr className="border-b border-slate-200">
                  <Th className="text-left">Campanha</Th>
                  <Th>Investido</Th>
                  <Th>Resultados</Th>
                  <Th>Custo por resultado</Th>
                </tr>
              </thead>
              <tbody>
                {dados.campanhas.map((c) => (
                  <tr key={`${c.platform}-${c.campaign}`} className="border-b border-slate-100 last:border-0">
                    <Td className="text-left font-medium">
                      {c.campaign}
                      {c.platform !== "META" && (
                        <span className="ml-2 text-[10px] uppercase text-slate-400">{c.platform}</span>
                      )}
                    </Td>
                    <Td>{formatBRL(c.spend)}</Td>
                    <Td>
                      {c.results > 0 ? `${c.results}${c.resultType ? ` ${c.resultType.toLowerCase()}` : ""}` : "—"}
                    </Td>
                    <Td>{c.custoPorResultado !== null ? formatBRL(c.custoPorResultado) : "—"}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* fins de semana */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-900">Fim de semana contra fim de semana</h2>
          <p className="text-xs text-slate-500">sábado + domingo</p>
        </div>
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full min-w-[560px] border-collapse">
            <thead>
              <tr className="border-b border-slate-200">
                <Th className="text-left">Fim de semana</Th>
                <Th>Receita</Th>
                <Th>Vendas</Th>
                <Th>Ticket</Th>
                <Th>Mídia</Th>
                <Th>Balcão</Th>
              </tr>
            </thead>
            <tbody>
              {dados.fins.map((f, i) => {
                const anterior = i > 0 ? dados.fins[i - 1] : null;
                return (
                  <tr key={f.label} className="border-b border-slate-100 last:border-0">
                    <Td className="text-left font-medium">{f.label}</Td>
                    <Td>
                      {formatBRL(f.receita)}
                      <Delta atual={f.receita} anterior={anterior?.receita} />
                    </Td>
                    <Td>{f.vendas}</Td>
                    <Td>
                      {formatBRL(f.ticket)}
                      <Delta atual={f.ticket} anterior={anterior?.ticket} />
                    </Td>
                    <Td>{f.midia > 0 ? formatBRL(f.midia) : "—"}</Td>
                    <Td>
                      {formatBRL(f.balcao)}
                      <Delta atual={f.balcao} anterior={anterior?.balcao} />
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function DetalheDoDia({ dia }: { dia: DiaDoMes }) {
  const data = new Date(`${dia.dia}T12:00:00Z`);
  const stats: Array<[string, string, string?]> = [
    ["Receita", dia.receita > 0 ? formatBRL(dia.receita) : "—"],
    ["Vendas", dia.vendas > 0 ? String(dia.vendas) : "—"],
    ["WhatsApp", dia.porCanal.whatsapp.receita > 0 ? formatBRL(dia.porCanal.whatsapp.receita) : "—",
      dia.porCanal.whatsapp.vendas > 0 ? `${dia.porCanal.whatsapp.vendas}v` : undefined],
    ["Balcão", dia.porCanal.balcao.receita > 0 ? formatBRL(dia.porCanal.balcao.receita) : "—",
      dia.porCanal.balcao.vendas > 0 ? `${dia.porCanal.balcao.vendas}v` : undefined],
    ["Site / encomenda", dia.porCanal.site.receita > 0 ? formatBRL(dia.porCanal.site.receita) : "—",
      dia.porCanal.site.vendas > 0 ? `${dia.porCanal.site.vendas}v` : undefined],
    ["Mídia", dia.midia > 0 ? formatBRL(dia.midia) : "—",
      dia.resultados > 0 ? `${dia.resultados} result.` : undefined],
  ];

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-2">
        <span className="text-base font-semibold text-slate-900">
          {data.getUTCDate()} de {MESES[data.getUTCMonth()]} · {DOW_LONGO[dia.dow]}
        </span>
        {dia.campanhas.map((c) => (
          <span key={c} className="rounded-full border border-orange-400 px-2 py-0.5 text-[10px] uppercase tracking-wide text-orange-700">
            {c} no ar
          </span>
        ))}
        {dia.canceladas > 0 && (
          <span className="rounded-full border border-slate-300 px-2 py-0.5 text-[10px] uppercase tracking-wide text-slate-600">
            {dia.canceladas} cancelada{dia.canceladas === 1 ? "" : "s"}
          </span>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
        {stats.map(([k, v, extra]) => (
          <div key={k}>
            <dt className="text-[10px] uppercase tracking-wider text-slate-400">{k}</dt>
            <dd className="mt-0.5 whitespace-nowrap text-base font-bold tabular-nums text-slate-900">
              {v}
              {extra && <span className="ml-1 text-[11px] font-normal text-slate-400">{extra}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Delta({ atual, anterior }: { atual: number; anterior?: number }) {
  if (!anterior || anterior === 0) return null;
  const pct = ((atual - anterior) / anterior) * 100;
  const quase = Math.abs(pct) < 3;
  const cor = quase ? "text-slate-400" : pct > 0 ? "text-green-700" : "text-red-700";
  return (
    <span className={`ml-1.5 text-[11px] ${cor}`}>
      {pct > 0 ? "+" : ""}
      {pct.toFixed(0)}%
    </span>
  );
}

function Th({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <th className={`px-3.5 py-2.5 text-right text-[10px] font-medium uppercase tracking-wider text-slate-400 ${className}`}>
      {children}
    </th>
  );
}

function Td({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <td className={`whitespace-nowrap px-3.5 py-2.5 text-right text-sm tabular-nums text-slate-700 ${className}`}>
      {children}
    </td>
  );
}
