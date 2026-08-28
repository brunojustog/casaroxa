import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";

/**
 * PAY-02 — Ausência de rate-limit por IP nos endpoints públicos.
 *
 * Superfície:
 *   - src/app/api/public/otp/request/route.ts      (OTP/WhatsApp-bombing)
 *   - src/app/api/public/payments/pay-card/route.ts (card-testing)
 *
 * Nenhum handler público aplica throttle por IP. O `otp.service` limita
 * SÓ por telefone (cooldown 60s + 3 ativos/hora — otp.service.ts:69-97);
 * o IP é só GRAVADO (`ip: ip ?? null`, linha 104) e NUNCA usado em WHERE.
 * Iterando telefones, um único IP dispara N envios de WhatsApp.
 * O `pay-card` sequer olha o IP para limitar — repassa direto ao Asaas.
 *
 * Estes testes afirmam o INVARIANTE DESEJADO (limite por IP → 429 no excesso),
 * exatamente como os testes DATA-* afirmam o invariante seguro. Como não há
 * limite, o excesso NÃO recebe 429 → a asserção FALHA (red) e reproduz a falha.
 *
 * Efeitos externos são STUBADOS (vi.mock). Prisma é o REAL de staging (5544).
 * Fixtures marcadas pelo IP de teste (TEST-NET-3, RFC 5737) e limpas ao fim.
 */

// --- Stubs de efeitos externos (nunca WhatsApp/Asaas reais) ---------------

// auth-helpers puxa next-auth (Edge) na cadeia de import — quebra no vitest.
// Os handlers públicos só usam `BusinessError` daqui (sem requireAuth).
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});

// OTP: sendText tem de "dar certo" (status !== FAILED), senão requestOtp
// apaga o challenge. Simulamos envio bem-sucedido para contá-lo como disparo.
vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi
    .fn()
    .mockResolvedValue({ ok: true, status: "SENT", logId: "stub" }),
}));

// pay-card: o service que fala com o Asaas é stubado. Contamos quantas
// tentativas o HANDLER repassa ao processador para o MESMO saleId/IP.
vi.mock("@/server/services/payment.service", () => ({
  paySaleWithCreditCard: vi
    .fn()
    // "cartão recusado" — o cenário clássico de card-testing: cada número
    // testado responde negado, mas o atacante segue testando sem cap.
    .mockResolvedValue({ paid: false, status: "DECLINED" }),
}));
// PAY-09: o pay-card agora exige capability (gate central). getAuthedCustomer
// resolve null (guest) — a autorização vem da capability apresentada.
vi.mock("@/server/services/customer-session.service", () => ({ getAuthedCustomer: vi.fn(async () => null) }));

import { prisma } from "@/lib/prisma";
import { sendText } from "@/server/services/whatsapp.service";
import { paySaleWithCreditCard } from "@/server/services/payment.service";
import { issueCapability } from "@/server/services/capability.service";
import { POST as otpRequest } from "@/app/api/public/otp/request/route";
import { POST as payCard } from "@/app/api/public/payments/pay-card/route";

// IP único do "atacante" (mesmo header em todas as chamadas).
const ATTACKER_IP = "203.0.113.77"; // TEST-NET-3 (RFC 5737)

// Limite POR IP que um sistema saudável imporia (não existe hoje).
const IP_LIMIT = 5;
const N_ATTEMPTS = 10; // > IP_LIMIT: o excesso DEVERIA ser bloqueado.

function otpReq(phone: string): Request {
  return new Request("http://localhost/api/public/otp/request", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      // MESMO IP em toda chamada — só o telefone varia.
      "x-forwarded-for": `10.0.0.1, ${ATTACKER_IP}`,
    },
    body: JSON.stringify({ phone }),
  });
}

function payCardReq(saleId: string, cardNumber: string, bearer?: string): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": `10.0.0.1, ${ATTACKER_IP}`,
  };
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  return new Request("http://localhost/api/public/payments/pay-card", {
    method: "POST",
    headers,
    body: JSON.stringify({
      saleId,
      card: {
        holderName: "TESTE PAY02",
        number: cardNumber,
        expiry: "12/30",
        ccv: "123",
      },
    }),
  });
}

async function clearOtp() {
  // Escopo estreito: só os challenges e hits de rate-limit deste teste (nosso IP).
  await prisma.otpChallenge.deleteMany({ where: { ip: ATTACKER_IP } });
  await prisma.rateLimitHit.deleteMany({
    where: { key: { contains: ATTACKER_IP } },
  });
}

describe("PAY-02 · ausência de rate-limit por IP nos endpoints públicos", () => {
  beforeEach(async () => {
    await clearOtp();
    vi.mocked(sendText).mockClear();
    vi.mocked(paySaleWithCreditCard).mockClear();
  });
  afterAll(async () => {
    await clearOtp();
    await prisma.$disconnect();
  });

  it(`OTP-bombing: ${N_ATTEMPTS} telefones do MESMO IP → deveria haver 429 no excesso (não há)`, async () => {
    const statuses: number[] = [];
    for (let i = 0; i < N_ATTEMPTS; i++) {
      // Telefone brasileiro válido e DISTINTO a cada iteração (evita o
      // cooldown/limite por telefone) — o único eixo constante é o IP.
      const phone = `551499${String(100000 + i).padStart(6, "0")}`;
      const res = await otpRequest(otpReq(phone));
      statuses.push(res.status);
    }

    const accepted = statuses.filter((s) => s === 200).length;
    const blockedByIp = statuses.filter((s) => s === 429).length;
    const whatsappsSent = vi.mocked(sendText).mock.calls.length;

    // EVIDÊNCIA da falha: todas passaram, todas dispararam WhatsApp, 0 bloqueios.
    // (não são as asserções principais — servem para o log de reprodução)
    console.log(
      `[PAY-02][otp] aceitas=${accepted} 429=${blockedByIp} whatsapp_disparados=${whatsappsSent}`,
    );

    // INVARIANTE DESEJADO (o que um limite por IP garantiria):
    // acima de IP_LIMIT chamadas do mesmo IP, o excedente recebe 429.
    // Como NÃO existe limite por IP, blockedByIp === 0 → estas FALHAM (red).
    expect(blockedByIp).toBeGreaterThan(0);
    expect(accepted).toBeLessThanOrEqual(IP_LIMIT);
    // E nenhum sistema saudável dispararia N mensagens de WhatsApp de um só IP.
    expect(whatsappsSent).toBeLessThanOrEqual(IP_LIMIT);
  });

  it(`card-testing: ${N_ATTEMPTS} cartões na MESMA Sale/IP → cap por IP+saleId barra o excesso (mesmo COM capability)`, async () => {
    // PAY-09: o pay-card exige capability. Semeamos venda + capability válida pra
    // passar do gate e provar que o cap anti card-testing (PAY-02) segue valendo.
    const sale = await prisma.sale.create({
      data: { status: "ABERTA", customerName: "pay02-cardtest", totalRevenue: "10.00" },
      select: { id: true },
    });
    const saleId = sale.id;
    const { token } = await issueCapability(prisma, "SALE", saleId);

    const statuses: number[] = [];
    for (let i = 0; i < N_ATTEMPTS; i++) {
      const cardNumber = `4000${String(100000000000 + i).padStart(12, "0")}`;
      const res = await payCard(payCardReq(saleId, cardNumber, token));
      statuses.push(res.status);
    }

    const reachedProcessor = vi.mocked(paySaleWithCreditCard).mock.calls.length;
    const blockedByCap = statuses.filter((s) => s === 429).length;
    console.log(`[PAY-02][pay-card] repassadas_ao_asaas=${reachedProcessor} 429=${blockedByCap}`);

    // O cap por IP+saleId (PAY-02) barra o excesso ANTES do Asaas.
    expect(blockedByCap).toBeGreaterThan(0);
    expect(reachedProcessor).toBeLessThanOrEqual(IP_LIMIT);

    await prisma.guestCapability.deleteMany({ where: { resourceId: saleId } });
    await prisma.sale.delete({ where: { id: saleId } });
  });
});
