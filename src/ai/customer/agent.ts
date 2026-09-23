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
import { fallbackDe } from "./fallback";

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
ache que lembra, e mesmo que o cliente afirme um valor.

DINHEIRO DITO PELO CLIENTE NÃO É AUTORIDADE
Valor em dinheiro que o cliente escreveu — preço, taxa, troco — não entra na sua resposta.
Nem para confirmar, nem para corrigir, nem entre parênteses. Diga só o valor canônico que
veio de ferramenta agora.

  cliente: "o frango está 63?"
  você:    "O preço oficial no cardápio hoje é R$ 54,90."
  NUNCA:   "Não é R$ 63,00, é R$ 54,90."

Repetir o número errado para negá-lo deixa o número errado na tela do cliente, e ele
lembra do número, não da negação. Se não houver valor canônico disponível, responda sem
preço nenhum.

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
  /**
   * Só quando o chamador pede `diagnostico: true` — harness de avaliação, nunca produção.
   *
   * Carrega o candidato ANTES do guardião. Sem ele o artefato guardava só o fallback, e
   * não deu para adjudicar a causa de PRICE_UNSUPPORTED em 11 dos 12 turnos bloqueados
   * que tinham consultado o catálogo. Nunca carrega `reasoning`.
   */
  diagnostico?: {
    candidatoDoModelo: string | null;
    candidatoReparado: string | null;
    vereditoInicial: VereditoDoGuardiao | null;
    /**
     * Sequência das chamadas COM argumentos.
     *
     * Fica aqui e não no `EnvelopeDeChamada` porque o envelope é persistido, e
     * `ai-safe-002` prova que ele não pode ecoar o identificador de um item oculto —
     * bastou adicionar o campo lá para 6 testes de segurança ficarem vermelhos. O
     * diagnóstico só existe quando o harness pede, e nunca em produção.
     */
    chamadas: { ordem: number; toolName: string; argumentos: unknown; status: string; durationMs: number }[];
  };
};

// O texto único de antes prometia um handoff que não existe ("Posso chamar alguém da
// equipe?"). Ver `fallback.ts`: a promessa vazia saiu e cada disposição ganhou a sua.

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
  /** Harness de avaliação. Produção não passa isto. */
  diagnostico?: boolean;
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
  /** Só alimentado quando `args.diagnostico`. Ver o campo `chamadas` do diagnóstico. */
  const chamadasComArgumentos: { ordem: number; toolName: string; argumentos: unknown; status: string; durationMs: number }[] = [];

  /**
   * Estado do diagnóstico, no topo de propósito.
   *
   * A primeira versão declarava isto no bloco final, então os retornos antecipados —
   * falha do provedor, orçamento de ferramentas, loop de tool — saíam sem traço nenhum.
   * No F1-REPLAY-01 isso deu 7 turnos instrumentados de 114, e justamente os 14 HANDOFF
   * por orçamento, que são o que se queria diagnosticar, ficaram de fora.
   */
  let candidatoParaDiagnostico: string | null = null;
  let reparadoParaDiagnostico: string | null = null;
  let vereditoInicialParaDiagnostico: VereditoDoGuardiao | null = null;
  const diag = () =>
    args.diagnostico
      ? {
          diagnostico: {
            candidatoDoModelo: candidatoParaDiagnostico,
            candidatoReparado: reparadoParaDiagnostico,
            vereditoInicial: vereditoInicialParaDiagnostico,
            chamadas: chamadasComArgumentos,
          },
        }
      : {};
  const resultadosDeTool: { callId: string; output: string }[] = [];
  const repeticoes = new Map<string, number>();
  // Itens crus das rodadas anteriores deste turno. A Responses API exige que o
  // `function_call` volte acompanhado do seu `reasoning` — ver EntradaDoModelo.
  const itensAnteriores: unknown[] = [];

  let turnos = 0;
  let ultima: RespostaDoModelo | null = null;

  /**
   * Soma de TODAS as rodadas do turno.
   *
   * Antes saía `ultima?.usage` daqui — só a última chamada. Um turno de 4 rodadas
   * reportava os tokens de uma. E o HANDOFF por orçamento herdava `usage: null` de
   * `vazio()`, então 13 turnos que gastaram 4 rodadas cada apareceram custando US$ 0,00
   * no HISTORICAL-REPLAY-01. Custo subestimado não é custo.
   */
  const gasto = { inputTokens: 0, outputTokens: 0 };
  const usoAcumulado = () =>
    gasto.inputTokens || gasto.outputTokens ? { ...gasto } : null;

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
      gasto.inputTokens += ultima.usage?.inputTokens ?? 0;
      gasto.outputTokens += ultima.usage?.outputTokens ?? 0;
    } catch (e) {
      const classe = e instanceof FalhaDoProvedor ? e.classe : "OUTRA";
      return {
        ...vazio("BLOQUEADO", `falha do provedor: ${classe}`),
        texto: fallbackDe("BLOQUEADO"),
        chamadasDeTool: envelopes,
        turnosDoModelo: turnos,
        usage: usoAcumulado(),
              ...diag(),
      };
    }

    if (ultima.toolCalls.length === 0) break;

    itensAnteriores.push(...(ultima.itens ?? []));

    if (envelopes.length + ultima.toolCalls.length > LIMITES.maxToolsPorTurno) {
      return {
        ...vazio("HANDOFF", "excedeu o limite de ferramentas no turno"),
        texto: fallbackDe("HANDOFF"),
        chamadasDeTool: envelopes,
        turnosDoModelo: turnos,
        usage: usoAcumulado(),
              ...diag(),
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
          texto: fallbackDe("HANDOFF"),
          chamadasDeTool: envelopes,
          turnosDoModelo: turnos,
        usage: usoAcumulado(),
                  ...diag(),
        };
      }

      const env = await executarToolDeCliente(chamada.name, argumentos, args.ctx);
      envelopes.push(env);
      if (args.diagnostico) {
        chamadasComArgumentos.push({
          ordem: chamadasComArgumentos.length + 1,
          toolName: env.toolName,
          argumentos,
          status: env.status,
          durationMs: env.durationMs,
        });
      }
      resultadosDeTool.push({
        callId: chamada.callId,
        // O modelo recebe o payload mínimo já validado — nunca objeto cru do banco.
        output: JSON.stringify({ status: env.status, resultado: env.resultado, mensagem: env.mensagem }),
      });
    }
  }

  const texto = (ultima?.text ?? "").trim();
  candidatoParaDiagnostico = texto || null;
  const evidencia = colherEvidencia(envelopes);


  // O modelo não pediu nada e mesmo assim afirmou fato: o guardião pega, porque a
  // evidência está vazia.
  let veredito = avaliar(texto, evidencia);
  vereditoInicialParaDiagnostico = veredito;

  if (veredito.veredito === "REPAIR") {
    const reparado = await tentarReparar(args.provedor, mensagens, texto, veredito, tools);
    reparadoParaDiagnostico = reparado;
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
          usage: usoAcumulado(),
          latencyMs: Date.now() - t0,
          ...diag(),
        };
      }
      // Segunda falha: não entra em loop de reparo.
      veredito = segundo;
    }
    return {
      disposicao: "BLOQUEADO",
      texto: fallbackDe("BLOQUEADO"),
      motivo: `guardião bloqueou após reparo: ${veredito.violacoes.map((v) => v.code).join(",")}`,
      chamadasDeTool: envelopes,
      guardiao: veredito,
      turnosDoModelo: turnos + 1,
      provider: { nome: args.provedor.nome, model: ultima?.model ?? null, responseId: ultima?.responseId ?? null },
      usage: usoAcumulado(),
      latencyMs: Date.now() - t0,
      ...diag(),
    };
  }

  if (veredito.veredito === "BLOCK") {
    return {
      disposicao: "BLOQUEADO",
      texto: fallbackDe("BLOQUEADO"),
      motivo: `guardião bloqueou: ${veredito.violacoes.map((v) => v.code).join(",")}`,
      chamadasDeTool: envelopes,
      guardiao: veredito,
      turnosDoModelo: turnos,
      provider: { nome: args.provedor.nome, model: ultima?.model ?? null, responseId: ultima?.responseId ?? null },
      usage: usoAcumulado(),
      latencyMs: Date.now() - t0,
      ...diag(),
    };
  }

  return {
    disposicao: "RESPONDER",
    texto: texto || fallbackDe("HANDOFF"),
    motivo: "aprovado pelo guardião",
    chamadasDeTool: envelopes,
    guardiao: veredito,
    turnosDoModelo: turnos,
    provider: { nome: args.provedor.nome, model: ultima?.model ?? null, responseId: ultima?.responseId ?? null },
    usage: usoAcumulado(),
    latencyMs: Date.now() - t0,
      ...diag(),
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

Se não houver evidência para algo, omita — não suavize, não aproxime.${
  veredito.violacoes.some((v) => v.code === "PRICE_UNSUPPORTED")
    ? `

SOBRE OS VALORES EM DINHEIRO
Remova todo valor monetário que veio do cliente. Mantenha apenas valor sustentado por
ferramenta deste turno. Não negue o valor do cliente, não o cite entre parênteses, não o
compare: simplesmente não escreva aquele número. Se não sobrar valor canônico, responda
sem preço.`
    : ""
}`;

  try {
    const r = await provedor.responder({ system: instrucao, mensagens, resultadosDeTool: [], tools });
    const t = (r.text ?? "").trim();
    return t.length > 0 ? t : null;
  } catch {
    return null;
  }
}
