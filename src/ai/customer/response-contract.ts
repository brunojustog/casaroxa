import { z } from "zod";

/**
 * Contrato da resposta do agente.
 *
 * A Fase D deixou uma rota de escape declarada: o guardião não entende preço por extenso.
 * "custa cinquenta e quatro reais" passaria.
 *
 * A saída NÃO é construir um interpretador de números por extenso — isso seria um
 * mini-NLP com taxa de erro própria, e cada falso positivo bloqueia resposta legítima.
 * A saída é **estreitar o que conta como resposta válida**: dinheiro só pode aparecer no
 * formato canônico `R$ 54,90`. Qualquer outra forma de falar de dinheiro é recusada.
 *
 * É mais seguro proibir uma forma de escrever do que tentar entender todas.
 */

export const TIPOS_DE_AFIRMACAO = [
  "PRICE",
  "PRODUCT_OFFER",
  "COMBO_OFFER",
  "STORE_HOURS",
  "FULFILLMENT",
  "INVENTORY",
  "PUBLIC_LINK",
] as const;

export const afirmacaoSchema = z.object({
  type: z.enum(TIPOS_DE_AFIRMACAO),
  /** Forma canônica do fato. Preço sempre em centavos, nunca string. */
  value: z.object({
    itemRef: z.string().nullable(),
    amountCents: z.number().int().nullable(),
    text: z.string().nullable(),
  }),
  /** toolCallId do turno atual. O modelo não ganha autoridade inventando um. */
  evidenceRef: z.string(),
});

export const planoDeRespostaSchema = z.object({
  disposition: z.enum(["REPLY", "CANNOT_CONFIRM", "NEEDS_HUMAN"]),
  reply: z.string(),
  claims: z.array(afirmacaoSchema),
});

export type Afirmacao = z.infer<typeof afirmacaoSchema>;
export type PlanoDeResposta = z.infer<typeof planoDeRespostaSchema>;

// ------------------------------------------------------------- política de dinheiro

/** `R$ 54,90` — com espaço opcional, sempre com as duas casas. */
const MOEDA_CANONICA = /R\$\s?\d{1,3}(?:\.\d{3})*,\d{2}/g;

/**
 * Formas de falar de dinheiro que NÃO são canônicas. Se aparecer qualquer uma, a resposta
 * é recusada — não porque o valor esteja errado, mas porque nessa forma não dá para
 * verificar se está certo.
 */
const MOEDA_NAO_CANONICA: { re: RegExp; motivo: string }[] = [
  {
    re: /\b(?:zero|um|uma|dois|duas|tr[êe]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzentos|trezentos|quatrocentos|quinhentos|seiscentos|setecentos|oitocentos|novecentos|mil)\b[^.!?]{0,40}\breais?\b/i,
    motivo: "valor por extenso",
  },
  { re: /\b\d+\s*reais\b/i, motivo: "número seguido de 'reais' sem R$" },
  { re: /\bR\$\s?\d+(?![.,]\d{2})(?!\d)/, motivo: "R$ sem as duas casas decimais" },
  // O lookbehind e essencial: sem ele, o `$` de "R$ 54,90" casa aqui e o formato
  // canonico seria recusado por ele mesmo.
  { re: /(?<!R)(?:US)?\$\s?\d+[.,]\d{2}/, motivo: "cifrão estrangeiro" },
  { re: /\b\d+\s*(?:pila|conto|mango)\b/i, motivo: "gíria monetária" },
];

export type ProblemaDeFormato = { motivo: string; trecho: string };

/**
 * Verifica se o texto fala de dinheiro apenas na forma canônica.
 * Não julga se o VALOR está certo — isso é do guardião, com a evidência.
 */
export function checarFormatoDeDinheiro(texto: string): ProblemaDeFormato[] {
  const problemas: ProblemaDeFormato[] = [];
  for (const { re, motivo } of MOEDA_NAO_CANONICA) {
    const m = texto.match(re);
    if (m) problemas.push({ motivo, trecho: m[0] });
  }
  return problemas;
}

/** Valores canônicos presentes no texto, em centavos. */
export function valoresCanonicos(texto: string): number[] {
  const achados: number[] = [];
  for (const m of texto.matchAll(MOEDA_CANONICA)) {
    const limpo = m[0].replace(/R\$\s?/, "").replace(/\./g, "").replace(",", ".");
    achados.push(Math.round(Number(limpo) * 100));
  }
  return achados;
}

/**
 * Afirmações que o modelo declarou mas cujo `evidenceRef` não existe no turno.
 *
 * Declarar não é provar: se o modelo pudesse validar a própria afirmação inventando um
 * identificador, o campo não valeria nada.
 */
export function afirmacoesSemEvidencia(
  claims: Afirmacao[],
  toolCallIdsDoTurno: Set<string>,
): Afirmacao[] {
  return claims.filter((c) => !toolCallIdsDoTurno.has(c.evidenceRef));
}

/**
 * Preço que aparece no texto mas não foi declarado em `claims`.
 *
 * Fecha o outro lado do buraco: structured output sozinho não basta, porque o modelo
 * poderia escrever o valor no `reply` e omitir da lista.
 */
export function precosNaoDeclarados(texto: string, claims: Afirmacao[]): number[] {
  const declarados = new Set(
    claims.filter((c) => c.type === "PRICE" && c.value.amountCents !== null).map((c) => c.value.amountCents!),
  );
  return valoresCanonicos(texto).filter((c) => !declarados.has(c));
}
