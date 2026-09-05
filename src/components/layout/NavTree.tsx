"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { filterNav, isItemActive, isGroupActive, type NavGroup, type NavRole, type NavFeatures } from "./nav-config";

const STORAGE_KEY = "casaroxa-nav-groups";

/**
 * NavTree (Fase A / doc 90) — rendering compartilhado da navegação por tarefa.
 * Grupos primários (uso frequente) e uma seção "Administração" (secundários, peso
 * visual menor). Grupo com a rota ativa abre sozinho; preferência de expansão
 * persiste no navegador. Deriva 100% do nav-config declarativo.
 */
export function NavTree({
  role,
  features,
  onNavigate,
}: {
  role: NavRole;
  features: NavFeatures;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const groups = filterNav(role, features);
  const primary = groups.filter((g) => g.section === "primary");
  const secondary = groups.filter((g) => g.section === "secondary");

  const [prefs, setPrefs] = React.useState<Record<string, boolean>>({});
  React.useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setPrefs(JSON.parse(raw) as Record<string, boolean>);
    } catch {
      /* preferência corrompida — ignora */
    }
  }, []);

  // Aberto: preferência salva; senão, grupo primário com rota ativa começa aberto;
  // secundários começam recolhidos (salvo se contiverem a rota ativa).
  const isOpen = (g: NavGroup) => prefs[g.key] ?? isGroupActive(pathname, g);

  const toggle = (g: NavGroup) => {
    setPrefs((cur) => {
      const next = { ...cur, [g.key]: !(cur[g.key] ?? isGroupActive(pathname, g)) };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* storage indisponível — segue sem persistir */
      }
      return next;
    });
  };

  const renderGroup = (group: NavGroup) => {
    const open = isOpen(group);
    return (
      <div key={group.key}>
        <button
          type="button"
          onClick={() => toggle(group)}
          aria-expanded={open}
          className="flex w-full items-center justify-between rounded-md px-3 py-1 text-left text-[10px] font-semibold uppercase tracking-wider text-slate-400 transition-colors hover:text-slate-600"
        >
          {group.label}
          <ChevronDown className={cn("h-3 w-3 transition-transform", open ? "rotate-180" : "")} />
        </button>
        {open && (
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = isItemActive(pathname, item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                      active
                        ? "bg-roxa-50 text-roxa-800"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      <div className="space-y-3">{primary.map(renderGroup)}</div>
      {secondary.length > 0 && (
        <div className="space-y-3 border-t border-slate-100 pt-3">
          <p className="px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-300">
            Administração
          </p>
          {secondary.map(renderGroup)}
        </div>
      )}
    </div>
  );
}
