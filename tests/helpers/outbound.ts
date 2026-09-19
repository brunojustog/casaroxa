import { dispatchOutbound } from "@/server/services/outbound-notification.service";

/**
 * Precondição de agendamento do worker do outbox — declarada uma vez só.
 *
 * `OutboundNotification.nextAttemptAt` tem default `now()` do POSTGRES, mas
 * `dispatchOutbound` filtra `nextAttemptAt <= now` com um `now` do relógio do NODE. Os dois
 * relógios não são o mesmo: medido nesta máquina, o Postgres já apareceu 4-5 ms à frente
 * (60/60 amostras), e a diferença VARIA ao longo do dia. Uma intenção criada por um serviço
 * (`cancelSale`, `setOrderRequestStatus`, …) e despachada no instante seguinte pode, por
 * isso, cair fora do filtro e continuar PENDING.
 *
 * Em produção isso é correto e inofensivo: `nextAttemptAt` significa "não antes deste
 * instante", o cron roda de novo e a intenção sai no ciclo seguinte — atraso de
 * milissegundos, nunca perda. **A semântica do runtime não muda por causa do teste.**
 *
 * O que muda é o teste: quando ele quer afirmar o DESFECHO de uma intenção que acabou de
 * nascer, ele diz explicitamente em que instante o worker está rodando, em vez de depender
 * de dois relógios concordarem. O deslocamento é menor que o limite de stale (2 min), então
 * o recovery de CLAIMED/SENDING continua se comportando como em produção.
 */
export function despacharOutbound(opts: { limit?: number } = {}) {
  return dispatchOutbound({ limit: opts.limit ?? 100, now: new Date(Date.now() + 30_000) });
}
