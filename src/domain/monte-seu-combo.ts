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

/** Famílias do montador de combo. */
export type MscTipo = "costela" | "frango" | "coxa";

export type MscCarne = {
  tipo: MscTipo;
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
  // Coxa e Sobrecoxa (RC3-B). Só 4 e 6 unidades entram no montador: o SKU de 2 un é
  // à-la-carte, porque os acompanhamentos padrão servem 2–3 pessoas e ele serve 1
  // (RC3-B0 §5). Preço revisado em 04/10/2026 pelo Bruno: 56,90→72,00 (4 un.) e 69,90→86,90
  // (6 un.). O preço antigo dava ~28% de desconto sobre o avulso, contra ~9% de todos os
  // outros combos — o cliente levava R$ 52,80 de acompanhamento por R$ 30. Agora fica na
  // mesma régua (~9,5%). Pedidos já feitos NÃO mudam: o preço vai gravado no item.
  "Coxa e Sobrecoxa — 4 un.": {
    tipo: "coxa",
    comboCents: 7200,
    label: "4 unidades",
    padrao: { arroz: "Arroz Branco", mandioca: "Mandioca Cozida com Bacon e Alho 500g", farofa: "Farofa da Casa 180g", maionese: "Maionese 350g" },
  },
  "Coxa e Sobrecoxa — 6 un.": {
    tipo: "coxa",
    comboCents: 8690,
    label: "6 unidades",
    padrao: { arroz: "Arroz Branco", mandioca: "Mandioca Cozida com Bacon e Alho 500g", farofa: "Farofa da Casa 280g", maionese: "Maionese 350g" },
  },
};

/**
 * Produtos de Coxa que o MONTADOR resolve (RC3-B0.1 §10). Esta lista é o
 * discriminador comercial: quem está aqui sai da vitrine à-la-carte e passa a ser
 * vendido pelo combo. O SKU de **2 un fica FORA de propósito** — é justamente isso
 * que o mantém como card à-la-carte no Cardápio e em `/encomenda/assados`.
 */
export const COXA_BUILDER_PRODUTOS = [
  "Coxa e Sobrecoxa — 4 un.",
  "Coxa e Sobrecoxa — 6 un.",
] as const;

/** Família do montador a que um produto pertence — null = não é carne de combo. */
export function familiaDoProduto(nome: string): MscTipo | null {
  return MSC_CARNES[nome]?.tipo ?? null;
}

/** Carnes de uma família, na ordem em que aparecem na configuração. */
export function carnesDaFamilia(tipo: MscTipo): string[] {
  return Object.keys(MSC_CARNES).filter((n) => MSC_CARNES[n].tipo === tipo);
}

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

/**
 * Preço de entrada de uma família no cardápio/Home (RC3-B PROD RC §1/§2/§3).
 *
 * Derivado SEMPRE do preço de combo (`comboCents`) das carnes que existem na vitrine —
 * nunca do preço da proteína sozinha. É o que impede a âncora falsa: a Costela de 500 g
 * custa R$ 39,90 e a Coxa de 2 un R$ 26,90, mas nenhum dos dois é o preço do combo
 * anunciado, e por isso nenhum dos dois pode virar preço de card.
 *
 * `exato` distingue os dois casos honestos:
 *   - uma única opção comprável (ou todas ao mesmo preço) → o card diz o preço, e ponto;
 *   - várias opções a preços diferentes → o card diz "A partir de".
 * Assim o rótulo acompanha o catálogo em vez de ser decidido à mão por família.
 */
export type PrecoDeEntrada = { cents: number; exato: boolean };

export function precoDeEntradaDoCombo(
  nomesNaVitrine: readonly string[],
  tipo: MscTipo,
): PrecoDeEntrada | null {
  const cents = Object.entries(MSC_CARNES)
    .filter(([nome, cfg]) => cfg.tipo === tipo && nomesNaVitrine.includes(nome))
    .map(([, cfg]) => cfg.comboCents);
  if (cents.length === 0) return null;
  return { cents: Math.min(...cents), exato: new Set(cents).size === 1 };
}

/** Rótulo do card. `fmt` recebe reais (o formatador de moeda do app). */
export function rotuloDePrecoDeEntrada(p: PrecoDeEntrada, fmt: (reais: number) => string): string {
  const preco = fmt(p.cents / 100);
  return p.exato ? preco : `A partir de ${preco}`;
}

/**
 * O cliente tinha um combo padrão e tirou um acompanhamento — o preço passou a ser
 * calculado item a item (RC3-B PROD RC §4). Serve só para explicar a mudança de número;
 * não é aviso de erro e não bloqueia nada.
 */
export function perdeuComboPadrao(p: PrecoCombo, lados: Record<SideKey, string | null>): boolean {
  return p.comboCents !== null && !p.elegivel && SIDE_KEYS.some((k) => !lados[k]);
}
