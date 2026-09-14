/**
 * Monte seu Combo — catálogo do funil e regra de preço do combo (puro, sem Prisma).
 *
 * Compartilhado entre a página (exibição), o cliente (totais) e o servidor
 * (cobrança — o servidor NUNCA confia em preço vindo do navegador).
 *
 * Regras de preço (decididas pelo Bruno em 2026-09-14):
 *  - Cada carne tem um preço fechado de combo com os 4 acompanhamentos sugeridos.
 *  - Desconto = (carne + acompanhamentos sugeridos, a preço de tabela) − preço do combo.
 *  - Tirou algum acompanhamento ("Não quero") → perde o preço de combo (paga avulso).
 *  - Trocou por tamanho maior/menor → cobra a diferença (o desconto é fixo).
 */

export type SideKey = "arroz" | "mandioca" | "farofa" | "maionese";
export const SIDE_KEYS: SideKey[] = ["arroz", "mandioca", "farofa", "maionese"];

/** Opções de cada acompanhamento (nomes reais do catálogo). */
export const MSC_LADOS: Record<SideKey, string[]> = {
  arroz: ["Arroz Branco"],
  mandioca: ["Mandioca Cozida com Bacon e Alho 500g"],
  farofa: ["Farofa da Casa 180g", "Farofa da Casa 280g"],
  maionese: ["Maionese 350g", "Maionese 500g"],
};

export type MscCarne = {
  tipo: "costela" | "frango";
  /** Preço fechado do combo, em centavos. */
  comboCents: number;
  /** "1 kg de costela" — selo "Sugerido para …". */
  label: string;
  /** Acompanhamento sugerido (nome do produto) — também é a base do desconto. */
  padrao: Record<SideKey, string>;
};

export const MSC_CARNES: Record<string, MscCarne> = {
  "Costela 500g": {
    tipo: "costela",
    comboCents: 8490,
    label: "500 g de costela",
    padrao: { arroz: "Arroz Branco", mandioca: "Mandioca Cozida com Bacon e Alho 500g", farofa: "Farofa da Casa 180g", maionese: "Maionese 350g" },
  },
  "Costela 1kg": {
    tipo: "costela",
    comboCents: 11990,
    label: "1 kg de costela",
    padrao: { arroz: "Arroz Branco", mandioca: "Mandioca Cozida com Bacon e Alho 500g", farofa: "Farofa da Casa 180g", maionese: "Maionese 350g" },
  },
  "Costela 1,5kg": {
    tipo: "costela",
    comboCents: 15990,
    label: "1,5 kg de costela",
    padrao: { arroz: "Arroz Branco", mandioca: "Mandioca Cozida com Bacon e Alho 500g", farofa: "Farofa da Casa 280g", maionese: "Maionese 350g" },
  },
  "Frango Assado Inteiro": {
    tipo: "frango",
    comboCents: 9990,
    label: "frango inteiro",
    padrao: { arroz: "Arroz Branco", mandioca: "Mandioca Cozida com Bacon e Alho 500g", farofa: "Farofa da Casa 280g", maionese: "Maionese 350g" },
  },
};

export type PrecoComboInput = {
  carneName: string;
  /** Nome do produto escolhido por acompanhamento; null = "Não quero". */
  lados: Record<SideKey, string | null>;
  /** Preço de tabela (centavos) por nome de produto; undefined = desconhecido. */
  precoDe: (nome: string) => number | undefined;
};

export type PrecoCombo = {
  /** Soma a preço de tabela do que o cliente escolheu. */
  avulsoCents: number;
  /** Desconto aplicado (0 se não elegível). */
  descontoCents: number;
  /** avulsoCents − descontoCents. */
  totalCents: number;
  /** true = combo completo (4 acompanhamentos) com preço de combo. */
  elegivel: boolean;
  /** Preço do combo padrão (pra mensagem "com todos os acompanhamentos sai por …"). */
  comboCents: number | null;
};

export function precoCombo({ carneName, lados, precoDe }: PrecoComboInput): PrecoCombo {
  const carne = MSC_CARNES[carneName];
  const precoCarne = precoDe(carneName) ?? 0;
  let avulso = precoCarne;
  for (const k of SIDE_KEYS) {
    const n = lados[k];
    if (n) avulso += precoDe(n) ?? 0;
  }
  if (!carne) return { avulsoCents: avulso, descontoCents: 0, totalCents: avulso, elegivel: false, comboCents: null };

  const completo = SIDE_KEYS.every((k) => !!lados[k]);
  // Base do desconto: carne + acompanhamentos sugeridos a preço de tabela (atual).
  let base = precoDe(carneName);
  for (const k of SIDE_KEYS) {
    const p = precoDe(carne.padrao[k]);
    base = base === undefined || p === undefined ? undefined : base + p;
  }
  const desconto = completo && base !== undefined ? Math.max(0, base - carne.comboCents) : 0;
  return {
    avulsoCents: avulso,
    descontoCents: Math.min(desconto, avulso),
    totalCents: avulso - Math.min(desconto, avulso),
    elegivel: completo && desconto > 0,
    comboCents: carne.comboCents,
  };
}

/**
 * Distribui um desconto (centavos) entre linhas de preço proporcionalmente,
 * com arredondamento pelo maior resto — a soma resultante é EXATAMENTE
 * Σ linhas − desconto e nenhuma linha fica negativa.
 */
export function distribuirDesconto(linhasCents: number[], descontoCents: number): number[] {
  const soma = linhasCents.reduce((a, b) => a + b, 0);
  const d = Math.max(0, Math.min(Math.round(descontoCents), soma));
  if (d === 0 || soma === 0) return [...linhasCents];
  const exatos = linhasCents.map((v) => (v * d) / soma);
  const cortes = exatos.map((x) => Math.floor(x));
  let falta = d - cortes.reduce((a, b) => a + b, 0);
  const ordem = exatos
    .map((x, i) => ({ i, resto: x - Math.floor(x) }))
    .sort((a, b) => b.resto - a.resto || a.i - b.i);
  for (const { i } of ordem) {
    if (falta <= 0) break;
    if (cortes[i] < linhasCents[i]) {
      cortes[i] += 1;
      falta -= 1;
    }
  }
  return linhasCents.map((v, i) => v - cortes[i]);
}
