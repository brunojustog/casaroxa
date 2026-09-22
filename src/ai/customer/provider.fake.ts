import {
  FalhaDoProvedor,
  type EntradaDoModelo,
  type ProvedorDoAgente,
  type RespostaDoModelo,
} from "./provider";

/**
 * Provedor falso para provar o runtime sem chave e sem gastar token.
 *
 * Ele deixa o teste ROTEIRIZAR o modelo, inclusive mal comportado: inventar preço, citar
 * produto oculto, pedir tool de admin, repetir a mesma chamada, estourar limite, cair. É
 * o único jeito de provar que o guardião pega o comportamento ruim — com o modelo real
 * não dá para exigir que ele erre sob demanda.
 */

export type Passo =
  | { tipo: "tools"; chamadas: { name: string; args: unknown }[] }
  | { tipo: "texto"; texto: string }
  | { tipo: "falha"; classe: "TIMEOUT" | "RATE_LIMIT" | "SERVER" | "MALFORMED" | "OUTRA" };

export class ProvedorFake implements ProvedorDoAgente {
  readonly nome = "fake";
  /** Tudo que o runtime pediu — para o teste inspecionar. */
  readonly chamadasRecebidas: EntradaDoModelo[] = [];
  private i = 0;

  constructor(private readonly roteiro: Passo[]) {}

  async responder(entrada: EntradaDoModelo): Promise<RespostaDoModelo> {
    this.chamadasRecebidas.push(entrada);
    const passo = this.roteiro[Math.min(this.i, this.roteiro.length - 1)];
    this.i++;

    if (!passo) return this.texto("");

    if (passo.tipo === "falha") {
      throw new FalhaDoProvedor(passo.classe, `falha roteirizada: ${passo.classe}`);
    }
    if (passo.tipo === "tools") {
      return {
        text: "",
        toolCalls: passo.chamadas.map((c, n) => ({
          callId: `call_${this.i}_${n}`,
          name: c.name,
          argumentsJson: JSON.stringify(c.args),
        })),
        responseId: `resp_${this.i}`,
        model: "fake-model",
        usage: { inputTokens: 100, outputTokens: 20, reasoningTokens: 0 },
        latencyMs: 1,
        itens: [],
      };
    }
    return this.texto(passo.texto);
  }

  private texto(t: string): RespostaDoModelo {
    return {
      text: t,
      toolCalls: [],
      responseId: `resp_${this.i}`,
      model: "fake-model",
      usage: { inputTokens: 100, outputTokens: 20, reasoningTokens: 0 },
      latencyMs: 1,
      itens: [],
    };
  }

  /** Quantas vezes o runtime foi ao "modelo". Zero prova que o gate barrou antes. */
  get vezesChamado(): number {
    return this.chamadasRecebidas.length;
  }
}
