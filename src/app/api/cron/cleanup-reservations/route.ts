import { NextResponse } from "next/server";
import { cleanupExpiredReservations } from "@/server/services/sales-event.service";
import { authorizeCronRequest } from "@/server/cron-auth";

/**
 * Cron: libera reservas de pré-venda expiradas (DATA-013C). Protegido por
 * `CRON_TOKEN` (OPS/SECRET-01: SOMENTE header `x-cron-token`, timing-safe —
 * sem `?token=` de query, que vazaria em access log/proxy/histórico).
 *
 * A liberação em si é atômica: `cleanupExpiredReservations` reivindica cada Sale
 * ABERTA→CANCELADA por claim (`updateMany` com `count===1`) antes de devolver a
 * capacidade, então é segura sob execução simultânea de dois workers e sob
 * corrida com o pagamento (o pagamento vence se concluir primeiro).
 *
 * Cadência recomendada: a cada 10min. O TTL padrão da reserva é 120min
 * (`SalesEvent.reservationTimeoutMinutes`), então rodar de 10 em 10min mantém a
 * latência de devolução de capacidade bem abaixo da vida da reserva, a ~1/10 do
 * custo de rodar a cada minuto.
 * Crontab (token fora do argv, via curl --config):
 *   "*\/10 * * * *" + curl -sS -m 60 --config /etc/casaroxa/cron-token.curl \
 *     https://gestao.casaroxa.com.br/api/cron/cleanup-reservations
 *
 * NÃO está no caminho de login/pagamento — uma falha aqui não os bloqueia.
 */
export async function POST(req: Request) {
  const denied = authorizeCronRequest(req);
  if (denied) return denied;
  try {
    const released = await cleanupExpiredReservations();
    return NextResponse.json({ ok: true, released });
  } catch (e) {
    console.error("[cron/cleanup-reservations]", e);
    return NextResponse.json(
      { ok: false, error: "Erro inesperado." },
      { status: 500 },
    );
  }
}

export async function GET(req: Request) {
  return POST(req);
}
