import type { OperationalOrderStatus } from "./operational-order";

/**
 * Filtro por status da tela `/hoje`.
 *
 * Os sete cartões do topo (Aguardando, Em produção, Prontos, Em entrega, Atrasados,
 * Concluídos, Revisão) deixaram de ser só placar e viraram filtro. Este módulo é a
 * autoridade dessa tradução, e existe separado da página por um motivo:
 *
 *     O NÚMERO DO CARTÃO E O TAMANHO DA LISTA FILTRADA TÊM DE SER A MESMA COISA.
 *
 * Se o cartão diz 5 e a lista mostra 4, o operador perde a confiança na tela inteira — e
 * num domingo de pico ele não tem tempo de conferir se o errado é o número ou a lista.
 * Contador e filtro saindo da MESMA função é o que impede os dois de divergirem.
 *
 * Duas das sete não são status, e é por isso que a tradução precisa existir:
 *
 *   ATRASADOS  é BUCKET de data (refDate < hoje), não estado do pedido. Um pedido atrasado
 *              também está em algum estado — e por isso aparece nos dois cartões de
 *              propósito. Somar os sete cartões não dá o total, e nunca deu.
 *   REVISÃO    é CONSISTÊNCIA divergente, fora da fila ativa. Também não é status.
 *
 * As outras cinco são status, mas "Aguardando" cobre DOIS (`RECEBIDO` e `CONFIRMADO`):
 * para quem está na cozinha, pedido confirmado e pedido recém-chegado são a mesma coisa —
 * ninguém começou a fazer.
 */

export const FILTROS_DE_HOJE = [
  "aguardando",
  "producao",
  "prontos",
  "entrega",
  "atrasados",
  "concluidos",
  "revisao",
] as const;

export type FiltroDeHoje = (typeof FILTROS_DE_HOJE)[number];

/** Qualquer coisa que não seja um filtro conhecido vira "sem filtro". */
export function lerFiltro(bruto: unknown): FiltroDeHoje | null {
  if (typeof bruto !== "string") return null;
  const limpo = bruto.trim().toLowerCase();
  return (FILTROS_DE_HOJE as readonly string[]).includes(limpo) ? (limpo as FiltroDeHoje) : null;
}

/** Status que cada filtro de estado cobre. `atrasados`/`concluidos`/`revisao` não entram: não são status. */
const STATUS_DO_FILTRO: Partial<Record<FiltroDeHoje, OperationalOrderStatus[]>> = {
  aguardando: ["RECEBIDO", "CONFIRMADO"],
  producao: ["EM_PRODUCAO"],
  prontos: ["PRONTO"],
  entrega: ["EM_ENTREGA"],
};

export const ROTULO_DO_FILTRO: Record<FiltroDeHoje, string> = {
  aguardando: "Aguardando",
  producao: "Em produção",
  prontos: "Prontos",
  entrega: "Em entrega",
  atrasados: "Atrasados",
  concluidos: "Concluídos",
  revisao: "Revisão",
};

/** O mínimo que este módulo precisa saber de um pedido. */
type ItemFiltravel = { status: OperationalOrderStatus };

/** As listas que a tela recebe do serviço. */
export type ListasDeHoje<T extends ItemFiltravel> = {
  /** Não-terminais com data de hoje. */
  today: T[];
  /** Não-terminais com data anterior a hoje. */
  overdue: T[];
  /** Divergentes — fora da fila ativa. */
  review: T[];
  /** Entregues hoje. */
  completedToday: T[];
};

/**
 * A lista que corresponde a um filtro.
 *
 * `aguardando`/`producao`/`prontos`/`entrega` varrem a fila ATIVA INTEIRA (hoje +
 * atrasados), exatamente como os contadores sempre fizeram. Filtrar só o "hoje" faria o
 * cartão dizer 5 e a lista mostrar 3 — e o pedido atrasado, que é o mais urgente, seria
 * justamente o que sumiria.
 */
export function filtrarHoje<T extends ItemFiltravel>(
  listas: ListasDeHoje<T>,
  filtro: FiltroDeHoje,
): T[] {
  if (filtro === "atrasados") return listas.overdue;
  if (filtro === "revisao") return listas.review;
  if (filtro === "concluidos") return listas.completedToday;

  const status = STATUS_DO_FILTRO[filtro] ?? [];
  return [...listas.today, ...listas.overdue].filter((i) => status.includes(i.status));
}

/**
 * O número que vai no cartão. Deriva das MESMAS listas que `filtrarHoje` varre — é isso
 * que torna impossível o placar e a lista discordarem.
 */
export function contarHoje<T extends ItemFiltravel>(
  listas: ListasDeHoje<T>,
  filtro: FiltroDeHoje,
): number {
  return filtrarHoje(listas, filtro).length;
}
