"use client";

/*
 * Peças visuais compartilhadas dos funis guiados (Monte seu Combo / Monte a sua Marmita):
 * helper de classes do CSS module, formato de preço, ícones do protótipo, tile de foto,
 * valor do rodapé com "flash". Mesmo visual nos dois funis.
 */

import { useEffect, useRef, useState } from "react";
import s from "./MonteSeuCombo.module.css";

export type IconKey =
  | "costela" | "frango" | "arroz" | "mandioca" | "farofa" | "maionese" | "garrafa" | "lata" | "sobremesa";

export const c = (...names: Array<string | false | null | undefined>) =>
  names
    .filter(Boolean)
    .map((n) => s[n as string] ?? "")
    .join(" ");

export const fmt = (cents: number) => "R$ " + (cents / 100).toFixed(2).replace(".", ",");

/* ---------------- Ícones (idênticos ao protótipo) ---------------- */

export const ICON = {
  voltar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>',
  estrela: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.9 6.1 6.6.9-4.8 4.6 1.2 6.6L12 17.8 6.1 20.8l1.2-6.6L2.5 9l6.6-.9z"/></svg>',
  chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><path d="M6 9l6 6 6-6"/></svg>',
  relogio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  coracao: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7-4.5-9.5-9C1 9 2.5 5.5 6 5.5c2 0 3.2 1.2 4 2.3.8-1.1 2-2.3 4-2.3 3.5 0 5 3.5 3.5 6.5C19 16.5 12 21 12 21z"/></svg>',
  whats: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 21l2.1-5.4A8.5 8.5 0 1 1 21 11.5z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5.6 0 1-.5 1-1.1v-.9l-2-1-1 1a4.5 4.5 0 0 1-2-2l1-1-1-2h-.9C9.5 8 9 8.5 9 9.5z"/></svg>',
};
const S0 = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">';
export const ICONES: Record<IconKey, string> = {
  costela: S0 + '<rect x="4" y="6" width="16" height="12" rx="3"/><path d="M9 6.5v11M12 6.5v11M15 6.5v11"/></svg>',
  frango: S0 + '<path d="M15.5 4a4.5 4.5 0 0 0-3.2 7.7l-5 5a2.6 2.6 0 1 0 1.8 1.8l5-5A4.5 4.5 0 0 0 15.5 4z"/></svg>',
  arroz: S0 + '<path d="M4 11h16a8 8 0 0 1-16 0z"/><path d="M8.5 5.5v2M12 5v2.5M15.5 5.5v2"/></svg>',
  mandioca: S0 + '<path d="M6.5 17.5c-1.5-1.5-1.3-4.2.5-6l4-4c1.8-1.8 4.5-2 6-.5s1.3 4.2-.5 6l-4 4c-1.8 1.8-4.5 2-6 .5z"/><path d="M9 12l1.5 1.5M12 9l1.5 1.5"/></svg>',
  farofa: S0 + '<path d="M4 12h16a8 8 0 0 1-16 0z"/><circle cx="9" cy="8" r=".7" fill="currentColor" stroke="none"/><circle cx="12" cy="7" r=".7" fill="currentColor" stroke="none"/><circle cx="15" cy="8" r=".7" fill="currentColor" stroke="none"/><circle cx="10.5" cy="9.6" r=".7" fill="currentColor" stroke="none"/><circle cx="13.5" cy="9.6" r=".7" fill="currentColor" stroke="none"/></svg>',
  maionese: S0 + '<path d="M7 9h10v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2z"/><path d="M8 9V7a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M9.5 4.5h5"/></svg>',
  garrafa: S0 + '<path d="M10 3h4M13.5 3v3.2c0 .6.3 1.1.8 1.5A3 3 0 0 1 15.5 11v7a3 3 0 0 1-3 3h-1a3 3 0 0 1-3-3v-7a3 3 0 0 1 1.2-2.3c.5-.4.8-.9.8-1.5V3"/><path d="M8.5 13h7"/></svg>',
  lata: S0 + '<rect x="7" y="5" width="10" height="15" rx="2.5"/><path d="M7.5 8h9"/><path d="M11 5.2 12 3.5l1 1.7"/></svg>',
  sobremesa: S0 + '<path d="M12 5 4.5 17h15z"/><path d="M4.5 17v2.2h15V17"/><path d="M8 13h8"/></svg>',
};

export function Svg({ html, className }: { html: string; className?: string }) {
  return <span className={className} aria-hidden="true" style={{ display: "inline-flex" }} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Tile visual: foto real por cima (se houver), ícone como base/fallback. */
export function Tile({ url, icon, size }: { url: string | null; icon: IconKey; size?: "small" | "rev" }) {
  const [erro, setErro] = useState(false);
  return (
    <span className={c("op-foto", size)}>
      {url && !erro ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" loading="lazy" onError={() => setErro(true)} />
      ) : null}
      <span className={c("op-icone")} aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONES[icon] }} />
    </span>
  );
}

/** Valor do rodapé com o "flash" do protótipo quando o total muda. */
export function TotalVal({ cents }: { cents: number }) {
  const prev = useRef(cents);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (prev.current !== cents) {
      prev.current = cents;
      setN((x) => x + 1);
    }
  }, [cents]);
  return (
    <div key={n} className={c("val", n > 0 && "flash")}>
      {fmt(cents)}
    </div>
  );
}

export function Lista({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

/** Foto grande (porta/banner): some e deixa o fundo/ícone se não carregar. */
export function PortaFoto({ url, alt }: { url: string; alt: string }) {
  const [erro, setErro] = useState(false);
  if (erro) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={alt} loading="lazy" onError={() => setErro(true)} />;
}
