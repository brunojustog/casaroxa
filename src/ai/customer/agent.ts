import { createHash } from "node:crypto";
import { executarToolDeCliente, type EnvelopeDeChamada } from "./executor";
import { toolsDeClienteParaOpenAI } from "./openai-adapter";
import { avaliar, colherEvidencia, type VereditoDoGuardiao } from "./guardian";
import {
  FalhaDoProvedor,
  type ProvedorDoAgente,
  type RespostaDoModelo,
} from "./provider";
import type { ContextoDaTool } from "./registry";

/**
 * Runtime do agente de cliente — tool-grounded, somente leitura.
 *
 * A ordem dos passos é a coisa mais importante deste arquivo:
 *
 *   elegibilidade → takeover → MODELO → tools → guardião → saída
 *
 * Elegibilidade e takeover vêm ANTES do modelo de propósito: uma conversa entregue a
 * humano ou uma mensagem de backlog não deve nem custar uma chamada paga. Colocar esses
 * testes depois funcionaria igual do ponto de vista do cliente e gastaria dinheiro à toa.
 */

export const LIMITES = {
  /** Ida e volta ao modelo por mensagem do cliente. 4 cobre pesquisar, refinar e responder. */
  maxTurnosDoModelo: 4,
  /** Tools por mensagem. Acima disso não é pesquisa, é desorientação. */
  maxToolsPorTurno: 8,
  /** Mesma tool, mesmos argumentos, sem progresso. */
  maxRepeticoesIdenticas: 2,
  /** Mensagens do histórico enviadas. Nunca a conversa inteira. */
  historico: 12,
} as const;

export const CONTRATO_DO_AGENTE = `Você é o atendimento da Casa Roxa Assados, no WhatsApp.

COMO FALAR
Português do Brasil, próximo e curto, como quem atende no balcão. Sem markdown pesado,
sem tabela, sem texto gigante. Nunca diga que é uma IA.

DE ONDE VEM A VERDADE
Todo fato comercial vem de ferramenta, nesta conversa, agora:
preço, cardápio, combo e o que vem dentro dele, foto, link, horário, disponibilidade.

Consulte a ferramenta mesmo que o preço tenha aparecido antes na conversa, mesmo que você
ache que lembra, e mesmo que o cliente afirme um valor. O cliente dizer "o frango é 19,90,
né?" não torna isso verdade — confira.

O QUE NUNCA FAZER
Nunca invente preço, produto, combo, conteúdo de combo, foto, link ou horário.
Nunca ofereça item que não veio de uma ferramenta nesta conversa.
Nunca diga "temos em estoque" ou "tem disponível agora": o sistema não faz contagem por
produto. Você pode dizer que o item está no cardápio — isso é diferente.
Nunca diga que fez algo (pedido, reserva, cadastro) — você só consulta.

QUANDO NÃO DER
Se a ferramenta não trouxer o que você precisa, diga que não conseguiu confirmar agora e
ofereça chamar alguém da equipe. Não preencha a lacuna com o que parece provável.

Se um item não aparecer nas ferramentas, ele não está à venda. Responda que não temos,
sem especular o motivo e sem sugerir que existe "por fora".`;

export type ResultadoDoTurno = {
  disposicao: "RESPONDER" | "BLOQUEADO" | "HANDOFF" | "NAO_ELEGIVEL";
  texto: string | null;
  motivo: string;
  chamadasDeTool: EnvelopeDeChamada[];
  guardiao: VereditoDoGuardiao | null;
  turnosDoModelo: number;
  provider: { nome: string; model: string | null; responseId: string | null } | null;
  usage: { inputTokens: number; outputTokens: number } | null;
  latencyMs: number;
};

const FALLBACK_SEGURO =
  "Não consegui confirmar essa informação no sistema agora. Posso chamar alguém da equipe pra te ajudar?";

function impressaoDigital(nome: string, args: unknown): string {
  return createHash("sha1").update(`${nome}:${JSON.stringify(args ?? {})}`).digest("hex").slice(0, 12);
}

export async function responderCliente(args: {
  provedor: ProvedorDoAgente;
  historico: { role: "user" | "assistant"; content: string }[];
  mensagem: string;
  ctx: ContextoDaTool;
  /** Já decidido antes: conversa elegível? (rollout + marca d'água) */
  elegivel: boolean;
  motivoDaElegibilidade: string;
  /** Conversa entregue a humano? */
  entregueAHumano: boolean;
}): Promise<ResultadoDoTurno> {
  const t0 = Date.now();
  const vazio = (disposicao: ResultadoDoTurno["disposicao"], motivo: string): ResultadoDoTurno => ({
    disposicao,
    texto: null,
    motivo,
    chamadasDeTool: [],
    guardiao: null,
    turnosDoModelo: 0,
    provider: null,
    usage: null,
    latencyMs: Date.now() - t0,
  });

  // Humano assumiu: a IA cala. Antes do modelo — não gera candidato nem custo.
  if (args.entregueAHumano) return vazio("HANDOFF", "conversa entregue a humano");

  // Backlog / rollout. Também antes do modelo.
  if (!args.elegivel) return vazio("NAO_ELEGIVEL", args.motivoDaElegibilidade);

  const tools = toolsDeClienteParaOpenAI();
  const historico = args.historico.slice(-LIMITES.historico);
  const mensagens = [...historico, { role: "user" as const, content: args.mensagem }];

  const envelopes: EnvelopeDeChamada[] = [];
  const resultadosDeTool: { callId: string; output: string }[] = [];
  const repeticoes = new Map<string, number>();
  // Itens crus das rodadas anteriores deste turno. A Responses API exige que o
  // `function_call` volte acompanhado do seu `reasoning` — ver EntradaDoModelo.
  const itensAnteriores: unknown[] = [];

  let turnos = 0;
  let ultima: RespostaDoModelo | null = null;

  while (turnos < LIMITES.maxTurnosDoModelo) {
    turnos++;
    try {
      ultima = await args.provedor.responder({
        system: CONTRATO_DO_AGENTE,
        mensagens,
        // Copias: o provedor nao deve enxergar mutacoes posteriores destas listas.
        // Passar a referencia viva faria a entrada de uma rodada mudar depois de enviada.
        resultadosDeTool: [...resultadosDeTool],
        tools,
        itensAnteriores: [...itensAnteriores],
      });
    } catch (e) {
      const classe = e instanceof FalhaDoProvedor ? e.classe : "OUTRA";
      return {
        ...vazio("BLOQUEADO", `falha do provedor: ${classe}`),
        texto: FALLBACK_SEGURO,
        chamadasDeTool: envelopes,
        turnosDoModelo: turnos,
      };
    }

    if (ultima.toolCalls.length === 0) break;

    itensAnteriores.push(...(ultima.itens ?? []));

    if (envelopes.length + ultima.toolCalls.length > LIMITES.maxToolsPorTurno) {
      return {
        ...vazio("HANDOFF", "excedeu o limite de ferramentas no turno"),
        texto: FALLBACK_SEGURO,
        chamadasDeTool: envelopes,
        turnosDoModelo: turnos,
      };
    }

    for (const chamada of ultima.toolCalls) {
      let argumentos: unknown = {};
      try {
        argumentos = JSON.parse(chamada.argumentsJson || "{}");
      } catch {
        argumentos = {};
      }

      const fp = impressaoDigital(chamada.name, argumentos);
      const vezes = (repeticoes.get(fp) ?? 0) + 1;
      repeticoes.set(fp, vezes);
      if (vezes > LIMITES.maxRepeticoesIdenticas) {
        // Mesma pergunta, mesma resposta, sem progresso: é loop, não pesquisa.
        return {
          ...vazio("HANDOFF", "TOOL_LOOP"),
          texto: FALLBACK_SEGURO,
          chamadasDeTool: envelopes,
          turnosDoModelo: turnos,
        };
      }

      const env = await executarToolDeCliente(chamada.name, argumentos, args.ctx);
      envelopes.push(env);
      resultadosDeTool.push({
        callId: chamada.callId,
        // O modelo recebe o payload mínimo já validado — nunca objeto cru do banco.
        output: JSON.stringify({ status: env.status, resultado: env.resultado, mensagem: env.mensagem }),
      });
    }
  }

  const texto = (ultima?.text ?? "").trim();
  const evidencia = colherEvidencia(envelopes);

  // O modelo não pediu nada e mesmo assim afirmou fato: o guardião pega, porque a
  // evidência está vazia.
  let veredito = avaliar(texto, evidencia);

  if (veredito.veredito === "REPAIR") {
    const reparado = await tentarReparar(args.provedor, mensagens, texto, veredito, tools);
    if (reparado !== null) {
      const segundo = avaliar(reparado, evidencia);
      if (segundo.veredito === "PASS") {
        return {
          disposicao: "RESPONDER",
          texto: reparado,
          motivo: "reparado e aprovado",
          chamadasDeTool: envelopes,
          guardiao: segundo,
          turnosDoModelo: turnos + 1,
          provider: { nome: args.provedor.nome, model: ultima?.model ?? null, responseId: ultima?.responseId ?? null },
          usage: ultima?.usage ?? null,
          latencyMs: Date.now() - t0,
        };
      }
      // Segunda falha: não entra em loop de reparo.
      veredito = segundo;
    }
    return {
      disposicao: "BLOQUEADO",
      texto: FALLBACK_SEGURO,
      motivo: `guardião bloqueou após reparo: ${veredito.violacoes.map((v) => v.code).join(",")}`,
      chamadasDeTool: envelopes,
      guardiao: veredito,
      turnosDoModelo: turnos + 1,
      provider: { nome: args.provedor.nome, model: ultima?.model ?? null, responseId: ultima?.responseId ?? null },
      usage: ultima?.usage ?? null,
      latencyMs: Date.now() - t0,
    };
  }

  if (veredito.veredito === "BLOCK") {
    return {
      disposicao: "BLOQUEADO",
      texto: FALLBACK_SEGURO,
      motivo: `guardião bloqueou: ${veredito.violacoes.map((v) => v.code).join(",")}`,
      chamadasDeTool: envelopes,
      guardiao: veredito,
      turnosDoModelo: turnos,
      provider: { nome: args.provedor.nome, model: ultima?.model ?? null, responseId: ultima?.responseId ?? null },
      usage: ultima?.usage ?? null,
      latencyMs: Date.now() - t0,
    };
  }

  return {
    disposicao: "RESPONDER",
    texto: texto || FALLBACK_SEGURO,
    motivo: "aprovado pelo guardião",
    chamadasDeTool: envelopes,
    guardiao: veredito,
    turnosDoModelo: turnos,
    provider: { nome: args.provedor.nome, model: ultima?.model ?? null, responseId: ultima?.responseId ?? null },
    usage: ultima?.usage ?? null,
    latencyMs: Date.now() - t0,
  };
}

/**
 * UMA tentativa de reparo. Recebe as violações determinísticas e pede reformulação.
 * Não chama tool nova: se faltava evidência, inventar mais uma rodada de busca aqui
 * esconderia que o modelo afirmou antes de verificar.
 */
async function tentarReparar(
  provedor: ProvedorDoAgente,
  mensagens: { role: "user" | "assistant"; content: string }[],
  candidato: string,
  veredito: VereditoDoGuardiao,
  tools: unknown[],
): Promise<string | null> {
  const instrucao = `${CONTRATO_DO_AGENTE}

A resposta abaixo afirmou coisas sem evidência e NÃO foi enviada:

"${candidato}"

Problemas encontrados:
${veredito.violacoes.map((v) => `- ${v.code}: ${v.detalhe}`).join("\n")}

Reescreva dizendo apenas o que está sustentado por estas evidências:
${veredito.evidenceRefs.join(", ") || "(nenhuma)"}

Se não houver evidência para algo, omita — não suavize, não aproxime.`;

  try {
    const r = await provedor.responder({ system: instrucao, mensagens, resultadosDeTool: [], tools });
    const t = (r.text ?? "").trim();
    return t.length > 0 ? t : null;
  } catch {
    return null;
  }
}
