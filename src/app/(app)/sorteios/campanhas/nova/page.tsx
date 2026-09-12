import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { RaffleCampaignForm } from "@/components/raffles/RaffleCampaignForm";
import { auth } from "@/server/auth";

export default async function NovaCampanhaPage() {
  const session = await auth();
  if (session?.user?.role !== "ADMIN") redirect("/dashboard");

  return (
    <div className="space-y-5">
      <Link
        href="/sorteios/campanhas"
        className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700"
      >
        <ChevronLeft className="h-3 w-3" /> Voltar para campanhas
      </Link>

      <PageHeader
        title="Nova campanha"
        description="Crie a campanha, depois vincule as rifas a ela pelo campo Campanha do sorteio."
      />

      <Card>
        <CardContent className="p-6">
          <RaffleCampaignForm mode={{ type: "create" }} />
        </CardContent>
      </Card>
    </div>
  );
}
