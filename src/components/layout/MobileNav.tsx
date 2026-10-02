"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { NavTree } from "./NavTree";
import { quickActionFor, type NavRole, type NavFeatures } from "./nav-config";
import Link from "next/link";

/**
 * MobileNav (Fase A / doc 90) — navegação admin no mobile/tablet (`md:hidden`), que
 * ANTES não existia (a Sidebar é hidden abaixo de md). Hambúrguer no header + drawer
 * slide-over reutilizando o mesmo NavTree/config. Escape e backdrop fecham; fecha ao
 * navegar. Não é o Dialog (layout de drawer lateral distinto) — sem duplicar primitive.
 */
export function MobileNav({ role, features }: { role: NavRole; features: NavFeatures }) {
  const [open, setOpen] = React.useState(false);
  const pathname = usePathname();
  const quick = quickActionFor(role);
  const Quick = quick?.icon;

  // Fecha ao trocar de rota; trava scroll enquanto aberto.
  React.useEffect(() => setOpen(false), [pathname]);
  React.useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = prev; document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <div className="md:hidden">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Abrir menu"
        aria-expanded={open}
        className="grid h-10 w-10 place-items-center rounded-md text-slate-600 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-roxa-500"
      >
        <Menu className="h-5 w-5" />
      </button>

      {open && (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Menu de navegação">
          <div aria-hidden="true" className="absolute inset-0 bg-slate-900/50" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85%] flex-col bg-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4">
              <span className="text-sm font-semibold text-slate-900">Casa Roxa · Gestão</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Fechar menu"
                className="grid h-9 w-9 place-items-center rounded-md text-slate-400 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-roxa-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {quick && Quick && (
              <div className="px-3 pt-3">
                <Link
                  href={quick.href}
                  onClick={() => setOpen(false)}
                  className="flex items-center justify-center gap-2 rounded-md bg-roxa-700 px-3 py-2 text-sm font-semibold text-white hover:bg-roxa-800"
                >
                  <Quick className="h-4 w-4" />
                  {quick.label}
                </Link>
              </div>
            )}
            <nav className="flex-1 overflow-y-auto p-3">
              <NavTree role={role} features={features} onNavigate={() => setOpen(false)} />
            </nav>
          </div>
        </div>
      )}
    </div>
  );
}
