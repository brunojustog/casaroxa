import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft, ExternalLink } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { RaffleCampaignForm } from "@/components/raffles/RaffleCampaignForm";
import { RaffleCampaignDelete } from "@/components/raffles/RaffleCampaignDelete";
import { getRaffleCampaign } from "@/server/services/raffle.service";
import { auth } from "@/server/auth";

export const dynamic = "force-dynamic";

export default async function EditarCampanhaPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (session?.user?.role !== "ADMIN") redirect("/dashboard");

  const { id } = await params;
  const campaign = await getRaffleCampaign(id);
  if (!campaign) notFound();

  return (
    <div className="space-y-5">
      <Link
        href="/sorteios/campanhas"
        className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700"
      >
        <ChevronLeft className="h-3 w-3" /> Voltar para campanhas
      </Link>

      <PageHeader
        title={campaign.name}
        description={`${campaign.raffles.length} rifa(s) vinculada(s) · /campanha/${campaign.slug}`}
        actions={
          <a
            href={`/campanha/${campaign.slug}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Ver landing <ExternalLink className="h-4 w-4" />
          </a>
        }
      />

      <Card>
        <CardContent className="p-6">
          <RaffleCampaignForm
            mode={{ type: "edit", id: campaign.id }}
            defaultValues={{
              name: campaign.name,
              slug: campaign.slug,
              description: campaign.description,
              imageUrl: campaign.imageUrl,
              opensAt: campaign.opensAt,
              closesAt: campaign.closesAt,
              status: campaign.status,
            }}
          />
        </CardContent>
      </Card>

      <RaffleCampaignDelete id={campaign.id} raffleCount={campaign.raffles.length} />
    </div>
  );
}
