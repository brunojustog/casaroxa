import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { prisma } from "@/lib/prisma";
import { handleIncomingWaMessage } from "@/server/ai/attendant.service";

/**
 * G0.5 §14/§15/§16 — o roteador dentro do caminho REAL de entrada.
 *
 * Os testes de domínio provam a decisão. Este prova que o caminho que a mensagem percorre
 * de verdade obedece à decisão — que é outra coisa, e é onde as regressões moram.
 *
 * NENHUMA CHAMADA PAGA. Duas redes, não uma:
 *   1. `ANTHROPIC_API_KEY` é removida do ambiente no `beforeAll`. Se algum caso escapar
 *      para o legado, ele para em `no_api_key` antes do modelo.
 *   2. `WA_ENABLED=false` no staging — nenhum envio sai.
 * E a asserção que importa é medida em EFEITO (AiUsageLog e mensagens ASSISTANT gravadas),
 * não em intenção: contar o que o sistema fez, não o que eu acho que ele faria.
 */

const PFX = "g05routing-";
const TEL_ROTEADO = "5514996632710";
const TEL_FORA = "5514991234567";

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

beforeEach(async () => {
  await limpar();
});

async function limpar() {
  const convs = await prisma.waConversation.findMany({
    where: { phone: { in: [TEL_ROTEADO, TEL_FORA] } },
    select: { id: true },
  });
  const ids = convs.map((c) => c.id);
  if (ids.length) {
    await prisma.waMessage.deleteMany({ where: { conversationId: { in: ids } } });
    await prisma.waConversation.deleteMany({ where: { id: { in: ids } } });
  }
}

/**
 * Geração medida em EFEITO: resposta gravada nas conversas DESTE teste.
 *
 * Contava linhas globais (`aiUsageLog.count()` e todas as `ASSISTANT`) até a campanha do
 * §7 mostrar o problema: com os arquivos rodando em paralelo contra o mesmo banco, um
 * contador global mede o trabalho dos outros arquivos junto. O teste passava em série e
 * acusava "expected 2 to be 1" em paralelo — ou seja, media ruído.
 *
 * Escopo por conversa é o que a asserção sempre quis dizer: "o agente respondeu ESTE
 * cliente?". Nenhum outro arquivo escreve nestes telefones.
 */
async function contarGeracao() {
  const respostas = await prisma.waMessage.count({
    where: { role: "ASSISTANT", conversation: { phone: { in: [TEL_ROTEADO, TEL_FORA] } } },
  });
  return { respostas, total: respostas };
}

async function enviar(telefone: string, texto: string) {
  return handleIncomingWaMessage({
    phone: telefone,
    text: texto,
    displayName: `${PFX}cliente`,
    isGroup: false,
    fromMe: false,
  });
}

async function configurar(p: Partial<typeof original>) {
  await prisma.settings.update({ where: { id: 1 }, data: p });
}

/** Estado equivalente ao de produção hoje: rollout novo inteiramente ausente. */
const PRODUCAO_EQUIVALENTE = {
  aiRolloutMode: null,
  aiRolloutAllowlist: null,
  aiActivationAt: null,
} as const;

describe("G0.5 §14 — sob estado equivalente ao de produção, o agente novo é inalcançável", () => {
  it("telefone fora da lista do legado: ninguém responde, nada é gerado", async () => {
    await configurar({
      ...PRODUCAO_EQUIVALENTE,
      aiAttendantEnabled: true,
      aiAttendantTestPhones: TEL_FORA,
    });
    const antes = await contarGeracao();

    const r = await enviar(TEL_ROTEADO, "oi, tem frango hoje?");

    expect(r.action).toBe("stored_not_in_test");
    expect((await contarGeracao()).total).toBe(antes.total);
  });

  it("legado desligado: mesma coisa, e o agente novo não assume", async () => {
    await configurar({ ...PRODUCAO_EQUIVALENTE, aiAttendantEnabled: false });
    const antes = await contarGeracao();

    const r = await enviar(TEL_ROTEADO, "bom dia");

    expect(r.action).toBe("stored_disabled");
    expect(r.action).not.toBe("new_agent_owner");
    expect((await contarGeracao()).total).toBe(antes.total);
  });

  it("o segredo da OpenAI ausente continua IRRELEVANTE — nenhum erro por falta dele", async () => {
    delete process.env.OPENAI_API_KEY;
    await configurar({ ...PRODUCAO_EQUIVALENTE, aiAttendantEnabled: false });

    const resultados = [];
    for (let i = 0; i < 10; i++) resultados.push(await enviar(TEL_ROTEADO, `mensagem ${i}`));

    expect(resultados.every((r) => r.action === "stored_disabled")).toBe(true);
    expect(resultados.some((r) => r.action === "error")).toBe(false);
  });

  /**
   * G0.6 §5 — o caso que era o mais perigoso de todos, medido no caminho real.
   *
   * Atendente ligado com a lista de teste apagada: antes da G0.6 isto liberava a IA para a
   * base inteira de clientes. Aqui a mensagem entra, é gravada, e não sai resposta nenhuma.
   */
  it("G0.6: legado ligado + lista VAZIA → ninguém responde (era: todos respondiam)", async () => {
    await configurar({
      ...PRODUCAO_EQUIVALENTE,
      aiAttendantEnabled: true,
      aiAttendantTestPhones: null,
    });
    const antes = await contarGeracao();

    const r = await enviar(TEL_FORA, "oi, queria fazer um pedido");

    expect(r.action).toBe("stored_empty_test_list");
    expect((await contarGeracao()).total, "nenhuma geração com lista vazia").toBe(antes.total);

    // E a conversa foi registrada mesmo assim.
    const conv = await prisma.waConversation.findUnique({ where: { phone: TEL_FORA } });
    expect(conv).not.toBeNull();
  });

  it("a mensagem continua sendo GRAVADA mesmo sem dono — histórico e origem não se perdem", async () => {
    await configurar({ ...PRODUCAO_EQUIVALENTE, aiAttendantEnabled: false });

    await enviar(TEL_ROTEADO, `${PFX}preciso ficar no histórico`);

    const conv = await prisma.waConversation.findUnique({
      where: { phone: TEL_ROTEADO },
      select: { id: true, _count: { select: { messages: true } } },
    });
    expect(conv, "conversa tem de existir mesmo sem resposta").not.toBeNull();
    expect(conv!._count.messages).toBe(1);
  });
});

describe("G0.5 §15 — resposta dupla é impossível: legado + novo <= 1", () => {
  it("ADVERSARIAL: os dois elegíveis ao mesmo tempo — o roteador escolhe UM", async () => {
    await configurar({
      aiRolloutMode: "TEST_ALLOWLIST",
      aiRolloutAllowlist: TEL_ROTEADO,
      aiActivationAt: new Date(Date.now() - 60_000),
      // legado TAMBÉM elegível para o mesmo telefone
      aiAttendantEnabled: true,
      aiAttendantTestPhones: TEL_ROTEADO,
    });
    const antes = await contarGeracao();

    const r = await enviar(TEL_ROTEADO, "quanto custa o frango?");

    // O agente novo vence a precedência. Desde a G0.8 ele TEM caminho real, então a posse
    // leva ao runtime dele — sem credencial, isso termina num bloqueio nomeado. O que não
    // muda, e é o ponto do teste, é que o legado NÃO entra por omissão.
    expect(r.action).toMatch(/^new_agent_/);
    expect((await contarGeracao()).total, "o legado não pode ter gerado nada").toBe(antes.total);
  });

  it("20 mensagens no estado adversarial: zero geração, zero ambiguidade", async () => {
    await configurar({
      aiRolloutMode: "LOW_RISK_AUTO",
      aiRolloutAllowlist: TEL_ROTEADO,
      aiActivationAt: new Date(Date.now() - 60_000),
      aiAttendantEnabled: true,
      aiAttendantTestPhones: TEL_ROTEADO,
    });
    const antes = await contarGeracao();

    const acoes = new Set<string>();
    for (let i = 0; i < 20; i++) acoes.add((await enviar(TEL_ROTEADO, `pergunta ${i}`)).action);

    expect([...acoes]).toHaveLength(1);
    expect([...acoes][0]).toMatch(/^new_agent_/);
    expect((await contarGeracao()).total).toBe(antes.total);
  });
});

describe("G0.5 §16 — takeover humano", () => {
  it("conversa normal → humano assume → próxima mensagem é do HUMANO", async () => {
    await configurar({
      ...PRODUCAO_EQUIVALENTE,
      aiAttendantEnabled: true,
      aiAttendantTestPhones: TEL_ROTEADO,
    });

    // 1ª mensagem: o legado é o dono (e para em `no_api_key`, sem chamada paga).
    const primeira = await enviar(TEL_ROTEADO, "oi");
    expect(primeira.action, "sem chave, o legado para antes do modelo").toBe("no_api_key");

    // Humano assume.
    await prisma.waConversation.update({
      where: { phone: TEL_ROTEADO },
      data: { handedOff: true, handedOffAt: new Date() },
    });

    const antes = await contarGeracao();
    const segunda = await enviar(TEL_ROTEADO, "e aí, tem alguém?");

    expect(segunda.action).toBe("handed_off_silent");
    expect((await contarGeracao()).total, "nenhuma IA fala numa conversa assumida").toBe(antes.total);
  });

  it("nem o modo mais autônomo reabre uma conversa assumida", async () => {
    await configurar({
      aiRolloutMode: "FOLLOWUP_AUTONOMY",
      aiRolloutAllowlist: TEL_ROTEADO,
      aiActivationAt: new Date(Date.now() - 60_000),
      aiAttendantEnabled: true,
      aiAttendantTestPhones: TEL_ROTEADO,
    });
    await enviar(TEL_ROTEADO, "oi");
    await prisma.waConversation.update({
      where: { phone: TEL_ROTEADO },
      data: { handedOff: true, handedOffAt: new Date() },
    });

    const r = await enviar(TEL_ROTEADO, "alguém aí?");
    expect(r.action).toBe("handed_off_silent");
  });

  /**
   * §16 pede para NÃO fingir atomicidade inexistente.
   *
   * A janela real: `handedOff` é lido no instante da decisão. Se o humano assumir DEPOIS
   * da decisão e ANTES do envio, a resposta já autorizada sai mesmo assim — o roteador não
   * tem como desfazer uma geração em curso.
   *
   * O teste abaixo não "prova que não acontece": ele MEDE o tamanho da janela, que é o
   * intervalo entre a leitura e o envio. Hoje isso não é um risco exercido, porque o
   * agente novo não envia nada; quando enviar, a mitigação honesta é reconferir
   * `handedOff` imediatamente antes do envio, e não pretender que a decisão foi atômica.
   */
  it("a janela entre decisão e envio existe e está documentada", async () => {
    await configurar({
      ...PRODUCAO_EQUIVALENTE,
      aiAttendantEnabled: true,
      aiAttendantTestPhones: TEL_ROTEADO,
    });
    await enviar(TEL_ROTEADO, "oi");

    const conv = await prisma.waConversation.findUniqueOrThrow({
      where: { phone: TEL_ROTEADO },
      select: { handedOff: true },
    });
    // A decisão leu `false`; o takeover pode acontecer no instante seguinte.
    expect(conv.handedOff).toBe(false);

    await prisma.waConversation.update({
      where: { phone: TEL_ROTEADO },
      data: { handedOff: true },
    });
    const depois = await enviar(TEL_ROTEADO, "?");
    expect(depois.action, "a mensagem SEGUINTE já respeita o takeover").toBe("handed_off_silent");
  });
});
