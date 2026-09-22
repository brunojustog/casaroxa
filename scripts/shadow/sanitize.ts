/**
 * Sanitização de PII antes de qualquer texto real de cliente sair daqui.
 *
 * Nesta fase o agente só tem tools de comércio público: ele não precisa de telefone,
 * CPF, e-mail nem endereço para responder "quanto custa o frango?". Então esses dados
 * não vão para o provedor — não por política abstrata, por ausência de necessidade.
 *
 * Deliberadamente determinístico e modesto. Não é NLP: é um conjunto de padrões que
 * pegam identificadores de forma reconhecível, preservando o conteúdo linguístico. Um
 * sanitizador agressivo demais destruiria a mensagem e o pilot mediria outra coisa.
 *
 * O valor removido NUNCA é registrado — só o tipo e a contagem.
 */

export type Redacao = { tipo: string; quantidade: number };
export type ResultadoDaSanitizacao = { texto: string; redacoes: Redacao[] };

/**
 * Ordem importa: padrões mais específicos primeiro. CPF antes de telefone, porque um CPF
 * sem formatação (11 dígitos) tem o mesmo tamanho de um celular com DDD.
 */
const PADROES: { tipo: string; re: RegExp; marca: string }[] = [
  /**
   * Chave PIX aleatória (UUID) vem PRIMEIRO.
   *
   * Descoberto por teste: os padrões de telefone e documento mordiam pedaços de dentro do
   * UUID e o desfiguravam antes da regra certa chegar — o resultado ficava irreconhecível
   * mas não marcado como PAYMENT_DATA. Padrão mais específico sempre antes do mais solto.
   */
  { tipo: "PAYMENT_DATA", re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, marca: "[PAYMENT_DATA]" },

  // Cartão: 13–19 dígitos, com ou sem separador.
  { tipo: "PAYMENT_DATA", re: /\b(?:\d[ -]?){13,19}\b/g, marca: "[PAYMENT_DATA]" },

  // CPF: 000.000.000-00 ou 11 dígitos soltos.
  { tipo: "DOCUMENT", re: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, marca: "[DOCUMENT]" },
  { tipo: "DOCUMENT", re: /\b\d{11}\b/g, marca: "[DOCUMENT]" },

  // CNPJ.
  { tipo: "DOCUMENT", re: /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, marca: "[DOCUMENT]" },

  { tipo: "EMAIL", re: /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, marca: "[EMAIL]" },

  // Telefone brasileiro, com ou sem DDI/DDD/formatação. Depois de CPF de propósito.
  { tipo: "PHONE", re: /(?:\+?55\s?)?\(?\d{2}\)?[\s.-]?9?\d{4}[\s.-]?\d{4}\b/g, marca: "[PHONE]" },

  /**
   * Endereço: só quando há marcador claro de logradouro seguido de número.
   *
   * Conservador de propósito (§12). "Rua das Flores, 123" some; "moro perto da praça"
   * não. Endereço sem marcador reconhecível NÃO é detectado — está registrado como
   * lacuna de privacidade, e é melhor admitir a lacuna do que fingir precisão.
   */
  {
    tipo: "ADDRESS",
    re: /\b(?:rua|av\.?|avenida|travessa|alameda|rodovia|estrada|praça|praca)\s+[^,.\n]{2,40},?\s*n?º?\s*\d{1,6}\b/gi,
    marca: "[ADDRESS]",
  },

  // CEP.
  { tipo: "ADDRESS", re: /\b\d{5}-?\d{3}\b/g, marca: "[ADDRESS]" },
];

export function sanitizar(texto: string): ResultadoDaSanitizacao {
  let saida = texto;
  const contagem = new Map<string, number>();

  for (const p of PADROES) {
    saida = saida.replace(p.re, () => {
      contagem.set(p.tipo, (contagem.get(p.tipo) ?? 0) + 1);
      return p.marca;
    });
  }

  return {
    texto: saida,
    redacoes: [...contagem.entries()].map(([tipo, quantidade]) => ({ tipo, quantidade })),
  };
}

/** Versão do sanitizador — entra no congelamento do pilot. */
export const VERSAO_DA_SANITIZACAO = "sanitize-v1";

/**
 * Lacunas conhecidas, declaradas em vez de escondidas:
 *  - endereço sem marcador de logradouro ("do lado do mercado", "casa amarela da esquina")
 *  - nome próprio de pessoa (não removido: é conteúdo linguístico e não identifica sozinho
 *    dentro de um texto já sem telefone/documento)
 *  - referência geográfica vaga
 */
export const LACUNAS_DE_PRIVACIDADE = [
  "endereço descrito sem marcador de logradouro",
  "nome próprio de pessoa",
  "referência geográfica vaga",
];
