/**
 * QUANDO ESTE PEDIDO TEM DE ESTAR PRONTO.
 *
 * O painel da cozinha passou a ordenar por horário de entrega (pedido do Bruno em 04/10).
 * Só que "horário de entrega" não existe igual para todo pedido, e tratar os três casos
 * como se fossem o mesmo seria mentir para quem está na panela:
 *
 *   AGENDADA  — encomenda com `requestedFor`. Hora COMBINADA com o cliente. É compromisso.
 *   ESTIMADA  — venda sem agendamento, mas alguém preencheu a estimativa em minutos que o
 *               cliente viu no acompanhamento. Vale como promessa feita.
 *   PADRAO    — ninguém disse nada. Assume-se 30 min a partir da entrada do pedido (regra
 *               do Bruno). É SUPOSIÇÃO, e a tela precisa dizer isso.
 *
 * A diferença entre as três importa de verdade: um pedido agendado para as 18h não é
 * urgente às 14h, e um pedido sem horário não vira compromisso só porque o sistema
 * chutou um. Por isso a fonte viaja junto com a hora, até a tela.
 */

/** Regra do Bruno (04/10): pedido sem horário nenhum = pronto em 30 min. */
export const MINUTOS_PADRAO_DE_ENTREGA = 30;

export type FonteDaEntrega = "AGENDADA" | "ESTIMADA" | "PADRAO";

export type EntregaPrevista = {
  quando: Date;
  fonte: FonteDaEntrega;
};

export type DadosDeEntrega = {
  /** `OrderRequest.requestedFor` — só encomenda tem. */
  requestedFor?: Date | string | null;
  /** Quando o pedido entrou. */
  occurredAt: Date | string;
  /** `Sale.progressEstimateMinutes` — estimativa que o cliente viu. */
  progressEstimateMinutes?: number | null;
};

function paraData(v: Date | string): Date {
  return v instanceof Date ? v : new Date(v);
}

/**
 * A escada, do mais firme para o mais frouxo. Nunca inverte: um agendamento real sempre
 * ganha de uma estimativa, e qualquer das duas ganha do padrão.
 */
export function calcularEntregaPrevista(d: DadosDeEntrega): EntregaPrevista {
  if (d.requestedFor != null) {
    const quando = paraData(d.requestedFor);
    if (!Number.isNaN(quando.getTime())) return { quando, fonte: "AGENDADA" };
  }

  const base = paraData(d.occurredAt);
  const minutos =
    typeof d.progressEstimateMinutes === "number" && d.progressEstimateMinutes > 0
      ? d.progressEstimateMinutes
      : null;

  return {
    quando: new Date(base.getTime() + (minutos ?? MINUTOS_PADRAO_DE_ENTREGA) * 60_000),
    fonte: minutos != null ? "ESTIMADA" : "PADRAO",
  };
}

/**
 * Como explicar a hora para quem está olhando.
 *
 * São TRÊS origens e as três merecem frases diferentes: chamar a estimativa de "horário
 * combinado" é dizer que alguém prometeu aquilo ao cliente, o que não é verdade — e chamar
 * o padrão de estimativa é pior ainda, porque ninguém estimou nada.
 */
export const DESCRICAO_DA_FONTE: Record<FonteDaEntrega, string> = {
  AGENDADA: "Horário combinado com o cliente",
  ESTIMADA: "Estimativa que o cliente viu no acompanhamento",
  PADRAO: "Sem horário definido — o sistema assumiu 30 min",
};

/** `true` quando a hora é chute do sistema — a tela marca com "~" para não virar promessa. */
export function ehSuposicao(fonte: FonteDaEntrega): boolean {
  return fonte === "PADRAO";
}

/**
 * Ordena pela hora de entrega, do mais cedo para o mais tarde.
 *
 * O desempate é pela chave estável, e isso não é capricho: o painel recarrega a cada 5
 * segundos, e dois pedidos com a mesma hora trocando de lugar a cada atualização fazem a
 * cozinheira perder a linha de onde estava.
 */
export function ordenarPorEntrega<T>(
  itens: readonly T[],
  quando: (item: T) => Date,
  chave: (item: T) => string,
): T[] {
  return [...itens].sort(
    (a, b) => quando(a).getTime() - quando(b).getTime() || chave(a).localeCompare(chave(b)),
  );
}

/**
 * Minutos que faltam (negativo = passou da hora).
 *
 * A cozinha olha "falta quanto", não "que horas são". E atraso aqui é sobre a ENTREGA
 * combinada, diferente do `⏱` que o card já mostrava — aquele conta há quanto tempo o
 * pedido está parado na coluna.
 */
export function minutosParaEntrega(quando: Date, agora: Date): number {
  return Math.round((quando.getTime() - agora.getTime()) / 60_000);
}
