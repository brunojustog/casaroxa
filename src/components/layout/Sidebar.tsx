import Link from "next/link";
import { NavTree } from "./NavTree";
import { homeHrefFor, quickActionFor, type NavRole, type NavFeatures } from "./nav-config";

/**
 * Sidebar desktop (Fase A / doc 90) — IA por tarefa via NavTree (config declarativo).
 * Só desktop (`hidden md:flex`); mobile usa MobileNav. PDV em acesso rápido destacado
 * no topo (não enterrado). Server component (sem estado) — o NavTree é o client.
 */
export function Sidebar({ role, features }: { role: NavRole; features: NavFeatures }) {
  const quick = quickActionFor(role);
  const Quick = quick?.icon;
  return (
    <aside className="hidden md:flex w-60 shrink-0 flex-col border-r border-slate-200 bg-white">
      <Link
        href={homeHrefFor(role)}
        className="flex h-16 items-center gap-2 border-b border-slate-200 px-5 transition-colors hover:bg-slate-50"
        title={role === "COZINHA" ? "Ir para a Produção" : "Ir para a Visão Geral"}
      >
        <div className="h-8 w-8 rounded-md bg-roxa-700 grid place-items-center text-white font-bold">C</div>
        <div>
          <p className="text-sm font-semibold text-slate-900 leading-tight">Casa Roxa</p>
          <p className="text-[11px] text-slate-500 leading-tight">Gestão</p>
        </div>
      </Link>

      {quick && Quick && (
        <div className="px-3 pt-3">
          <Link
            href={quick.href}
            className="flex items-center justify-center gap-2 rounded-md bg-roxa-700 px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-roxa-800"
          >
            <Quick className="h-4 w-4" />
            {quick.label}
          </Link>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto p-3">
        <NavTree role={role} features={features} />
      </nav>

      <div className="border-t border-slate-200 p-3 text-[11px] text-slate-400">Casa Roxa Gestão</div>
    </aside>
  );
}
