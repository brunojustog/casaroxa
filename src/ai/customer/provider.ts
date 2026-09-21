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
  usage: { inputTokens: number; outputTokens: number } | null;
  latencyMs: number;
};

export type EntradaDoModelo = {
  system: string;
  /** Histórico já recortado — nunca a conversa inteira. */
  mensagens: { role: "user" | "assistant"; content: string }[];
  /** Resultados de tool do turno atual, para o modelo continuar. */
  resultadosDeTool: { callId: string; output: string }[];
  tools: unknown[];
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

  async responder(entrada: EntradaDoModelo): Promise<RespostaDoModelo> {
    const chave = process.env.OPENAI_API_KEY;
    if (!chave) {
      throw new FalhaDoProvedor("OUTRA", "OPENAI_API_KEY ausente");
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
    for (const r of entrada.resultadosDeTool) {
      input.push({ type: "function_call_output", call_id: r.callId, output: r.output });
    }

    const t0 = Date.now();
    try {
      const r = await client.responses.create({
        model: modeloPrimario(),
        instructions: entrada.system,
        input: input as never,
        tools: entrada.tools as never,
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
        model: r.model ?? modeloPrimario(),
        usage: r.usage
          ? { inputTokens: r.usage.input_tokens ?? 0, outputTokens: r.usage.output_tokens ?? 0 }
          : null,
        latencyMs: Date.now() - t0,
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
