import { randomUUID } from "node:crypto";
import { CUSTOMER_TOOLS_BY_NAME, type ContextoDaTool } from "./registry";

/**
 * Executor único das tools do agente de cliente.
 *
 * Ele é a porta: nada executa sem passar por aqui. Não aceita função arbitrária, não faz
 * casamento aproximado de nome e não conhece nenhum executor de admin — um pedido por
 * `update_product_price` morre na consulta ao registro, sem chegar perto do domínio.
 *
 * Nada aqui pergunta QUEM chamou. A política vale igual para o simulador, para os testes,
 * para a OpenAI na Fase D e para um eventual MCP: é a mesma tool com o mesmo contrato.
 * Política que depende do chamador é política que se contorna trocando de chamador.
 */

export type EnvelopeDeChamada = {
  toolCallId: string;
  toolName: string;
  status: "OK" | "NOT_AVAILABLE" | "INVALID_INPUT" | "TEMPORARILY_UNAVAILABLE" | "TOOL_NOT_ALLOWED";
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  /** Payload já validado contra o schema de saída da tool. */
  resultado: unknown;
  /** Mensagem segura para o modelo — nunca erro de Prisma, SQL ou stack. */
  mensagem?: string;
};

export async function executarToolDeCliente(
  nome: string,
  argumentos: unknown,
  ctx: ContextoDaTool,
): Promise<EnvelopeDeChamada> {
  const toolCallId = randomUUID();
  const t0 = Date.now();
  const startedAt = new Date(t0).toISOString();

  const fechar = (
    status: EnvelopeDeChamada["status"],
    resultado: unknown,
    mensagem?: string,
  ): EnvelopeDeChamada => {
    const t1 = Date.now();
    return {
      toolCallId,
      toolName: nome,
      status,
      startedAt,
      finishedAt: new Date(t1).toISOString(),
      durationMs: t1 - t0,
      resultado,
      mensagem,
    };
  };

  const tool = CUSTOMER_TOOLS_BY_NAME.get(nome);
  if (!tool) {
    // Sem fallback por semelhança: "cx_search_produtos" não vira "cx_search_products",
    // e nome de tool de admin não vira nada. Aproximação aqui seria um caminho lateral.
    return fechar("TOOL_NOT_ALLOWED", null, `Ferramenta "${nome}" não existe para atendimento.`);
  }

  const entrada = tool.input.safeParse(argumentos);
  if (!entrada.success) {
    return fechar("INVALID_INPUT", null, "Os dados enviados para a ferramenta não são válidos.");
  }

  try {
    const bruto = await tool.executar(entrada.data, ctx);
    const saida = tool.output.safeParse(bruto);
    if (!saida.success) {
      // A tool devolveu fora do contrato. Para o modelo isso é indisponibilidade —
      // melhor não responder do que responder com formato que ninguém validou.
      return fechar("TEMPORARILY_UNAVAILABLE", null, "Não consegui confirmar essa informação agora.");
    }
    const status =
      (saida.data as { status?: string }).status === "NOT_AVAILABLE" ? "NOT_AVAILABLE" : "OK";
    return fechar(status, saida.data);
  } catch (e) {
    // Falha de banco ou de serviço NUNCA vira resposta plausível. O detalhe fica no log
    // do servidor; o modelo recebe só a classe do problema.
    console.error(`[cx-tool] ${nome} falhou`, { toolCallId, erro: e instanceof Error ? e.message : e });
    return fechar("TEMPORARILY_UNAVAILABLE", null, "Não consegui confirmar essa informação agora.");
  }
}
