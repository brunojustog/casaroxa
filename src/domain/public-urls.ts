/**
 * URLs públicas canônicas de item (RC2 §29 — fecha o P5).
 *
 * Antes o sitemap falava por `id` e os cards/feeds por `slug`: o mesmo item tinha
 * duas URLs e nenhuma dizia qual era a boa. Agora existe UMA função:
 *
 *   canônica = /cardapio/{produto|combo}/{slug ?? id}
 *
 * O acesso por `id` continua válido (link antigo de WhatsApp, Google, Merchant e
 * favorito não quebra) — a página apenas declara a canônica no `<head>`.
 *
 * O caminho continua sendo `/cardapio/...` mesmo para item do Empório: é a URL
 * técnica do produto e migrar isso sem ganho só quebraria link (RC2 §31).
 */

export type PublicItemRef = {
  kind: "PRODUTO" | "COMBO";
  id: string;
  slug: string | null;
};

/** Caminho canônico do item (sem domínio). */
export function publicItemPath(item: PublicItemRef): string {
  const tipo = item.kind === "PRODUTO" ? "produto" : "combo";
  return `/cardapio/${tipo}/${item.slug ?? item.id}`;
}

/** URL absoluta canônica (para sitemap/OG). */
export function publicItemUrl(base: string, item: PublicItemRef): string {
  return `${base.replace(/\/$/, "")}${publicItemPath(item)}`;
}
