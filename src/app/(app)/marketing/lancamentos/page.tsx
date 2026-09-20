import Link from "next/link";
import { PageHeader } from "@/components/layout/PageHeader";
import { LancamentoMidiaForm } from "@/components/marketing/LancamentoMidiaForm";
import { listarGastos, campanhasConhecidas } from "@/server/services/marketing.service";
import { FUSO_CASA } from "@/domain/dia-sao-paulo";
import { requireRole } from "@/server/auth-helpers";

export const dynamic = "force-dynamic";

export default async function LancamentosMidiaPage() {
  await requireRole("ADMIN");

  const agora = new Date();
  const hoje = new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO_CASA,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(agora);
  const [ano, mes] = hoje.split("-").map(Number);

  const [gastos, campanhas] = await Promise.all([
    listarGastos(ano, mes),
    campanhasConhecidas(),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Lançar gasto de mídia"
        description="O gasto dos anúncios não vem sozinho do Meta ainda — digite aqui uma vez por semana."
      />

      <p className="text-sm">
        <Link href="/marketing" className="font-semibold text-roxa-700 underline">
          ← voltar para o dia a dia
        </Link>
      </p>

      <LancamentoMidiaForm
        hoje={hoje}
        campanhasConhecidas={campanhas}
        gastos={gastos.map((g) => ({
          id: g.id,
          date: g.date.toISOString().slice(0, 10),
          platform: String(g.platform),
          campaign: g.campaign,
          spend: Number(g.spend),
          results: g.results,
          resultType: g.resultType,
          notes: g.notes,
        }))}
      />
    </div>
  );
}
