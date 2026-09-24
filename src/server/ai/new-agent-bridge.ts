/**
 * Ponte entre o webhook do WhatsApp e o agente novo (`src/ai/customer`).
 *
 * Este arquivo é o ÚNICO ponto de produção que alcança o agente novo, e existe separado do
 * atendente legado de propósito: a fronteira entre os dois runtimes tem de ser legível num
 * arquivo, não deduzida de um `if` no meio de 400 linhas.
 *
 * TRÊS REGRAS QUE ESTE MÓDULO CARREGA:
 *
 *  1. SÓ É CHAMADO COM POSSE. Quem decide é `decidirDonoDaResposta`, antes, uma vez. Aqui
 *     não há reavaliação de elegibilidade — reavaliar seria o segundo `if` independente
 *     que a G0.5 existiu para eliminar.
 *
 *  2. FALHA NÃO CAI NO LEGADO. Se o provedor não responder — inclusive por credencial
 *     ausente, que é o estado normal de produção hoje — o turno termina em silêncio
 *     NOMEADO. Cair no legado depois de o agente novo ter a posse produziria duas
 *     representações do mesmo turno, que é exatamente o defeito que o roteador impede.
 *
 *  3. O SEGREDO SÓ É TOCADO AQUI DENTRO, DEPOIS DA POSSE. O import do agente é dinâmico e
 *     a credencial é lida dentro de `ProvedorOpenAI.responder()`. Subir a aplicação, e até
 *     receber mensagem, nunca exige `OPENAI_API_KEY`.
 */
import { prisma } from "@/lib/prisma";
import { sendText } from "@/server/services/whatsapp.service";

const HISTORICO_LIMITE = 24;

export type ResultadoDaPonte = { action: string; reply?: string };

export async function atenderComAgenteNovo(args: {
  conversationId: string;
  telefone: string;
  customerId: string | null;
  mensagem: string;
  motivoDaPosse: string;
}): Promise<ResultadoDaPonte> {
  // Import DINÂMICO: o agente e o SDK só entram em memória quando alguém de fato tem a
  // posse. Em produção com rollout OFF isto nunca executa, e o custo de boot é zero.
  const [{ responderCliente }, { ProvedorOpenAI }] = await Promise.all([
    import("@/ai/customer/agent"),
    import("@/ai/customer/provider"),
  ]);

  const historicoBruto = await prisma.waMessage.findMany({
    where: { conversationId: args.conversationId, role: { in: ["USER", "ASSISTANT"] } },
    orderBy: { createdAt: "desc" },
    take: HISTORICO_LIMITE,
    select: { role: true, content: true },
  });
  const historico = historicoBruto
    .reverse()
    .map((m) => ({ role: m.role === "USER" ? ("user" as const) : ("assistant" as const), content: m.content }));
  // A mensagem atual já foi gravada antes da decisão de posse; ela entra como `mensagem`,
  // não duplicada no histórico.
  if (historico.length && historico[historico.length - 1].content === args.mensagem) historico.pop();

  let r: Awaited<ReturnType<typeof responderCliente>>;
  try {
    r = await responderCliente({
      provedor: new ProvedorOpenAI(),
      historico,
      mensagem: args.mensagem,
      ctx: {
        conversationId: args.conversationId,
        customerId: args.customerId,
        telefone: args.telefone,
        agora: new Date(),
      },
      // A elegibilidade foi decidida pelo roteador. Passar `true` aqui não é confiança
      // cega: é o contrato de que a decisão acontece num lugar só.
      elegivel: true,
      motivoDaElegibilidade: args.motivoDaPosse,
      entregueAHumano: false,
    });
  } catch (e) {
    // Credencial ausente cai aqui (`FalhaDoProvedor`). É o caminho esperado em produção
    // enquanto o segredo não existir — e não é erro de infraestrutura, é o desenho.
    console.error("[agente-novo] falha no turno:", e instanceof Error ? e.message : e);
    return { action: "new_agent_provider_unavailable" };
  }

  if (r.usage) {
    await prisma.aiUsageLog.create({
      data: {
        conversationId: `wa:${args.conversationId}`,
        model: r.provider?.model ?? "desconhecido",
        inputTokens: r.usage.inputTokens,
        outputTokens: r.usage.outputTokens,
        cacheCreateTokens: 0,
        cacheReadTokens: 0,
        // Custo por turno do agente novo ainda não tem tabela de preço própria aqui; o
        // eval mede isso. Registrar 0 é melhor que registrar um número inventado.
        estimatedCostUsd: "0",
      },
    });
  }

  if (r.disposicao !== "RESPONDER" || !r.texto) {
    return { action: `new_agent_${r.disposicao.toLowerCase()}` };
  }

  await prisma.waMessage.create({
    data: { conversationId: args.conversationId, role: "ASSISTANT", content: r.texto },
  });
  await sendText({
    phone: args.telefone,
    message: r.texto,
    event: "MANUAL",
    customerId: args.customerId,
    bypassToggles: true,
  });
  return { action: "new_agent_replied", reply: r.texto };
}
