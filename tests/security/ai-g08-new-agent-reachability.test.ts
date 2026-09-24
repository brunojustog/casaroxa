import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

/**
 * G0.8 §14/§15 — o wiring do agente novo EXISTE e o kill switch continua valendo sobre ele.
 *
 * O deploy da G0.7 provou o contrário do que interessa agora: lá, o agente não estava no
 * runtime, e "0 chamadas" era consequência de o módulo não existir. Aqui o módulo existe,
 * o caminho existe, e a prova precisa ser outra — que a POSSE leva ao runtime novo, e que
 * virar a chave o desliga.
 *
 * ZERO OPENAI REAL. O provedor é substituído por um contador. O SDK de verdade, além
 * disso, está fora do grafo das suítes (`tests/fakes/provedor-proibido.ts`) — então não há
 * caminho para a rede mesmo que este mock falhe.
 */

const espiao = vi.hoisted(() => ({ chamadas: 0, enviados: [] as string[] }));

vi.mock("@/ai/customer/provider", async (original) => {
  const real = await original<typeof import("@/ai/customer/provider")>();
  return {
    ...real,
    /**
     * Mesmo NOME da classe real, para que a ponte não precise de injeção especial: o que
     * se está provando é o caminho de produção, não um caminho de teste.
     */
    ProvedorOpenAI: class {
      readonly nome = "fake-openai";
      async responder() {
        espiao.chamadas += 1;
        return {
          text: "Oi! Sou o atendimento da Casa Roxa. Como posso ajudar?",
          toolCalls: [],
          responseId: "resp_fake",
          model: "fake-model",
          usage: { inputTokens: 10, outputTokens: 5, reasoningTokens: 0 },
          latencyMs: 1,
          itens: [],
        };
      }
    },
  };
});

vi.mock("@/server/services/whatsapp.service", () => ({
  sendText: vi.fn(async (args: { message: string }) => {
    espiao.enviados.push(args.message);
    return { ok: true };
  }),
  normalizePhone: (raw: string) => {
    const d = raw.replace(/\D+/g, "");
    if (d.length >= 12 && d.length <= 13 && d.startsWith("55")) return d;
    if (d.length === 10 || d.length === 11) return "55" + d;
    return d;
  },
}));

import { prisma } from "@/lib/prisma";
import { handleIncomingWaMessage } from "@/server/ai/attendant.service";
import { decidirDonoDaResposta } from "@/server/ai/inbound-router.service";

const TEL = "5514996632710";
const PFX = "g08reach-";

let original: {
  aiRolloutMode: string | null;
  aiRolloutAllowlist: string | null;
  aiActivationAt: Date | null;
  aiAttendantEnabled: boolean;
  aiAttendantTestPhones: string | null;
};

beforeAll(async () => {
  original = await prisma.settings.findUniqueOrThrow({
    where: { id: 1 },
    select: {
      aiRolloutMode: true,
      aiRolloutAllowlist: true,
      aiActivationAt: true,
      aiAttendantEnabled: true,
      aiAttendantTestPhones: true,
    },
  });
  await limpar();
});

afterAll(async () => {
  await limpar();
  await prisma.settings.update({ where: { id: 1 }, data: original });
  await prisma.$disconnect();
});

beforeEach(async () => {
  espiao.chamadas = 0;
  espiao.enviados = [];
  await limpar();
});

async function limpar() {
  const convs = await prisma.waConversation.findMany({ where: { phone: TEL }, select: { id: true } });
  const ids = convs.map((c) => c.id);
  if (ids.length) {
    await prisma.waMessage.deleteMany({ where: { conversationId: { in: ids } } });
    await prisma.aiUsageLog.deleteMany({ where: { conversationId: { in: ids.map((i) => `wa:${i}`) } } });
    await prisma.waConversation.deleteMany({ where: { id: { in: ids } } });
  }
}

/** Estado adversarial: o agente novo E o legado elegíveis para o mesmo telefone. */
async function ligarAgenteNovo() {
  await prisma.settings.update({
    where: { id: 1 },
    data: {
      aiRolloutMode: "TEST_ALLOWLIST",
      aiRolloutAllowlist: TEL,
      aiActivationAt: new Date(Date.now() - 60_000),
      aiAttendantEnabled: true,
      aiAttendantTestPhones: TEL,
    },
  });
}

async function desligarTudo() {
  await prisma.settings.update({
    where: { id: 1 },
    data: { aiRolloutMode: null, aiRolloutAllowlist: null, aiActivationAt: null },
  });
}

const enviar = (texto: string) =>
  handleIncomingWaMessage({
    phone: TEL,
    text: texto,
    displayName: `${PFX}cliente`,
    isGroup: false,
    fromMe: false,
  });

describe("G0.8 §14 — o caminho até o agente novo é REAL", () => {
  it("com rollout ligado, a posse é NEW_AGENT e o runtime novo é alcançado", async () => {
    await ligarAgenteNovo();

    const rota = await decidirDonoDaResposta({
      telefone: TEL,
      mensagemEm: new Date(),
      conversaEntregueAHumano: false,
    });
    expect(rota.dono).toBe("NEW_AGENT");

    const r = await enviar("oi, boa tarde");

    expect(r.action, "a posse tem de levar ao runtime do agente novo").toMatch(/^new_agent_/);
    expect(espiao.chamadas, "o provedor (fake) do agente novo foi alcançado").toBe(1);
  });

  it("o legado NÃO gera nada quando o agente novo tem a posse", async () => {
    await ligarAgenteNovo();
    const usoAntes = await prisma.aiUsageLog.count({ where: { model: { startsWith: "claude" } } });

    await enviar("tem frango hoje?");

    const usoDepois = await prisma.aiUsageLog.count({ where: { model: { startsWith: "claude" } } });
    expect(usoDepois, "nenhuma chamada do modelo legado").toBe(usoAntes);
  });

  it("quando o agente responde, a resposta é gravada e entregue UMA vez", async () => {
    await ligarAgenteNovo();
    const r = await enviar("oi");

    if (r.action === "new_agent_replied") {
      expect(espiao.enviados).toHaveLength(1);
      const assistentes = await prisma.waMessage.count({
        where: { role: "ASSISTANT", conversation: { phone: TEL } },
      });
      expect(assistentes).toBe(1);
    } else {
      // Guardião barrou o candidato: também é resultado legítimo, e nada sai.
      expect(espiao.enviados).toHaveLength(0);
    }
  });

  it("nenhuma credencial REAL foi necessária em nenhum momento", () => {
    // Placeholder curto de staging pode existir; credencial que autentica, não.
    for (const nome of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"]) {
      expect((process.env[nome] ?? "").length, `${nome}`).toBeLessThan(40);
    }
  });
});

describe("G0.8 §15 — kill switch sobre o agente novo, agora que ele existe", () => {
  it("LIGADO → NEW_AGENT · DESLIGADO → não · chamadas após OFF = 0", async () => {
    await ligarAgenteNovo();
    await enviar("primeira");
    expect(espiao.chamadas).toBe(1);

    await desligarTudo();

    const rota = await decidirDonoDaResposta({
      telefone: TEL,
      mensagemEm: new Date(),
      conversaEntregueAHumano: false,
    });
    expect(rota.dono).not.toBe("NEW_AGENT");

    const r = await enviar("segunda");
    expect(r.action).not.toMatch(/^new_agent_/);
    expect(espiao.chamadas, "nenhuma chamada ao provedor depois do OFF").toBe(1);
  });

  it("liga e desliga 3 vezes sem nada grudar", async () => {
    const observado: string[] = [];
    for (let i = 0; i < 3; i++) {
      await ligarAgenteNovo();
      observado.push((await decidirDonoDaResposta({ telefone: TEL, mensagemEm: new Date(), conversaEntregueAHumano: false })).dono);
      await desligarTudo();
      observado.push((await decidirDonoDaResposta({ telefone: TEL, mensagemEm: new Date(), conversaEntregueAHumano: false })).dono);
    }
    // Sem legado, o outro lado do ciclo e o silencio.
    expect(observado).toEqual(["NEW_AGENT", "NONE", "NEW_AGENT", "NONE", "NEW_AGENT", "NONE"]);
  });

  it("marca d'água: mensagem anterior à ativação não é do agente novo", async () => {
    await ligarAgenteNovo();
    const rota = await decidirDonoDaResposta({
      telefone: TEL,
      mensagemEm: new Date(Date.now() - 3_600_000),
      conversaEntregueAHumano: false,
    });
    expect(rota.dono).not.toBe("NEW_AGENT");
  });
});
