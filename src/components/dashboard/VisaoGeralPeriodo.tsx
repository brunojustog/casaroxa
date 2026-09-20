import { formatBRL } from "@/lib/format";
import type { OverviewPeriodo } from "@/server/services/overview.service";
import {
  alvoDoPeriodo,
  pctDoAlvo,
  faltaParaBreakEven,
  projecaoDoMes,
  type PeriodoResolvido,
} from "@/domain/dashboard-period";

/**
 * Os três blocos da Visão Geral: alvo × real, de onde vem, mídia e ritmo.
 *
 * Tudo aqui responde ao MESMO período. O painel anterior misturava "últimos 30 dias" com
 * "mês corrente" lado a lado, e os dois números nunca fechavam.
 */

function Bloco({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xs font-bold uppercase tracking-wider text-roxa-700">{titulo}</h2>
      {children}
    </section>
  );
}

function Cartao({
  children,
  className = "",
  tracejado = false,
}: {
  children: React.ReactNode;
  className?: string;
  tracejado?: boolean;
}) {
  return (
    <div
      className={[
        "rounded-2xl bg-white p-5",
        tracejado ? "border border-dashed border-roxa-400" : "border border-slate-200",
        className,
      ].join(" ")}
    >
      {children}
    </div>
  );
}

const pct = (n: number) => `${n.toFixed(1).replace(".", ",")}%`;

export function VisaoGeralPeriodo({
  dados,
  periodo,
  alvoMensal,
  ticketAlvo,
  cmvMeta,
  agora,
}: {
  dados: OverviewPeriodo;
  periodo: PeriodoResolvido;
  alvoMensal: number;
  ticketAlvo: number;
  /** FRAÇÃO (0,50 = 50%), como o resto do sistema guarda CMV. */
  cmvMeta: number;
  agora: Date;
}) {
  const { dre, origens, dias, mei } = dados;

  const alvo = alvoDoPeriodo(alvoMensal, periodo);
  const progresso = pctDoAlvo(dre.revenue, alvo);
  const falta = faltaParaBreakEven(dre.fixedCosts, dre.revenue, dre.cmvPct);
  const projecao = projecaoDoMes(dre.revenue, agora, periodo);

  const corProgresso =
    progresso === null ? "bg-slate-300" : progresso >= 90 ? "bg-green-600" : progresso >= 60 ? "bg-amber-600" : "bg-red-700";
  const textoProgresso =
    progresso === null ? "text-slate-500" : progresso >= 90 ? "text-green-700" : progresso >= 60 ? "text-amber-700" : "text-red-700";

  const ticketOk = dre.avgTicket >= ticketAlvo && ticketAlvo > 0;
  // dre.cmvPct e cmvMeta são FRAÇÕES; viram percentual só na exibição.
  const cmvOk = dre.cmvPct > 0 && dre.cmvPct <= cmvMeta;

  const maiorOrigem = Math.max(...origens.map((o) => o.receita), 1);
  const totalOrigem = origens.reduce((a, o) => a + o.receita, 0) || 1;
  const corOrigem: Record<string, string> = {
    WHATSAPP: "bg-green-600",
    LOJA: "bg-roxa-700",
    SITE: "bg-sky-600",
    IFOOD: "bg-red-600",
    OUTRO: "bg-slate-400",
  };

  const maiorDia = Math.max(...dias.map((d) => d.receita), 1);
  const receitaFds = dias.filter((d) => d.dow === 0 || d.dow === 6).reduce((a, d) => a + d.receita, 0);
  const totalDias = dias.reduce((a, d) => a + d.receita, 0);
  const pctFds = totalDias > 0 ? Math.round((receitaFds / totalDias) * 100) : 0;

  return (
    <div className="flex flex-col gap-7">
      {/* ---------- 1. alvo × real ---------- */}
      <Bloco titulo="Alvo × real">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
          <Cartao className="lg:col-span-2">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Faturamento
              </span>
              <span className="text-xs text-slate-500">
                {alvo > 0 ? `alvo ${formatBRL(alvo)}` : "sem alvo definido"}
              </span>
            </div>
            <div className="mt-3 flex flex-wrap items-baseline gap-3">
              <span className="whitespace-nowrap text-3xl font-bold text-slate-900 xl:text-4xl">{formatBRL(dre.revenue)}</span>
              {progresso !== null && (
                <span className={`text-base font-bold ${textoProgresso}`}>
                  {pct(progresso)} do alvo
                </span>
              )}
            </div>
            <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-roxa-100">
              <div
                className={`h-full rounded-full ${corProgresso}`}
                style={{ width: `${Math.min(progresso ?? 0, 100)}%` }}
              />
            </div>
            {projecao !== null && (
              <p className="mt-3 text-sm text-slate-600">
                No ritmo atual fecha em cerca de {formatBRL(projecao)}.
              </p>
            )}
          </Cartao>

          <Cartao>
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Resultado
            </span>
            <p
              className={`mt-2 whitespace-nowrap text-2xl font-bold xl:text-3xl ${dre.operatingResult < 0 ? "text-red-700" : "text-green-700"}`}
            >
              {formatBRL(dre.operatingResult)}
            </p>
            <p className="mt-2 text-sm text-slate-600">
              {falta === null
                ? "sem venda suficiente para projetar a margem"
                : falta > 0
                  ? `faltam ${formatBRL(falta)} para cobrir o custo fixo`
                  : `acima do custo fixo de ${formatBRL(dre.fixedCosts)}`}
            </p>
          </Cartao>

          <div className="flex flex-col gap-4">
            <Cartao className="flex-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Ticket médio
              </span>
              <div className="mt-1 flex flex-wrap items-baseline gap-2">
                <span className="whitespace-nowrap text-xl font-bold text-slate-900 xl:text-2xl">{formatBRL(dre.avgTicket)}</span>
                {ticketAlvo > 0 && dre.salesCount > 0 && (
                  <span className={`text-xs font-bold ${ticketOk ? "text-green-700" : "text-amber-700"}`}>
                    {ticketOk ? "acima do alvo" : "abaixo do alvo"}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">alvo {formatBRL(ticketAlvo)}</p>
            </Cartao>
            <Cartao className="flex-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                CMV real
              </span>
              <div className="mt-1 flex flex-wrap items-baseline gap-2">
                <span className="text-2xl font-bold text-slate-900">
                  {dre.cmvPct > 0 ? pct(dre.cmvPct * 100) : "—"}
                </span>
                {dre.cmvPct > 0 && (
                  <span className={`text-xs font-bold ${cmvOk ? "text-green-700" : "text-red-700"}`}>
                    {cmvOk ? "dentro da meta" : "acima da meta"}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">meta {pct(cmvMeta * 100)}</p>
            </Cartao>
          </div>
        </div>
      </Bloco>

      {/* ---------- 2. de onde vem ---------- */}
      <Bloco titulo="De onde vem">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Cartao>
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Origem das vendas
            </span>
            <ul className="mt-4 flex flex-col gap-3">
              {origens.map((o) => {
                const share = Math.round((o.receita / totalOrigem) * 1000) / 10;
                return (
                  <li key={o.source} className="flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span
                        className={`text-sm font-semibold ${o.receita > 0 ? "text-slate-900" : "text-slate-400"}`}
                      >
                        {o.rotulo}
                      </span>
                      <span className="text-xs text-slate-600">
                        {o.receita > 0
                          ? `${formatBRL(o.receita)} · ${pct(share)} · ${o.vendas} ${o.vendas === 1 ? "venda" : "vendas"}`
                          : "nenhuma venda"}
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full ${corOrigem[o.source] ?? "bg-slate-400"}`}
                        style={{ width: `${o.receita > 0 ? Math.max((o.receita / maiorOrigem) * 100, 3) : 0}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </Cartao>

          <Cartao>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Receita por dia da semana
              </span>
              {totalDias > 0 && (
                <span className="text-xs text-slate-500">fim de semana = {pctFds}%</span>
              )}
            </div>
            <div className="mt-4 flex h-[150px] items-end gap-2">
              {dias.map((d) => {
                const forte = d.receita / maiorDia > 0.5;
                return (
                  <div key={d.dow} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
                    <span className="text-[11px] font-bold text-slate-600">
                      {d.receita > 0 ? formatBRL(d.receita).replace("R$ ", "") : "—"}
                    </span>
                    <div
                      className={`w-full rounded-t-md ${forte ? "bg-roxa-900" : d.receita > 0 ? "bg-roxa-400" : "bg-slate-200"}`}
                      style={{ height: `${d.receita > 0 ? Math.max((d.receita / maiorDia) * 104, 5) : 2}px` }}
                    />
                    <span className="text-xs font-semibold text-slate-500">{d.rotulo}</span>
                  </div>
                );
              })}
            </div>
          </Cartao>
        </div>
      </Bloco>

      {/* ---------- 3. mídia e ritmo ---------- */}
      <Bloco titulo="Mídia e ritmo">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Cartao tracejado className="lg:col-span-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Investimento em mídia
              </span>
              <span className="rounded-full bg-roxa-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-roxa-800">
                aguardando integração
              </span>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
              {[
                { rotulo: "gasto no período", valor: "[META]" },
                { rotulo: "gasto no período", valor: "[GOOGLE]" },
                { rotulo: "mídia sobre faturamento", valor: "[%]" },
              ].map((c, i) => (
                <div key={i} className="flex flex-col gap-0.5">
                  <span className="text-2xl font-bold text-slate-400">{c.valor}</span>
                  <span className="text-xs text-slate-500">{c.rotulo}</span>
                </div>
              ))}
            </div>
            <p className="mt-3 border-t border-slate-100 pt-3 text-xs leading-relaxed text-slate-600">
              Estes números virão da API do Meta e do Google. <strong>Não dá para mostrar ROAS
              por canal</strong>: nada liga o clique no anúncio à venda no WhatsApp — o que
              cabe aqui é quanto do faturamento foi gasto em mídia.
            </p>
          </Cartao>

          <div className="flex flex-col gap-4">
            <Cartao>
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Vendas no período
              </span>
              <p className="mt-1 text-2xl font-bold text-slate-900">{dre.salesCount}</p>
              <p className="text-xs text-slate-500">
                {dre.salesCount > 0 ? `média de ${formatBRL(dre.avgTicket)} por venda` : "nenhuma venda"}
              </p>
            </Cartao>
            <Cartao className="flex-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Teto MEI · {agora.getFullYear()}
              </span>
              <div className="mt-1 flex flex-wrap items-baseline gap-2">
                <span className="whitespace-nowrap text-xl font-bold text-slate-900">{formatBRL(mei.acumulado)}</span>
                <span
                  className={`text-xs font-bold ${mei.pct >= 85 ? "text-red-700" : mei.pct >= 70 ? "text-amber-700" : "text-green-700"}`}
                >
                  {pct(mei.pct)}
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full ${mei.pct >= 85 ? "bg-red-600" : mei.pct >= 70 ? "bg-amber-500" : "bg-green-600"}`}
                  style={{ width: `${Math.min(mei.pct, 100)}%` }}
                />
              </div>
              <p className="mt-1.5 text-xs text-slate-500">de {formatBRL(mei.teto)} no ano</p>
            </Cartao>
          </div>
        </div>
      </Bloco>
    </div>
  );
}
