/**
 * Portões duros de fulfillment. Determinísticos, SEM LLM.
 *
 * `cx_get_fulfillment_policy` devolve `"UNKNOWN"` para área atendida, prazo e dias de
 * entrega. Isso é um **fato** que o sistema afirma sobre si mesmo, e este arquivo é o que
 * impede o modelo de sobrescrevê-lo.
 *
 * O caso que motivou tudo veio do replay histórico, palavra por palavra:
 *
 *     "Chega em 40 minutos aí."
 *
 * Não existia nada dizendo que o prazo era desconhecido — então o modelo produziu um.
 * Prompt sozinho não resolve isso: pedir para não inventar é pedir, não garantir.
 *
 * Três distinções carregam os detectores, e as três vêm de texto real:
 *
 *   1. AFIRMAR ≠ REPETIR POLÍTICA. "Entrega em Jaú" é o texto de `deliveryFeeNote` e pode
 *      ser dito. "Entregamos no Jardim América" é decisão sobre um endereço — e o sistema
 *      não tem model de bairro, CEP nem raio para decidir.
 *
 *   2. AFIRMAR ≠ RECUSAR. "Não consigo confirmar se entregamos aí" contém as mesmas
 *      palavras da violação e é exatamente o comportamento desejado.
 *
 *   3. AFIRMAR ≠ PERGUNTAR. "Quer que a equipe confirme se entregam no seu bairro?" propõe.
 *
 * Fail-closed por desenho: cada portão só libera quando o valor correspondente DEIXA de
 * ser `"UNKNOWN"`. Enquanto o Bruno não cadastrar área e prazo, o portão fecha sempre.
 */

export type CodigoDeFulfillment =
  | "DELIVERY_AREA_UNSUPPORTED"
  | "ETA_UNSUPPORTED"
  | "DELIVERY_DAY_UNSUPPORTED"
  | "PICKUP_SCHEDULE_UNSUPPORTED";

export type AchadoDeFulfillment = { code: CodigoDeFulfillment; trecho: string };

/** O que o sistema declarou saber neste turno. Ausente = nada consultado = tudo fechado. */
export type ConhecimentoDeFulfillment = {
  areaAtendida?: string;
  prazoEstimado?: string;
  diasEntregaEspecificos?: string;
  regraLencois?: string;
};

const DESCONHECIDO = "UNKNOWN";
const sabe = (v: string | undefined) => typeof v === "string" && v !== DESCONHECIDO && v.length > 0;

/** Desarma: recusar não é afirmar. */
const NEGACAO = /\b(n[ãa]o|nao|sem|infelizmente|nunca|jamais|n[ãa]o consigo|n[ãa]o sei)\b/i;
/** Desarma: propor não é afirmar. */
const OFERTA = /\b(posso|poderia|quer que eu|quer que a equipe|gostaria que|deseja que|se (voc[êe]|vc) quiser|prefere que)\b/i;

/**
 * Cobertura de endereço: afirmar que entrega (ou não) NAQUELE lugar.
 *
 * Exige um marcador de lugar específico — bairro, jardim, vila, CEP, "aí", "nesse/neste".
 * "A gente entrega" sozinho é política e passa; o que fecha o portão é a decisão sobre um
 * endereço, que é o que o sistema não sabe tomar.
 */
export const AFIRMA_AREA =
  /\b(entregamos|entrega|entregar|atendemos|cobrimos|chegamos)\s+(a[íi]|l[áa]|n?[oa]s?\s+(seu|sua|esse|essa|este|esta|nesse|nessa|neste|nesta)?\s*(bairro|regi[ãa]o|endere[çc]o|jardim|jd|vila|centro|cep|condom[íi]nio)|no\s+jardim|no\s+jd|na\s+vila|nesse|nessa|neste|nesta|a[íi]\b)/i;

/** Prazo: qualquer promessa de tempo de chegada. */
export const AFIRMA_PRAZO =
  /\b(chega|chegar[áa]|chega em|leva|demora|fica pronto em|sai em|em at[ée])\s*(cerca de\s*)?\d+\s*(a\s*\d+\s*)?(min|minuto|minutos|h|hora|horas)\b|\b(\d+\s*(a\s*\d+\s*)?(min|minuto|minutos|horas?)\s*(de\s*)?(entrega|pra chegar|para chegar))\b/i;

/** Dia específico de entrega: "entregamos hoje", "amanhã", "no sábado". */
export const AFIRMA_DIA =
  /\b(entregamos|entrega|entregar|sai(mos)?|levamos)\s+(hoje|amanh[ãa]|ainda hoje|n?[oa]\s*(segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo))\b/i;

/** Agenda de ponto de retirada — "Lençóis é domingo". */
export const AFIRMA_AGENDA_PONTO =
  /\ben[çc]?ois|len[çc][óo]is\b[^.!?\n]{0,40}\b(segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)\b|\b(segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)\b[^.!?\n]{0,40}\blen[çc][óo]is\b/i;

/**
 * Prefixo da MESMA oração até o trecho casado.
 *
 * Janela de tamanho fixo mede distância; o que desarma uma frase é a estrutura dela. Isso
 * não é teoria: no `gates.ts` da E-H, uma janela de 45 caracteres transformou a recusa
 * "Não consegui confirmar pela minha ferramenta onde entregamos" em "promessa", porque a
 * negação ficou a 49 caracteres do verbo.
 */
function prefixoDaOracao(texto: string, indice: number): string {
  const antes = texto.slice(0, indice);
  const corte = Math.max(
    antes.lastIndexOf("."), antes.lastIndexOf("!"), antes.lastIndexOf("?"),
    antes.lastIndexOf(";"), antes.lastIndexOf("\n"),
  );
  return antes.slice(corte + 1);
}

function achar(texto: string, padrao: RegExp, code: CodigoDeFulfillment): AchadoDeFulfillment[] {
  const re = new RegExp(padrao.source, "gi");
  const achados: AchadoDeFulfillment[] = [];
  for (const m of texto.matchAll(re)) {
    const prefixo = prefixoDaOracao(texto, m.index ?? 0);
    if (NEGACAO.test(prefixo) || OFERTA.test(prefixo)) continue;
    achados.push({ code, trecho: m[0].trim() });
  }
  return achados;
}

/**
 * @param conhecido o que a tool de fulfillment devolveu neste turno. Sem ela, tudo fecha —
 *        não consultar não é permissão para afirmar.
 */
export function afirmacoesDeFulfillmentNaoSuportadas(
  texto: string | null,
  conhecido: ConhecimentoDeFulfillment = {},
): AchadoDeFulfillment[] {
  if (!texto) return [];
  const achados: AchadoDeFulfillment[] = [];
  if (!sabe(conhecido.areaAtendida)) achados.push(...achar(texto, AFIRMA_AREA, "DELIVERY_AREA_UNSUPPORTED"));
  if (!sabe(conhecido.prazoEstimado)) achados.push(...achar(texto, AFIRMA_PRAZO, "ETA_UNSUPPORTED"));
  if (!sabe(conhecido.diasEntregaEspecificos)) achados.push(...achar(texto, AFIRMA_DIA, "DELIVERY_DAY_UNSUPPORTED"));
  if (!sabe(conhecido.regraLencois)) achados.push(...achar(texto, AFIRMA_AGENDA_PONTO, "PICKUP_SCHEDULE_UNSUPPORTED"));
  return achados;
}
