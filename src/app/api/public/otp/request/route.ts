import { NextResponse } from "next/server";
import { requestOtp } from "@/server/services/otp.service";
import { BusinessError } from "@/server/auth-helpers";
import {
  checkRateLimit,
  ipFromRequest,
} from "@/server/services/rate-limit.service";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { phone?: string } | null;
  if (!body?.phone) {
    return NextResponse.json(
      { ok: false, error: "Telefone é obrigatório." },
      { status: 400 },
    );
  }
  const ip = ipFromRequest(req);

  // PAY-02: limite por IP (impede um mesmo IP disparar OTP p/ muitos telefones =
  // WhatsApp-bombing). O limite por telefone continua no otp.service.
  const rlIp = await checkRateLimit({
    scope: "otp-ip",
    key: ip,
    limit: 5,
    windowSeconds: 10 * 60,
  });
  if (!rlIp.allowed) {
    return NextResponse.json(
      { ok: false, error: "Muitas solicitações. Tente novamente em instantes." },
      { status: 429, headers: { "Retry-After": String(rlIp.retryAfterSeconds) } },
    );
  }

  try {
    const result = await requestOtp(body.phone, ip ?? undefined);
    return NextResponse.json({
      ok: true,
      challengeId: result.challengeId,
      expiresAt: result.expiresAt.toISOString(),
    });
  } catch (e) {
    if (e instanceof BusinessError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: 400 });
    }
    console.error("[otp/request]", e);
    return NextResponse.json(
      { ok: false, error: "Erro inesperado. Tente de novo." },
      { status: 500 },
    );
  }
}
