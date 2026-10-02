import { LogOut } from "lucide-react";
import { auth, signOut } from "@/server/auth";
import { prisma } from "@/lib/prisma";
import { SaleNotificationBell } from "./SaleNotificationBell";
import { PushOptIn } from "./PushOptIn";
import { MobileNav } from "./MobileNav";
import type { NavRole, NavFeatures } from "./nav-config";

/** Cor do cracha por papel. COZINHA entrou em 02/10 com o tablet da bancada. */
const CRACHA_DO_PAPEL: Record<string, string> = {
  ADMIN: "bg-yellow-100 text-yellow-800 ring-yellow-200",
  OPERADOR: "bg-blue-100 text-blue-800 ring-blue-200",
  COZINHA: "bg-roxa-100 text-roxa-800 ring-roxa-200",
};

export async function Header({ role, features }: { role: NavRole; features: NavFeatures }) {
  const session = await auth();
  const settings = await prisma.settings.findUnique({ where: { id: 1 } });

  async function logout() {
    "use server";
    await signOut({ redirectTo: "/login" });
  }

  return (
    <header className="flex h-16 items-center justify-between border-b border-slate-200 bg-white px-4 sm:px-6">
      <div className="flex items-center gap-2 min-w-0">
        {/* Fase A/doc 90: navegação mobile (md:hidden) — antes inexistente no admin. */}
        <MobileNav role={role} features={features} />
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold text-slate-900">
            {settings?.businessName ?? "Casa Roxa Assados"}
          </h1>
          <p className="text-xs text-slate-500">Gestão</p>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <PushOptIn />
        <SaleNotificationBell />
        {session?.user && (
          <div className="text-right hidden sm:block">
            <p className="text-sm font-medium text-slate-900">
              {session.user.name}
              {/* O cracha mostra o papel REAL. Antes era `role === "ADMIN" ? "ADMIN" :
                  "OPERADOR"`, entao a cozinheira abria o sistema e lia "OPERADOR" do lado
                  do proprio nome — a tela mentindo sobre quem ela e, no unico lugar onde
                  ela poderia conferir se entrou na conta certa. */}
              <span className={`ml-2 inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${CRACHA_DO_PAPEL[session.user.role] ?? CRACHA_DO_PAPEL.OPERADOR}`}>
                {session.user.role}
              </span>
            </p>
            <p className="text-[11px] text-slate-500">{session.user.email}</p>
          </div>
        )}
        <form action={logout}>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 h-9 text-sm text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-4 w-4" />
            Sair
          </button>
        </form>
      </div>
    </header>
  );
}
