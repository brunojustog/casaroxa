/**
 * Camada estreita sobre o modelo.
 *
 * Existe por UM motivo: poder provar o runtime inteiro sem chave e sem gastar token. Não
 * é abstração para "suportar vários provedores" — só existe OpenAI neste runtime, e
 * inventar pluralidade que ninguém pediu só adiciona indireção.
 *
 * A chave nunca passa por aqui como dado: é lida do ambiente no momento da chamada, nunca
 * guardada em campo, nunca logada, nunca devolvida.
 */

import { lerCredencialOpenAI } from "./secret";

export type ChamadaDeTool = {
  callId: string;
  name: string;
  /** JSON cru vindo do modelo — ainda não validado. */
  argumentsJson: string;
};

export type RespostaDoModelo = {
  /** Texto candidato. Vazio quando o modelo só pediu tools. */
  text: string;
  toolCalls: ChamadaDeTool[];
  responseId: string | null;
  model: string;
  usage: { inputTokens: number; outputTokens: number; reasoningTokens: number } | null;
  latencyMs: number;
  /** Itens crus desta resposta, para ecoar na próxima rodada do mesmo turno. */
  itens: unknown[];
};

export type EntradaDoModelo = {
  system: string;
  /** Histórico já recortado — nunca a conversa inteira. */
  mensagens: { role: "user" | "assistant"; content: string }[];
  /** Resultados de tool do turno atual, para o modelo continuar. */
  resultadosDeTool: { callId: string; output: string }[];
  tools: unknown[];
  /**
   * Itens de saída das rodadas anteriores DESTE turno, ecoados de volta.
   *
   * A família gpt-5 raciocina, e a Responses API recusa um `function_call_output` cujo
   * `function_call` não venha acompanhado do seu item de `reasoning`:
   *
   *   só o output ......... 400 "No tool call found for function call output"
   *   só o function_call .. 400 "provided without its required 'reasoning' item"
   *
   * Descoberto na primeira chamada real — o provedor falso nunca pegaria isto, porque ele
   * não fala o protocolo, só imita o formato.
   */
  itensAnteriores?: unknown[];
};

export interface ProvedorDoAgente {
  readonly nome: string;
  responder(entrada: EntradaDoModelo): Promise<RespostaDoModelo>;
}

export class FalhaDoProvedor extends Error {
  constructor(
    public readonly classe: "TIMEOUT" | "RATE_LIMIT" | "SERVER" | "MALFORMED" | "OUTRA",
    mensagem: string,
  ) {
    super(mensagem);
    this.name = "FalhaDoProvedor";
  }
}

// --------------------------------------------------------------- OpenAI (Responses API)

/** Um lugar só para o id do modelo — nada de espalhar string pelo código. */
export function modeloPrimario(): string {
  return process.env.OPENAI_PRIMARY_MODEL ?? "gpt-5";
}

export const TIMEOUT_MS = 20_000;
export const MAX_RETRIES = 1;

export class ProvedorOpenAI implements ProvedorDoAgente {
  readonly nome = "openai";

  /** Modelo desta instancia. Permite o eval comparar candidatos sem mexer no ambiente. */
  constructor(private readonly modelo: string = modeloPrimario()) {}

  async responder(entrada: EntradaDoModelo): Promise<RespostaDoModelo> {
    // Passa pelo adaptador de secret, nao por process.env direto: e ele que conhece a
    // precedencia arquivo -> ambiente e o TTL de rotacao.
    const chave = lerCredencialOpenAI();
    if (!chave) {
      throw new FalhaDoProvedor("OUTRA", "credencial da OpenAI ausente");
    }

    const { default: OpenAI } = await import("openai");
    // Timeout e retries EXPLÍCITOS. O default do SDK é conhecido, mas deixar implícito
    // aqui multiplicaria com os retries do worker e do webhook — e três camadas de retry
    // silencioso viram tempestade em cima do provedor.
    const client = new OpenAI({ apiKey: chave, timeout: TIMEOUT_MS, maxRetries: MAX_RETRIES });

    const input: Record<string, unknown>[] = entrada.mensagens.map((m) => ({
      role: m.role,
      content: m.content,
    }));
    // Ecoa reasoning + function_call antes dos resultados, na ordem original.
    for (const item of entrada.itensAnteriores ?? []) input.push(item as Record<string, unknown>);
    for (const r of entrada.resultadosDeTool) {
      input.push({ type: "function_call_output", call_id: r.callId, output: r.output });
    }

    const t0 = Date.now();
    try {
      const r = await client.responses.create({
        model: this.modelo,
        instructions: entrada.system,
        input: input as never,
        tools: entrada.tools as never,
        // Não deixar a conversa do cliente retida no provedor. O encadeamento é feito
        // ecoando os itens (acima), então não dependemos de estado do lado deles —
        // e mensagem de cliente da Casa Roxa não fica guardada fora daqui.
        store: false,
      });

      const toolCalls: ChamadaDeTool[] = [];
      let text = "";
      for (const item of (r.output ?? []) as unknown as Record<string, unknown>[]) {
        if (item.type === "function_call") {
          toolCalls.push({
            callId: String(item.call_id ?? item.id ?? ""),
            name: String(item.name ?? ""),
            argumentsJson: String(item.arguments ?? "{}"),
          });
        }
      }
      if (typeof r.output_text === "string") text = r.output_text;

      return {
        text,
        toolCalls,
        responseId: r.id ?? null,
        model: r.model ?? this.modelo,
        usage: r.usage
          ? {
              inputTokens: r.usage.input_tokens ?? 0,
              outputTokens: r.usage.output_tokens ?? 0,
              reasoningTokens: r.usage.output_tokens_details?.reasoning_tokens ?? 0,
            }
          : null,
        latencyMs: Date.now() - t0,
        itens: (r.output ?? []) as unknown[],
      };
    } catch (e) {
      throw classificar(e);
    }
  }
}

/**
 * Traduz a falha do SDK para uma classe que o runtime saiba tratar. Falha de provedor
 * nunca pode virar resposta de negócio — quem decide o fallback é o chamador.
 */
function classificar(e: unknown): FalhaDoProvedor {
  const qualquer = e as { status?: number; name?: string; message?: string };
  const msg = qualquer?.message ?? String(e);
  if (qualquer?.name === "APIConnectionTimeoutError" || /timeout/i.test(msg)) {
    return new FalhaDoProvedor("TIMEOUT", msg);
  }
  if (qualquer?.status === 429) return new FalhaDoProvedor("RATE_LIMIT", msg);
  if (typeof qualquer?.status === "number" && qualquer.status >= 500) {
    return new FalhaDoProvedor("SERVER", msg);
  }
  return new FalhaDoProvedor("OUTRA", msg);
}
