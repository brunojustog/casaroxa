import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarClock, Plus, Sparkles, ExternalLink } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { listRaffleCampaigns } from "@/server/services/raffle.service";
import { auth } from "@/server/auth";

export const dynamic = "force-dynamic";

const fmtDay = (d: Date) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "2-digit" }).format(d);

const STATUS: Record<string, { label: string; cls: string }> = {
  DRAFT: { label: "Rascunho", cls: "bg-slate-100 text-slate-600" },
  OPEN: { label: "Aberta", cls: "bg-emerald-100 text-emerald-700" },
  CLOSED: { label: "Encerrada", cls: "bg-amber-100 text-amber-700" },
  ARCHIVED: { label: "Arquivada", cls: "bg-slate-100 text-slate-500" },
};

export default async function CampanhasPage() {
  const session = await auth();
  if (session?.user?.role !== "ADMIN") redirect("/dashboard");

  const campaigns = await listRaffleCampaigns();

  return (
    <div className="space-y-5">
      <PageHeader
        title="Campanhas de sorteio"
        description="Agrupe rifas por data (Dia das Mães, Natal…) numa landing e cronograma próprios."
        actions={
          <Link
            href="/sorteios/campanhas/nova"
            className="inline-flex h-10 items-center gap-1.5 rounded-md bg-roxa-700 px-4 text-sm font-medium text-white hover:bg-roxa-800"
          >
            <Plus className="h-4 w-4" /> Nova campanha
          </Link>
        }
      />

      <Card>
        <CardContent className="p-0">
          {campaigns.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              <Sparkles className="mx-auto mb-2 h-8 w-8 text-slate-300" />
              Nenhuma campanha ainda.{" "}
              <Link href="/sorteios/campanhas/nova" className="font-medium text-roxa-700 hover:underline">
                Criar a primeira
              </Link>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Campanha</th>
                  <th className="px-4 py-3">Período</th>
                  <th className="px-4 py-3 text-center">Rifas</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Público</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((c) => {
                  const badge = STATUS[c.status] ?? STATUS.DRAFT;
                  return (
                    <tr key={c.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <Link href={`/sorteios/campanhas/${c.id}`} className="font-medium text-slate-900 hover:text-roxa-700">
                          {c.name}
                        </Link>
                        <div className="text-xs text-slate-400">/{c.slug}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        <span className="inline-flex items-center gap-1.5">
                          <CalendarClock className="h-3.5 w-3.5 text-slate-400" />
                          {fmtDay(c.opensAt)} – {fmtDay(c.closesAt)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center tabular-nums text-slate-700">{c._count.raffles}</td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <a
                          href={`/campanha/${c.slug}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-roxa-700 hover:underline"
                        >
                          abrir <ExternalLink className="h-3 w-3" />
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
