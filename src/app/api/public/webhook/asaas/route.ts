import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { handlePaymentWebhook } from "@/server/services/payment.service";

/**
 * Webhook do Asaas — chamado quando status de uma cobrança muda.
 *
 * Validação (PAY-01, FAIL-CLOSED): o Asaas envia o header `asaas-access-token`
 * com um token configurado no painel deles, comparado com env
 * ASAAS_WEBHOOK_TOKEN. Regras:
 *   - env ausente/vazia  → 503 (não processa; sem "modo dev" em prod);
 *   - header ausente     → 401;
 *   - token errado       → 401;
 *   - token correto      → processa.
 * Comparação em tempo constante (timing-safe) via digest SHA-256.
 *
 * A idempotência concorrente (DATA-006) fica em `handlePaymentWebhook`.
 */
function tokensMatch(received: string, expected: string): boolean {
  // Compara digests de tamanho fixo → constante no tempo e sem vazar comprimento.
  const a = crypto.createHash("sha256").update(received, "utf8").digest();
  const b = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  const expectedToken = process.env.ASAAS_WEBHOOK_TOKEN?.trim();
  // FAIL-CLOSED: sem token configurado, NÃO processa (evita aceitar POST forjado
  // se a env for apagada/esvaziada). 503 = webhook não configurado.
  if (!expectedToken) {
    console.error(
      "[webhook/asaas] ASAAS_WEBHOOK_TOKEN ausente/vazio — recusando (fail-closed).",
    );
    return NextResponse.json(
      { ok: false, error: "Webhook não configurado." },
      { status: 503 },
    );
  }
  const received = req.headers.get("asaas-access-token")?.trim();
  if (!received || !tokensMatch(received, expectedToken)) {
    return NextResponse.json(
      { ok: false, error: "Token de webhook inválido." },
      { status: 401 },
    );
  }

  const body = (await req.json().catch(() => null)) as {
    event?: string;
    payment?: { id: string; status: string; value?: number };
  } | null;

  if (!body?.event) {
    return NextResponse.json(
      { ok: false, error: "Payload sem event." },
      { status: 400 },
    );
  }

  try {
    const result = await handlePaymentWebhook({
      event: body.event,
      payment: body.payment,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    console.error("[webhook/asaas]", e);
    // Retorna 200 mesmo em erro pra evitar retry infinito.
    return NextResponse.json({ ok: false, error: "Erro interno." });
  }
}
