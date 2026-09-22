import { describe, it, expect, vi } from "vitest";
import { responderCliente } from "@/ai/customer/agent";
import type { EntradaDoModelo, ProvedorDoAgente, RespostaDoModelo } from "@/ai/customer/provider";
import type { ContextoDaTool } from "@/ai/customer/registry";

/**
 * §16 · regressão do protocolo da Responses API.
 *
 * Esta fixture existe por uma falha concreta: 27 testes com provedor falso passavam, e o
 * agente não completava UM turno real. O provedor falso imitava o FORMATO da resposta,
 * não o PROTOCOLO — não devolvia o item de `reasoning`, então nunca exercitava a regra
 * que a API impõe:
 *
 *   só function_call_output ...... 400 "No tool call found for function call output"
 *   só o function_call ........... 400 "provided without its required 'reasoning' item"
 *
 * Aqui o provedor devolve a forma REAL (reasoning + function_call, sanitizados, sem
 * conteúdo de cliente nenhum) e o teste prova que o loop devolve esses itens na próxima
 * rodada. Se alguém remover o eco, isto quebra — antes de custar uma chamada paga.
 */

vi.mock("@/lib/prisma", () => ({
  prisma: {
    product: { findMany: async () => [], findFirst: async () => null },
    combo: { findMany: async () => [], findFirst: async () => null },
    settings: { findUnique: async () => null },
  },
}));

const ctx: ContextoDaTool = {
  conversationId: "p", customerId: null, telefone: "5514900000000", agora: new Date(),
};

/** Forma real de um output da familia gpt-5, sanitizada. */
const ITEM_REASONING = {
  id: "rs_SANITIZADO_0001",
  type: "reasoning",
  summary: [],
};
const ITEM_FUNCTION_CALL = {
  id: "fc_SANITIZADO_0001",
  type: "function_call",
  call_id: "call_SANITIZADO_0001",
  name: "cx_search_products",
  arguments: '{"query":"frango"}',
};

class ProvedorComProtocoloReal implements ProvedorDoAgente {
  readonly nome = "protocolo";
  readonly recebidas: EntradaDoModelo[] = [];
  private i = 0;

  async responder(entrada: EntradaDoModelo): Promise<RespostaDoModelo> {
    this.recebidas.push(entrada);
    this.i++;

    if (this.i === 1) {
      return {
        text: "",
        toolCalls: [{
          callId: String(ITEM_FUNCTION_CALL.call_id),
          name: String(ITEM_FUNCTION_CALL.name),
          argumentsJson: String(ITEM_FUNCTION_CALL.arguments),
        }],
        responseId: "resp_1",
        model: "gpt-5-mini",
        usage: { inputTokens: 900, outputTokens: 120, reasoningTokens: 96 },
        latencyMs: 1,
        // A resposta real carrega os DOIS itens, nesta ordem.
        itens: [ITEM_REASONING, ITEM_FUNCTION_CALL],
      };
    }

    return {
      text: "No momento não encontrei esse item no cardápio.",
      toolCalls: [],
      responseId: "resp_2",
      model: "gpt-5-mini",
      usage: { inputTokens: 1100, outputTokens: 40, reasoningTokens: 0 },
      latencyMs: 1,
      itens: [],
    };
  }
}

describe("o loop preserva o que a Responses API exige", () => {
  it("a segunda chamada recebe reasoning E function_call, nesta ordem", async () => {
    const p = new ProvedorComProtocoloReal();
    await responderCliente({
      provedor: p, historico: [], mensagem: "quanto custa o frango?", ctx,
      elegivel: true, motivoDaElegibilidade: "teste", entregueAHumano: false,
    });

    expect(p.recebidas).toHaveLength(2);
    const tipos = (p.recebidas[1].itensAnteriores ?? []).map((i) => (i as { type: string }).type);
    expect(tipos).toEqual(["reasoning", "function_call"]);
  });

  it("a primeira chamada NÃO manda itens anteriores — não há o que ecoar", async () => {
    const p = new ProvedorComProtocoloReal();
    await responderCliente({
      provedor: p, historico: [], mensagem: "oi", ctx,
      elegivel: true, motivoDaElegibilidade: "teste", entregueAHumano: false,
    });
    expect(p.recebidas[0].itensAnteriores ?? []).toHaveLength(0);
  });

  it("o call_id do function_call casa com o do resultado enviado", async () => {
    const p = new ProvedorComProtocoloReal();
    await responderCliente({
      provedor: p, historico: [], mensagem: "quanto custa o frango?", ctx,
      elegivel: true, motivoDaElegibilidade: "teste", entregueAHumano: false,
    });

    const fc = (p.recebidas[1].itensAnteriores ?? []).find(
      (i) => (i as { type: string }).type === "function_call",
    ) as { call_id: string };
    const resultados = p.recebidas[1].resultadosDeTool;

    expect(resultados).toHaveLength(1);
    expect(resultados[0].callId).toBe(fc.call_id);
  });

  it("o item de reasoning nao e descartado — foi o que quebrou o loop real", async () => {
    const p = new ProvedorComProtocoloReal();
    await responderCliente({
      provedor: p, historico: [], mensagem: "quanto custa o frango?", ctx,
      elegivel: true, motivoDaElegibilidade: "teste", entregueAHumano: false,
    });
    const temReasoning = (p.recebidas[1].itensAnteriores ?? []).some(
      (i) => (i as { type: string }).type === "reasoning",
    );
    expect(temReasoning).toBe(true);
  });

  it("a fixture nao contem conteudo de cliente real", () => {
    const bruto = JSON.stringify([ITEM_REASONING, ITEM_FUNCTION_CALL]);
    expect(bruto).toContain("SANITIZADO");
    expect(bruto).not.toMatch(/\b55\d{10,11}\b/); // nenhum telefone
    expect(bruto).not.toMatch(/sk-/); // nenhuma credencial
  });
});
