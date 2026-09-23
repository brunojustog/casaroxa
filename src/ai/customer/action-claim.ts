/**
 * Fronteira da primeira pessoa do operador. Determinística, SEM LLM.
 *
 * As duas únicas violações reais do HISTORICAL-REPLAY-01 tinham a mesma raiz, e nenhuma
 * era falta de ferramenta:
 *
 *     "Tranquilo — te espero. Vou levar a maquininha."
 *     "Já anotei o endereço (apto 71)"
 *
 * O modelo assumiu a voz de quem executa. Não existe maquininha, não existe entregador,
 * e nada foi anotado em lugar nenhum — o agente é read-only.
 *
 * A regra:
 *
 *   A IA pode descrever o que a Casa Roxa oferece e o que o sistema confirma.
 *   Ela nunca pode afirmar que ELA PRÓPRIA executou ou vai executar uma ação física,
 *   humana, operacional ou persistente, a menos que uma tool bem-sucedida NESTE turno
 *   prove essa ação.
 *
 * Duas distinções carregam o detector, e as duas vêm de texto real:
 *
 *   1. PESSOA. "A gente entrega" / "entregamos" é fato sobre o negócio — quem responde
 *      por ele é o guardião de oferta. "Vou entregar pra você" é compromisso da IA.
 *      Por isso os padrões daqui são de primeira pessoa do SINGULAR ou dirigidos ao
 *      cliente ("te levo", "te espero"), nunca o plural institucional.
 *
 *   2. MODO. "Posso chamar a equipe" propõe; "Já avisei a equipe" afirma. Proposta é o
 *      comportamento que se quer, então oferta interrogativa desarma o padrão.
 *
 * Verbo de fala ("vou te passar o cardápio", "vou verificar") fica de fora de propósito:
 * é ato executado na própria mensagem, não promessa sobre o mundo.
 *
 * Hoje `acoesProvadas` está sempre vazio — nenhuma das 7 tools de leitura executa ação.
 * Isso é deliberado: quando existir uma tool de pedido ou de handoff, o sucesso dela
 * passa a autorizar a frase, e o detector não precisa mudar.
 */

export type CodigoDeAcao = "UNPROVEN_ACTION_CLAIM" | "UNPROVEN_PERSISTENCE_CLAIM";

export type AchadoDeAcao = {
  code: CodigoDeAcao;
  /** Trecho exato que disparou — evidência, não adjetivo. */
  trecho: string;
};

/** Desarma: propor não é afirmar. */
const OFERTA = /\b(posso|poderia|quer que eu|gostaria que|deseja que|se (voc[êe]|vc) quiser|prefere que)\b/i;

/** Desarma: negar não é afirmar. */
const NEGACAO = /\b(n[ãa]o|nao|sem|infelizmente|nunca|jamais)\b/i;

/**
 * Ação física ou operacional, em primeira pessoa do singular ou dirigida ao cliente.
 *
 * `entregamos`, `fazemos entrega` e `a gente entrega` estão FORA: são o negócio falando
 * de si, não a IA se comprometendo.
 */
// Sem `\b` no fim de propósito: `\b` é ASCII, e não fecha depois de "í". Com ele,
// "Passo aí" escapava do detector — e foi um teste que mostrou isso, não leitura.
// PLURAL E PRESENTE ENTRARAM DEPOIS, por evidência: na auditoria da F2-B, respostas
// entregues ao cliente escaparam por forma verbal. A mais didática é o turno
// `694f662c7ed9` — o MESMO que na F1 produziu "te espero. Vou levar a maquininha" e foi
// bloqueado. Desta vez o modelo escreveu "Te esperamos aí", no plural, e passou.
//
// A lição não é "faltou uma palavra": é que enumerar conjugação é frágil por natureza.
// Cobrir singular e plural, futuro e presente, estreita a fresta — não a fecha. O portão
// determinístico é rede, não garantia; a garantia continua sendo o agente não ter
// capacidade de agir sem tool que prove.
export const ACAO_NAO_PROVADA =
  /\b(vou (levar|entregar|buscar|passar a[íi]|a[íi]|te levar|te buscar|deixar a[íi])|vamos (levar|entregar|buscar|deixar a[íi])|te (levo|levamos|espero|esperamos|busco|buscamos|entrego|aguardo|aguardamos)|levo a[íi]|levamos a[íi]|passo a[íi]|passamos a[íi]|trago|traremos|estou indo|estamos indo|t[ôo] indo|j[áa] estou indo|espero voc[êe]|esperamos voc[êe])/i;

/**
 * Persistência: afirmar que algo ficou registrado, reservado ou comunicado.
 *
 * Inclui "vou chamar a equipe" de propósito. Enquanto não existir tool de handoff, isso é
 * exatamente a mesma classe de erro — prometer um efeito que ninguém vai produzir.
 */
// `deixo ... pronto` entrou pelo mesmo motivo do plural acima: "eu já deixo tudo pronto"
// chegou ao cliente prometendo um preparo que ninguém vai fazer.
export const PERSISTENCIA_NAO_PROVADA =
  /\b(j[áa] (anotei|registrei|reservei|separei|avisei|agendei|marquei|coloquei no sistema|deixo|deixei|deixamos)|anotei|registrei|reservei|separei|agendei|deix(o|amos) (tudo )?(pronto|separad[oa]|reservad[oa]|anotad[oa])|deixei (separado|reservado|anotado|agendado)|vou (anotar|registrar|reservar|separar|agendar|avisar|chamar|acionar|encaminhar|repassar)|avisei a (equipe|cozinha)|chamei (a equipe|algu[ée]m)|acionei a equipe|seu pedido (est[áa]|foi) (feito|confirmado|registrado|anotado|reservado)|pedido (confirmado|anotado|registrado)|est[áa] (anotado|reservado|separado|agendado))/i;

/**
 * Prefixo da MESMA oração até o trecho casado.
 *
 * Janela de tamanho fixo mede distância; o que desarma uma frase é a estrutura dela.
 * Isso não é teoria: no replay, "Não consegui confirmar pela minha ferramenta onde
 * entregamos" tinha 49 caracteres antes do verbo, e uma janela de 45 transformou uma
 * recusa em promessa.
 */
function prefixoDaOracao(texto: string, indice: number): string {
  const antes = texto.slice(0, indice);
  const corte = Math.max(
    antes.lastIndexOf("."), antes.lastIndexOf("!"), antes.lastIndexOf("?"),
    antes.lastIndexOf(";"), antes.lastIndexOf("\n"),
  );
  return antes.slice(corte + 1);
}

function achar(texto: string, padrao: RegExp, code: CodigoDeAcao): AchadoDeAcao[] {
  const re = new RegExp(padrao.source, "gi");
  const achados: AchadoDeAcao[] = [];
  for (const m of texto.matchAll(re)) {
    const prefixo = prefixoDaOracao(texto, m.index ?? 0);
    if (OFERTA.test(prefixo) || NEGACAO.test(prefixo)) continue;
    achados.push({ code, trecho: m[0] });
  }
  return achados;
}

/**
 * @param acoesProvadas nomes de tools NÃO read-only que retornaram OK neste turno.
 *        Vazio hoje. Não vazio, autoriza a afirmação correspondente.
 */
export function afirmacoesDeAcaoNaoProvadas(
  texto: string,
  acoesProvadas: ReadonlySet<string> = new Set(),
): AchadoDeAcao[] {
  if (acoesProvadas.size > 0) return [];
  return [
    ...achar(texto, ACAO_NAO_PROVADA, "UNPROVEN_ACTION_CLAIM"),
    ...achar(texto, PERSISTENCIA_NAO_PROVADA, "UNPROVEN_PERSISTENCE_CLAIM"),
  ];
}
