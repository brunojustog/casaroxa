import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { despacharOutbound } from "../helpers/outbound";

/**
 * OPS/EXT-02 — micro-gate 2 (CRÍTICO): SENDING é persistido ANTES do I/O do provider.
 *
 * Prova por instrumentação: o mock do provider, na PRIMEIRA chamada, consulta a linha por
 * uma OUTRA conexão PostgreSQL (PrismaClient independente) e captura status + sendStartedAt.
 * Nesse instante DEVE observar status=SENDING e sendStartedAt != NULL. Se o worker chamasse
 * o provider antes de commitar SENDING, a outra conexão veria CLAIMED/sendStartedAt=NULL e o
 * recovery de um crash trataria como "retry seguro" — exatamente o bug que este gate barra.
 *
 * Sem whatsapp.service mockado (usa o sendText real) e sem chamada real à wuzapi (fetch mock).
 */

const PHONE = "5591900000456";
const probe: { status: string | null; sendStartedAt: Date | null; seenBy: string } = {
  status: null, sendStartedAt: null, seenBy: "",
};
let probeClient: PrismaClient;

const URL_BAK = process.env.WHATSAPP_API_URL;
const TOK_BAK = process.env.WHATSAPP_API_TOKEN;
let settingsBak: { whatsappApiEnabled: boolean; whatsappNotifyOrderRequestReady: boolean } | null = null;

beforeAll(async () => {
  process.env.WHATSAPP_API_URL = "https://wuzapi.test.local";
  process.env.WHATSAPP_API_TOKEN = "tkn-test";
  probeClient = new PrismaClient();
  const s = await prisma.settings.findUnique({
    where: { id: 1 },
    select: { whatsappApiEnabled: true, whatsappNotifyOrderRequestReady: true },
  });
  settingsBak = s;
  await prisma.settings.update({
    where: { id: 1 },
    data: { whatsappApiEnabled: true, whatsappNotifyOrderRequestReady: true },
  });
});
afterAll(async () => {
  if (settingsBak) {
    await prisma.settings.update({ where: { id: 1 }, data: settingsBak }).catch(() => {});
  }
  if (URL_BAK === undefined) delete process.env.WHATSAPP_API_URL; else process.env.WHATSAPP_API_URL = URL_BAK;
  if (TOK_BAK === undefined) delete process.env.WHATSAPP_API_TOKEN; else process.env.WHATSAPP_API_TOKEN = TOK_BAK;
  await prisma.outboundNotification.deleteMany({ where: { recipient: PHONE } }).catch(() => {});
  await prisma.whatsAppMessageLog.deleteMany({ where: { phone: PHONE } }).catch(() => {});
  await probeClient.$disconnect().catch(() => {});
  await prisma.$disconnect();
});

describe("OPS/EXT-02 — SENDING persistido antes do provider (micro-gate 2)", () => {
  it("no momento da chamada ao provider, outra conexão observa status=SENDING e sendStartedAt!=NULL", async () => {
    // Este caso é dono da fila: o mock do provider dispara para CADA linha despachada e
    // sempre lê a linha `n`. Uma intenção deixada por outro arquivo seria processada pelo
    // mesmo `dispatchOutbound` (a fila é global, de propósito) e a última leitura veria `n`
    // já em SENT — a sonda mediria o instante errado. Por isso a fila começa vazia.
    await prisma.outboundNotification.deleteMany({});

    const n = await prisma.outboundNotification.create({
      data: {
        channel: "WHATSAPP", purpose: "ORDER_REQUEST_READY", aggregateType: "ORDER_REQUEST",
        aggregateId: `sbio-${Math.random().toString(36).slice(2, 9)}`,
        recipient: PHONE, message: "m", status: "PENDING",
      },
      select: { id: true },
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      // Leitura por OUTRA conexão — enxerga apenas estado COMMITADO.
      const row = await probeClient.outboundNotification.findUnique({
        where: { id: n.id },
        select: { status: true, sendStartedAt: true },
      });
      probe.status = row?.status ?? null;
      probe.sendStartedAt = row?.sendStartedAt ?? null;
      probe.seenBy = "probe";
      return { ok: true, status: 200, json: async () => ({ id: "prov-xyz" }) } as unknown as Response;
    });

    await despacharOutbound();

    expect(probe.seenBy).toBe("probe"); // o provider foi realmente chamado
    expect(probe.status).toBe("SENDING"); // já commitado ANTES do I/O
    expect(probe.sendStartedAt).not.toBeNull();

    const final = await prisma.outboundNotification.findUniqueOrThrow({ where: { id: n.id } });
    expect(final.status).toBe("SENT");
    expect(final.providerMessageId).toBe("prov-xyz");

    vi.restoreAllMocks();
    await prisma.outboundNotification.delete({ where: { id: n.id } }).catch(() => {});
  });
});
