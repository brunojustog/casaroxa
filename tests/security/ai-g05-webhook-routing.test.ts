import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { prisma } from "@/lib/prisma";
import { handleIncomingWaMessage } from "@/server/ai/attendant.service";
import { decidirDonoDaResposta } from "@/server/ai/inbound-router.service";

/**
 * O caminho REAL de entrada, no mundo OpenAI-only (G0.8).
 *
 * A versão anterior deste arquivo media três donos possíveis e usava os campos do
 * atendente legado como fixture. Com o legado APOSENTADO, a pergunta mudou:
 *
 *     com o rollout OFF, NINGUÉM responde — nem o cliente comum, nem o Bruno.
 *     conversa assumida continua sendo do humano.
 *     a mensagem continua sendo gravada em todos os casos.
 *
 * A última linha é a que mais importa: aposentar o atendente não pode custar histórico nem
 * atribuição de anúncio.
 */

const PFX = "g08routing-";
const TEL_BRUNO = "5514996632710";
const TEL_COMUM = "5514987654321";
const TELEFONES = [TEL_BRUNO, TEL_COMUM];

let original: {
  aiRolloutMode: string | null;
  aiRolloutAllowlist: string | null;
  aiActivationAt: Date | null;
  aiAttendantEnabled: boolean;
  aiAttendantTestPhones: string | null;
};
let chaveOriginal: string | undefined;

beforeAll(async () => {
  chaveOriginal = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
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
  if (chaveOriginal !== undefined) process.env.ANTHROPIC_API_KEY = chaveOriginal;
  await prisma.$disconnect();
});

beforeEach(limpar);

async function limpar() {
  const convs = await prisma.waConversation.findMany({
    where: { phone: { in: TELEFONES } },
    select: { id: true },
  });
  const ids = convs.map((c) => c.id);
  if (ids.length) {
    await prisma.waMessage.deleteMany({ where: { conversationId: { in: ids } } });
    await prisma.waConversation.deleteMany({ where: { id: { in: ids } } });
  }
}

/** Geração medida em EFEITO, escopada a estas conversas. */
async function respostasEntregues() {
  return prisma.waMessage.count({
    where: { role: "ASSISTANT", conversation: { phone: { in: TELEFONES } } },
  });
}

const enviar = (telefone: string, texto: string) =>
  handleIncomingWaMessage({
    phone: telefone,
    text: texto,
    displayName: `${PFX}cliente`,
    isGroup: false,
    fromMe: false,
  });

/** Estado idêntico ao de produção: rollout novo inteiramente ausente. */
const PRODUCAO_EQUIVALENTE = {
  aiRolloutMode: null,
  aiRolloutAllowlist: null,
  aiActivationAt: null,
} as const;

async function configurar(p: Partial<typeof original>) {
  await prisma.settings.update({ where: { id: 1 }, data: p });
}

describe("com rollout OFF, ninguém recebe resposta automática", () => {
  it("cliente comum → NONE, nada gerado, mensagem gravada", async () => {
    await configurar(PRODUCAO_EQUIVALENTE);

    const r = await enviar(TEL_COMUM, "oi, tem frango hoje?");

    expect(r.action).toBe("stored_no_owner");
    expect(await respostasEntregues()).toBe(0);
    const conv = await prisma.waConversation.findUnique({
      where: { phone: TEL_COMUM },
      select: { _count: { select: { messages: true } } },
    });
    expect(conv?._count.messages, "histórico não pode ser perdido").toBe(1);
  });

  /**
   * MUDANÇA DELIBERADA E AUTORIZADA (§13): antes desta fase, o telefone de teste do Bruno
   * era atendido pelo legado. Agora não é atendido por ninguém — o legado não existe.
   */
  it("o telefone que ERA do legado também → NONE", async () => {
    await configurar({
      ...PRODUCAO_EQUIVALENTE,
      aiAttendantEnabled: true,
      aiAttendantTestPhones: TEL_BRUNO,
    });

    const r = await enviar(TEL_BRUNO, "oi");

    expect(r.action).toBe("stored_no_owner");
    expect(await respostasEntregues()).toBe(0);
  });

  /**
   * Os campos `aiAttendantEnabled` e `aiAttendantTestPhones` continuam no banco (nenhuma
   * migration nesta fase), mas não controlam mais nada. Provar isso evita que alguém mexa
   * neles esperando efeito — e descubra pelo silêncio que não há efeito.
   */
  it("os campos do atendente legado não mudam mais NADA", async () => {
    const resultados: string[] = [];
    for (const [habilitado, lista] of [
      [true, TEL_BRUNO],
      [true, ""],
      [false, TEL_BRUNO],
      [false, null],
    ] as const) {
      await configurar({
        ...PRODUCAO_EQUIVALENTE,
        aiAttendantEnabled: habilitado,
        aiAttendantTestPhones: lista,
      });
      await limpar();
      resultados.push((await enviar(TEL_BRUNO, "oi")).action);
    }
    expect(new Set(resultados)).toEqual(new Set(["stored_no_owner"]));
  });

  it("sem segredo de IA nenhum, nada de erro — o silêncio é o desenho", async () => {
    delete process.env.OPENAI_API_KEY;
    await configurar(PRODUCAO_EQUIVALENTE);

    const acoes: string[] = [];
    for (let i = 0; i < 10; i++) acoes.push((await enviar(TEL_COMUM, `mensagem ${i}`)).action);

    expect(acoes.every((a) => a === "stored_no_owner")).toBe(true);
    expect(acoes.some((a) => a === "error"), "falta de credencial não é erro").toBe(false);
  });
});

describe("takeover humano", () => {
  it("conversa assumida → HUMAN, e nada é gerado", async () => {
    await configurar(PRODUCAO_EQUIVALENTE);
    await enviar(TEL_COMUM, "oi");

    await prisma.waConversation.update({
      where: { phone: TEL_COMUM },
      data: { handedOff: true, handedOffAt: new Date() },
    });

    const r = await enviar(TEL_COMUM, "tem alguém aí?");

    expect(r.action).toBe("handed_off_silent");
    expect(await respostasEntregues()).toBe(0);
  });

  it("a decisão de posse reflete o takeover", async () => {
    const d = await decidirDonoDaResposta({
      telefone: TEL_COMUM,
      mensagemEm: new Date(),
      conversaEntregueAHumano: true,
    });
    expect(d.dono).toBe("HUMAN");
  });
});

describe("o agente novo permanece inalcançável por configuração", () => {
  it("NEW_AGENT owner count = 0 sob estado de produção", async () => {
    await configurar(PRODUCAO_EQUIVALENTE);
    const donos = await Promise.all(
      TELEFONES.map((t) =>
        decidirDonoDaResposta({ telefone: t, mensagemEm: new Date(), conversaEntregueAHumano: false }),
      ),
    );
    expect(donos.filter((d) => d.dono === "NEW_AGENT")).toHaveLength(0);
    expect(donos.some((d) => d.sombra)).toBe(false);
  });
});
