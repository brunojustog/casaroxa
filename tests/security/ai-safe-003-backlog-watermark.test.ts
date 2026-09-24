import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { podeResponder, ativarModo, lerConfigDeRollout } from "@/server/ai/rollout.service";
import { legadoPodeResponder } from "@/domain/legacy-eligibility";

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

/**
 * Cada teste monta o proprio estado de rollout.
 *
 * Ate a G0.6 este arquivo era uma NARRATIVA: o teste 2 ativava o modo e os testes 3, 4 e 5
 * contavam com isso. Funciona porque o vitest roda em ordem de declaracao -- ate alguem
 * embaralhar. A celula C da campanha do §7 embaralhou, e cinco casos caíram de uma vez,
 * nenhum deles por mudanca no que mediam.
 *
 * Teste que depende do teste anterior nao esta medindo o sistema: esta medindo a ordem.
 */
beforeEach(async () => {
  await prisma.settings.update({
    where: { id: 1 },
    data: { aiRolloutMode: null, aiRolloutAllowlist: null, aiActivationAt: null },
  });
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
    await ativarModo("LOW_RISK_AUTO");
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
    await ativarModo("LOW_RISK_AUTO");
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
    await ativarModo("LOW_RISK_AUTO");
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

  /**
   * ATUALIZADO NA G0.6 — e o motivo de ter mudado vale mais que o teste.
   *
   * Este caso se chamava "o mesmo estado no campo LEGADO liberaria todos — é o defeito que
   * ficou para trás", e afirmava `legadoLiberariaTodos === true`. Duas coisas estavam
   * erradas nele:
   *
   *   1. O defeito não ficou para trás: o Bruno autorizou fechá-lo na G0.6, e ele está
   *      fechado. Um teste que afirma a existência de uma vulnerabilidade corrigida vira
   *      um obstáculo à correção.
   *
   *   2. Mais grave: ele LIA o Settings ambiente e tratava isso como fixture. Passava
   *      porque outro arquivo por acaso deixava a lista vazia. Quando `ai-03` passou a
   *      escrever uma lista de teste e não restaurar, este caso virou vermelho sem que
   *      nada do que ele mede tivesse mudado.
   *
   * Depender de estado global deixado por outro arquivo é a forma mais comum de falha
   * intermitente numa suíte que compartilha banco. Agora ele monta o próprio estado.
   */
  it("AI-SAFE-001 fechado: o mesmo estado que liberava todos não libera ninguém", async () => {
    const antes = await prisma.settings.findUniqueOrThrow({
      where: { id: 1 },
      select: { aiAttendantEnabled: true, aiAttendantTestPhones: true },
    });
    try {
      // O estado exato do defeito histórico: atendente ligado, lista de teste vazia.
      await prisma.settings.update({
        where: { id: 1 },
        data: { aiAttendantEnabled: true, aiAttendantTestPhones: "" },
      });

      // Contrato LEGADO, agora fechado na autoridade canônica.
      expect(
        legadoPodeResponder({
          habilitado: true,
          telefonesDeTeste: "",
          telefone: "5511900000000",
        }),
        "lista vazia liberava TODOS até a G0.6",
      ).toBe(false);

      // Contrato NOVO: também ninguém, por outro caminho (allowlist vazia).
      const d = await podeResponder({
        telefone: "5511900000000",
        mensagemEm: new Date(Date.now() + 1000),
      });
      expect(d.entregar).toBe(false);
    } finally {
      await prisma.settings.update({ where: { id: 1 }, data: antes });
    }
  });

  it("telefone na allowlist volta a ser atendido", async () => {
    await ativarModo("TEST_ALLOWLIST");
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
