/**
 * Formatação de texto para impressora térmica — PURO (sem React, sem Prisma, sem I/O).
 *
 * As comandas saem em ESC/POS com blocos em **letra dobrada** (`GS ! 0x11`), onde cada
 * caractere ocupa DUAS colunas do papel. O papel do caixa tem 42 colunas (80 mm) e o da
 * cozinha 32 (58 mm, MTP-II Bluetooth) — então em letra dobrada cabem 21 e 16 caracteres.
 *
 * O bug que este módulo existe para matar (RC3-A §20): a regra antiga reservava
 * `floor(W/2) − 2` para o nome do item, assumindo um prefixo de 2 caracteres (`2x`), mas
 * a linha montada era `quantidade + espaço + nome` — três caracteres de prefixo. Toda
 * linha que atingia o limite estourava exatamente 2 colunas, e uma quantidade por peso
 * (`0,440kg`, 7 caracteres) levava a linha a 54 colunas num papel de 42. Além disso a
 * continuação era cortada em `NOME_MAX + W − 3`, então nomes longos perdiam caracteres.
 *
 * A correção é estrutural, não por produto: o orçamento é calculado a partir da largura
 * real, do tamanho real da quantidade e do separador. Nenhuma regra olha para o nome.
 */

/** Cada caractere em letra dobrada ocupa 2 colunas. */
const COLUNAS_POR_CARACTERE_GRANDE = 2;
/** Abaixo disso o nome não cabe junto da quantidade e ela vai para a linha de cima. */
const MIN_NOME_NA_PRIMEIRA_LINHA = 4;
/** Recuo da continuação — é o que faz o leitor entender que a linha é continuação. */
export const INDENT_CONTINUACAO = "   ";

/** Uma linha lógica da comanda: o chamador decide envolver em ESC/POS ou não. */
export type ThermalLine = {
  texto: string;
  /** true = sai em letra dobrada (ocupa 2 colunas por caractere). */
  grande: boolean;
};

/** Colunas visuais que uma linha ocupa no papel. */
export function larguraVisual(linha: ThermalLine): number {
  return linha.grande ? linha.texto.length * COLUNAS_POR_CARACTERE_GRANDE : linha.texto.length;
}

/**
 * Largura do papel a partir do `?w=`. Fora da faixa 24–48 (ou lixo) cai no padrão do
 * caixa — que é o comportamento histórico e não pode mudar.
 */
export const LARGURA_PADRAO = 42;
export function colunasDoPapel(bruto: string | null | undefined): number {
  const w = Number(bruto);
  return Number.isInteger(w) && w >= 24 && w <= 48 ? w : LARGURA_PADRAO;
}

/** `2x` para quantidade inteira; `0,440kg` quando é peso. */
export function quantidadeLabel(q: number): string {
  return Number.isInteger(q) ? `${q}x` : `${q.toFixed(3).replace(".", ",")}kg`;
}

/**
 * Quebra `texto` sem perder caractere: a primeira linha tem uma capacidade própria
 * (porque divide espaço com a quantidade) e as demais outra. Quebra em palavra quando
 * dá; palavra maior que a capacidade é partida na força, nunca descartada.
 */
export function quebrarTexto(
  texto: string,
  capacidadePrimeira: number,
  capacidadeResto: number = capacidadePrimeira,
): string[] {
  const limpo = texto.trim();
  if (!limpo) return [];
  const linhas: string[] = [];
  let resto = limpo;
  while (resto.length > 0) {
    const cap = Math.max(1, linhas.length === 0 ? capacidadePrimeira : capacidadeResto);
    if (resto.length <= cap) {
      linhas.push(resto);
      break;
    }
    // Quebra na última palavra que cabe; se nenhuma couber, corta na capacidade.
    const corte = resto.lastIndexOf(" ", cap);
    const fim = corte > 0 ? corte : cap;
    linhas.push(resto.slice(0, fim).trimEnd());
    resto = resto.slice(fim).trimStart();
  }
  return linhas;
}

/**
 * Linha de item da comanda: quantidade em destaque + nome, continuando em quantas
 * linhas forem necessárias.
 *
 * Invariantes (provados em `tests/integration/print-01-comanda.test.ts`):
 *  - nenhuma linha visual passa de `largura` colunas;
 *  - nenhum caractere do nome é perdido;
 *  - a quantidade aparece exatamente uma vez;
 *  - a continuação é identificável pelo recuo;
 *  - determinístico.
 */
export function formatThermalItem(input: {
  largura: number;
  /** Já formatada (`2x`, `0,440kg`) — este módulo não decide unidade. */
  quantidade: string;
  nome: string;
  indent?: string;
}): ThermalLine[] {
  const { largura, quantidade, nome } = input;
  const indent = input.indent ?? INDENT_CONTINUACAO;
  const capGrande = Math.floor(largura / COLUNAS_POR_CARACTERE_GRANDE);
  const capContinuacao = Math.max(1, largura - indent.length);
  // O separador entre quantidade e nome é 1 caractere — e ELE conta no orçamento.
  const orcamentoNome = capGrande - quantidade.length - 1;

  // Só divide a linha com o nome se sobrar espaço útil E se a primeira palavra couber
  // inteira lá — partir "Enroladinho" ao meio para ganhar uma linha não ajuda ninguém
  // na cozinha, e a continuação, que é mais larga, costuma comportá-la.
  const primeiraPalavra = nome.trim().split(/\s+/)[0] ?? "";
  const cabeNaPrimeira =
    orcamentoNome >= MIN_NOME_NA_PRIMEIRA_LINHA &&
    (primeiraPalavra.length <= orcamentoNome || primeiraPalavra.length > capContinuacao);

  if (cabeNaPrimeira) {
    const [primeira = "", ...resto] = quebrarTexto(nome, orcamentoNome, capContinuacao);
    return [
      { texto: `${quantidade} ${primeira}`.trimEnd(), grande: true },
      ...resto.map((p) => ({ texto: `${indent}${p}`, grande: false })),
    ];
  }

  // Quantidade comprida ou nome que não cabe partido: a quantidade fica sozinha em
  // destaque e o nome começa na linha seguinte, com o mesmo recuo de continuação.
  return [
    ...quebrarTexto(quantidade, capGrande).map((p) => ({ texto: p, grande: true })),
    ...quebrarTexto(nome, capContinuacao).map((p) => ({ texto: `${indent}${p}`, grande: false })),
  ];
}

/**
 * Bloco em letra dobrada com prefixo fixo (`MONTAGEM:`, `  SEM MAIONESE`, ` >> obs`).
 * Mesma garantia: cabe na largura e não perde caractere.
 */
export function formatThermalDestaque(input: {
  largura: number;
  texto: string;
  /** Prefixo da primeira linha do bloco (ex.: dois espaços de recuo, ` >> `). */
  prefixo?: string;
  /**
   * Prefixo das linhas seguintes. O padrão repete `prefixo` — certo para um recuo,
   * errado para um marcador como ` >> `, que repetido viraria "várias observações".
   * Nesse caso passe espaços do mesmo tamanho.
   */
  prefixoContinuacao?: string;
}): ThermalLine[] {
  const prefixo = input.prefixo ?? "";
  const contPrefixo = input.prefixoContinuacao ?? prefixo;
  const capGrande = Math.floor(input.largura / COLUNAS_POR_CARACTERE_GRANDE);
  const cap = Math.max(1, capGrande - prefixo.length);
  const capCont = Math.max(1, capGrande - contPrefixo.length);
  return quebrarTexto(input.texto, cap, capCont).map((p, i) => ({
    texto: `${i === 0 ? prefixo : contPrefixo}${p}`,
    grande: true,
  }));
}

/** Texto corrido em letra normal (observações). Não perde caractere. */
export function formatThermalTexto(largura: number, texto: string): ThermalLine[] {
  return quebrarTexto(texto, Math.max(1, largura)).map((p) => ({ texto: p, grande: false }));
}
