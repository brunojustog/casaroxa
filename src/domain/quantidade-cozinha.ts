/**
 * Unidade e sanidade da quantidade na tela da cozinha.
 *
 * O risco real: os ingredientes estão em unidades MISTURADAS (164 em unidade, 45 em grama,
 * 28 em quilo, 9 em ml). Se o ingrediente é em QUILO e ela digita `500` pensando em grama,
 * o custo sai 1000× errado — e não para nela: entra na cascata e contamina o custo do
 * produto, o CMV e o relatório, sem nada na tela gritar.
 *
 * Os tetos abaixo NÃO são chute: saíram das 205 receitas já cadastradas em produção
 * (2026-09-21). As receitas aqui são POR UNIDADE DE PRODUTO (por pão, por esfirra), não
 * por lote, então os valores reais são baixos:
 *
 *   unidade | itens | mediana |  máximo já usado
 *   --------+-------+---------+------------------------------------------
 *   UNIDADE |   212 |   1,000 |   3,000
 *   G       |   150 |  50,000 | 608,696  (farinha no Pão Caseiro)
 *   PORCAO  |    39 |   1,333 |   2,000
 *   KG      |    37 |   1,000 |   2,310
 *   ML      |    28 |  47,900 | 300,000
 *
 * Cada teto tem folga larga sobre o máximo observado — a trava existe pra pegar o erro de
 * ordem de grandeza (500 quilos de farinha), não pra discutir receita com quem cozinha.
 */

/** "KG" é ruído para quem cozinha; "quilos" é o que ela fala. */
const POR_EXTENSO: Record<string, string> = {
  KG: "quilos",
  G: "gramas",
  LITRO: "litros",
  ML: "mililitros",
  UNIDADE: "unidades",
  PACOTE: "pacotes",
  PORCAO: "porções",
  BOTIJAO: "botijões",
  CAIXA: "caixas",
};

export function unidadePorExtenso(unidade: string): string {
  return POR_EXTENSO[unidade] ?? unidade.toLowerCase();
}

/**
 * Acima disto, perguntamos antes de salvar. Folga sobre o máximo real observado:
 * G 609→3000 (~5×) · KG 2,31→10 (~4×) · ML 300→3000 (10×) · UNIDADE 3→50 · PORCAO 2→20.
 */
const TETO: Record<string, number> = {
  KG: 10,
  G: 3000,
  LITRO: 10,
  ML: 3000,
  UNIDADE: 50,
  PACOTE: 50,
  PORCAO: 20,
  BOTIJAO: 5,
  CAIXA: 50,
};

export function tetoDaUnidade(unidade: string): number | null {
  return TETO[unidade] ?? null;
}

/**
 * Aceita o que ela digita de verdade: vírgula decimal, espaço sobrando, campo vazio.
 * Devolve null quando não dá pra ler um número — quem valida "faltou preencher" é o
 * formulário, não esta função.
 */
export function lerQuantidade(bruto: string): number | null {
  const limpo = bruto.trim().replace(",", ".");
  if (limpo === "") return null;
  const n = Number(limpo);
  return Number.isFinite(n) ? n : null;
}

/**
 * Suspeita = passou do teto da unidade. Unidade desconhecida nunca é suspeita: na dúvida
 * a gente não atrapalha o trabalho dela.
 */
export function quantidadeSuspeita(unidade: string, valor: number): boolean {
  const teto = tetoDaUnidade(unidade);
  if (teto === null) return false;
  return valor > teto;
}

/**
 * O aviso fala a língua dela: nomeia o ingrediente, repete o número COM a unidade por
 * extenso e sugere a causa provável (confundir grama com quilo), em vez de "valor inválido".
 */
export function avisoDeQuantidade(
  ingrediente: string,
  unidade: string,
  valor: number,
): string {
  const extenso = unidadePorExtenso(unidade);
  const numero = valor.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
  const base = `${ingrediente}: ${numero} ${extenso} é bastante.`;
  if (unidade === "KG" || unidade === "LITRO") {
    const menor = unidade === "KG" ? "gramas" : "mililitros";
    return `${base} Esse ingrediente é medido em ${extenso} — se você quis dizer ${numero} ${menor}, o certo aqui é ${(valor / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 3 })}.`;
  }
  return `${base} Confere se é isso mesmo.`;
}
