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
      />
      <KdsBoard role={role} />
    </div>
  );
}
