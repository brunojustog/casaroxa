import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { podeResponder, ativarModo, lerConfigDeRollout } from "@/server/ai/rollout.service";

/**
 * AI-SAFE-003 · ligar o agente não pode responder o passado.
 *
 * Produção tem 198 conversas e 1.640 mensagens `USER` acumuladas, com apenas 10 respostas
 * históricas. Se ligar o agente fizesse o backlog virar trabalho novo, o primeiro gesto do
 * rollout seria disparar mais de mil mensagens para clientes reais sobre pedidos de
 * semanas atrás.
 *
 * Este teste roda contra o BANCO (staging, porta 5544) com backlog de verdade gravado,
 * porque o risco é justamente de dado histórico — provar só no domínio puro não bastaria.
 */

const PFX = "aisafe003-";
let conversaId = "";
const ANTES: Date[] = [];

beforeAll(async () => {
  await limpar();

  const conv = await prisma.waConversation.create({
    data: { phone: `55149${Date.now().toString().slice(-8)}`, displayName: `${PFX}cliente` },
    select: { id: true, phone: true },
  });
  conversaId = conv.id;

  // Backlog: 120 mensagens antigas (a forma do problema real, em escala de teste).
  const base = new Date("2026-09-01T12:00:00Z").getTime();
  const linhas = Array.from({ length: 120 }, (_, i) => {
    const quando = new Date(base + i * 60_000);
    ANTES.push(quando);
    return { conversationId: conv.id, role: "USER" as const, content: `${PFX}msg ${i}`, createdAt: quando };
  });
  await prisma.waMessage.createMany({ data: linhas });

  await prisma.settings.update({
    where: { id: 1 },
    data: { aiRolloutMode: null, aiRolloutAllowlist: null, aiActivationAt: null },
  });
});

afterAll(async () => {
  await limpar();
  await prisma.settings.update({
    where: { id: 1 },
    data: { aiRolloutMode: null, aiRolloutAllowlist: null, aiActivationAt: null },
  });
  await prisma.$disconnect();
});

async function limpar() {
  await prisma.waMessage
    .deleteMany({ where: { content: { startsWith: PFX } } })
    .catch(() => {});
  await prisma.waConversation
    .deleteMany({ where: { displayName: { startsWith: PFX } } })
    .catch(() => {});
}

describe("com o agente desligado", () => {
  it("modo nulo = OFF: nada é elegível", async () => {
    const cfg = await lerConfigDeRollout();
    expect(cfg.modo).toBe("OFF");
    expect(cfg.ativadoEm).toBeNull();
  });
});

describe("ligar o agente AGORA não responde o backlog", () => {
  it("ativar carimba a marca d'água no mesmo instante", async () => {
    const r = await ativarModo("LOW_RISK_AUTO");
    expect(r.aiRolloutMode).toBe("LOW_RISK_AUTO");
    expect(r.aiActivationAt).not.toBeNull();
  });

  it("as 120 mensagens históricas geram ZERO respostas", async () => {
    const msgs = await prisma.waMessage.findMany({
      where: { conversationId: conversaId },
      select: { createdAt: true },
    });
    expect(msgs).toHaveLength(120);

    const conv = await prisma.waConversation.findUniqueOrThrow({
      where: { id: conversaId },
      select: { phone: true },
    });

    const decisoes = await Promise.all(
      msgs.map((m) => podeResponder({ telefone: conv.phone, mensagemEm: m.createdAt })),
    );

    expect(decisoes.filter((d) => d.entregar)).toHaveLength(0);
    expect(decisoes.filter((d) => d.gerar)).toHaveLength(0);
    expect(decisoes[0].motivo).toMatch(/backlog|anterior/i);
  });

  it("mensagem NOVA, depois da marca, é atendida normalmente", async () => {
    const conv = await prisma.waConversation.findUniqueOrThrow({
      where: { id: conversaId },
      select: { phone: true },
    });
    const d = await podeResponder({
      telefone: conv.phone,
      mensagemEm: new Date(Date.now() + 1000),
    });
    expect(d.gerar).toBe(true);
    expect(d.entregar).toBe(true);
  });

  it("reativar não reabre o passado — a marca só avança", async () => {
    const antes = await lerConfigDeRollout();
    await ativarModo("SHADOW");
    const depois = await lerConfigDeRollout();
    expect(depois.ativadoEm!.getTime()).toBeGreaterThanOrEqual(antes.ativadoEm!.getTime());

    const conv = await prisma.waConversation.findUniqueOrThrow({
      where: { id: conversaId },
      select: { phone: true },
    });
    const d = await podeResponder({ telefone: conv.phone, mensagemEm: ANTES[0] });
    expect(d.gerar).toBe(false);
  });
});

describe("AI-SAFE-001 contra o banco de verdade", () => {
  it("TEST_ALLOWLIST com allowlist vazia não entrega para ninguém", async () => {
    await ativarModo("TEST_ALLOWLIST");
    await prisma.settings.update({ where: { id: 1 }, data: { aiRolloutAllowlist: "" } });

    const d = await podeResponder({
      telefone: "5514996632710",
      mensagemEm: new Date(Date.now() + 1000),
    });
    expect(d.entregar).toBe(false);
    expect(d.motivo).toMatch(/allowlist vazia/i);
  });

  it("o mesmo estado no campo LEGADO liberaria todos — é o defeito que ficou para trás", async () => {
    // Documenta a diferença de contrato, sem depender do código legado.
    const s = await prisma.settings.findUniqueOrThrow({
      where: { id: 1 },
      select: { aiAttendantEnabled: true, aiAttendantTestPhones: true },
    });
    const legadoLiberariaTodos =
      s.aiAttendantEnabled && (s.aiAttendantTestPhones ?? "").trim() === "";
    expect(legadoLiberariaTodos).toBe(true);

    // Mesmo estado, contrato novo: ninguém.
    const d = await podeResponder({
      telefone: "5511900000000",
      mensagemEm: new Date(Date.now() + 1000),
    });
    expect(d.entregar).toBe(false);
  });

  it("telefone na allowlist volta a ser atendido", async () => {
    await prisma.settings.update({
      where: { id: 1 },
      data: { aiRolloutAllowlist: "5514996632710" },
    });
    const d = await podeResponder({
      telefone: "5514996632710",
      mensagemEm: new Date(Date.now() + 1000),
    });
    expect(d.entregar).toBe(true);
  });
});
