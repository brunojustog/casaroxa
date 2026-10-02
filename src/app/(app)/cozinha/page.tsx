import Link from "next/link";
import { Monitor } from "lucide-react";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { KdsBoard } from "@/components/kds/KdsBoard";
import { auth } from "@/server/auth";
import type { KdsRole } from "@/domain/kds";

export const dynamic = "force-dynamic";

export default async function CozinhaPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const role = session.user.role as KdsRole;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Cozinha"
        description="Painel de produção — pedidos ativos, atualizados em tempo real."
        actions={
          <Link
            href="/cozinha/parede"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
            title="Tela cheia para o tablet fixado na parede"
          >
            <Monitor className="h-4 w-4" /> Modo parede
          </Link>
        }
      />
      <KdsBoard role={role} />
    </div>
  );
}
