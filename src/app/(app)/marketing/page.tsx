import Link from "next/link";
import { PageHeader } from "@/components/layout/PageHeader";
import { PainelMarketingClient } from "@/components/marketing/PainelMarketingClient";
import { getPainelMarketing } from "@/server/services/marketing.service";
import { FUSO_CASA } from "@/domain/dia-sao-paulo";
import { requireRole } from "@/server/auth-helpers";

export const dynamic = "force-dynamic";

const MESES = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

/** Mês corrente no fuso da casa — não no fuso do servidor, que roda em UTC. */
function mesCorrenteSP(agora: Date): { ano: number; mes: number } {
  const [ano, mes] = new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO_CASA,
    year: "numeric",
    month: "2-digit",
  })
    .format(agora)
    .split("-")
    .map(Number);
  return { ano, mes };
}

function lerMes(raw: string | undefined, agora: Date): { ano: number; mes: number } {
  const m = (raw ?? "").match(/^(\d{4})-(\d{2})$/);
  if (!m) return mesCorrenteSP(agora);
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  if (mes < 1 || mes > 12) return mesCorrenteSP(agora);
  return { ano, mes };
}

function deslocar(ano: number, mes: number, passo: number): string {
  const d = new Date(Date.UTC(ano, mes - 1 + passo, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default async function MarketingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole("ADMIN");

  const sp = await searchParams;
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const agora = new Date();
  const { ano, mes } = lerMes(um(sp.mes), agora);

  const dados = await getPainelMarketing(ano, mes, agora);
  const atual = mesCorrenteSP(agora);
  const ehMesCorrente = atual.ano === ano && atual.mes === mes;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dia a dia"
        description={`Vendas e mídia de ${MESES[mes - 1]} de ${ano}, dia por dia.`}
      />

      <nav className="flex flex-wrap items-center gap-2" aria-label="Escolher mês">
        <Link
          href={`/marketing?mes=${deslocar(ano, mes, -1)}`}
          className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          ← {MESES[(mes + 10) % 12]}
        </Link>
        {!ehMesCorrente && (
          <Link
            href="/marketing"
            className="inline-flex min-h-[44px] items-center rounded-lg bg-roxa-900 px-4 text-sm font-semibold text-white"
          >
            Voltar para o mês atual
          </Link>
        )}
        {!ehMesCorrente && (
          <Link
            href={`/marketing?mes=${deslocar(ano, mes, 1)}`}
            className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            {MESES[mes % 12]} →
          </Link>
        )}
      </nav>

      <PainelMarketingClient dados={dados} />
    </div>
  );
}
