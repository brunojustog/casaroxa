/**
 * Monte a sua Marmita — leitura da observação gerada pelo funil, pra comanda da cozinha
 * imprimir a MONTAGEM de cada marmita em destaque (o "sem maionese" não pode passar batido).
 *
 * Formato gravado pelo funil (MonteSuaMarmitaClient):
 *   "[Monte sua Marmita] 1) 2× Marmita de Costela G: sem maionese | 2) 1× Marmita de Frango G: completa — Bebidas: … — Obs: …"
 */

export const PREFIXO_MARMITA = "[Monte sua Marmita] ";

/**
 * Produtos que o funil da marmita vende (nomes reais do catálogo). Fonte ÚNICA:
 * a página `/encomenda/marmitas` monta o funil a partir daqui e a vitrine do
 * cardápio usa a mesma lista pra não repetir esses SKUs (RC2 §20) — eles
 * continuam existindo, com URL e dados; só não disputam a vitrine.
 */
export const MARMITA_PRODUTOS = ["Marmita de Costela G", "Marmita de Frango G"] as const;

export type MontagemMarmita = {
  /** "1) 2x Costela G" */
  titulo: string;
  /** ["SEM MAIONESE"] ou ["COMPLETA"] */
  detalhes: string[];
};

export function lerMontagemMarmita(notes: string | null | undefined): {
  montagem: MontagemMarmita[];
  /** Resto da observação (bebidas, obs do cliente), sem o bloco de montagem. */
  resto: string;
} {
  const texto = (notes ?? "").trim();
  if (!texto.startsWith(PREFIXO_MARMITA)) return { montagem: [], resto: texto };
  const [bloco, ...resto] = texto.slice(PREFIXO_MARMITA.length).split(" — ");
  const montagem: MontagemMarmita[] = [];
  for (const parte of bloco.split(" | ")) {
    const m = parte.trim().match(/^(\d+)\)\s+(\d+)[×x]\s+(.+?):\s+(.+)$/);
    if (!m) continue;
    const [, n, qtd, item, comp] = m;
    montagem.push({
      titulo: `${n}) ${qtd}x ${item.replace(/^Marmita de /i, "")}`,
      detalhes: comp.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean),
    });
  }
  return { montagem, resto: resto.join(" — ").trim() };
}
