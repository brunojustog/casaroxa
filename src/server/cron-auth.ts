import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

/**
 * OPS/SECRET-01 — auth compartilhada dos crons.
 *
 * SOMENTE header `x-cron-token` (sem fallback `?token=` de query: token em URL vaza em
 * access log/proxy/histórico) + comparação timing-safe (`crypto.timingSafeEqual`, guarda
 * de comprimento). Mesmo padrão já validado em produção pelo `dispatch-outbound`.
 *
 * Retorna `null` quando autorizado; caso contrário, a resposta de erro pronta
 * (503 se `CRON_TOKEN` não configurado; 401 se ausente/errado). Nenhum token é ecoado.
 */
function tokenOk(received: string | null, expected: string): boolean {
  if (!received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function authorizeCronRequest(req: Request): NextResponse | null {
  const expected = process.env.CRON_TOKEN?.trim();
  if (!expected) {
    return NextResponse.json(
      { ok: false, error: "CRON_TOKEN não configurado." },
      { status: 503 },
    );
  }
  const received = req.headers.get("x-cron-token");
  if (!tokenOk(received, expected)) {
    return NextResponse.json({ ok: false, error: "Unauthorized." }, { status: 401 });
  }
  return null;
}
