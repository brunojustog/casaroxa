import { Header } from "@/components/layout/Header";
import { Sidebar } from "@/components/layout/Sidebar";
import { AppToaster } from "@/components/providers/AppToaster";
import type { NavRole } from "@/components/layout/nav-config";
import { auth } from "@/server/auth";
import { prisma } from "@/lib/prisma";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  const role = (session?.user?.role ?? "OPERADOR") as NavRole;
  // Fase A/doc 90: gate de visibilidade do Fiscal usa a flag EXISTENTE Settings.fiscalEnabled
  // (nada de flag/schema novo). Dormante (default false) → Fiscal oculto na navegação.
  const settings = await prisma.settings.findUnique({ where: { id: 1 }, select: { fiscalEnabled: true } });
  const features = { fiscal: settings?.fiscalEnabled ?? false };

  return (
    <AppToaster>
      <div className="flex min-h-screen">
        <Sidebar role={role} features={features} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Header role={role} features={features} />
          <main className="flex-1 overflow-y-auto p-6">{children}</main>
        </div>
      </div>
    </AppToaster>
  );
}
