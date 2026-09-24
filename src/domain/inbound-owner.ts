/**
 * Quem responde esta mensagem — decisão determinística, ANTES de qualquer chamada paga.
 *
 * Nasceu com TRÊS candidatos (humano, atendente legado Anthropic, agente novo) e nenhum
 * lugar onde escolher entre eles. Na G0.8 o legado foi APOSENTADO junto com a Anthropic, e
 * sobraram dois donos possíveis mais o silêncio:
 *
 *     HUMAN      conversa assumida por gente
 *     NEW_AGENT  o agente OpenAI, quando o rollout autoriza
 *     NONE       ninguém — hoje, o estado normal
 *
 * O módulo continua existindo por um motivo que não mudou: no dia em que houver mais de um
 * candidato de novo, a escolha tem de ser uma decisão revisada, não um efeito colateral.
 *
 * INVARIANTE CENTRAL: `dono` é quem PODE ENTREGAR, e é exatamente um. Não há estado em que
 * dois caminhos entreguem, nem estado sem resposta definida — `NONE` é um dono legítimo.
 *
 * Domínio puro: sem Prisma, sem I/O, sem relógio implícito. O serviço lê Settings e a
 * conversa, e chama `decidirDonoDaResposta`.
 */
import { decidir, lerAllowlist, type Decisao } from "./ai-rollout";

export type DonoDaResposta = "HUMAN" | "NEW_AGENT" | "NONE";

export type EntradaDeRoteamento = {
  telefone: string;
  /** Quando a mensagem DO CLIENTE chegou — não "agora" (AI-SAFE-003). */
  mensagemEm: Date;
  /** `WaConversation.handedOff` — conversa assumida por humano. */
  conversaEntregueAHumano: boolean;
  rollout: { modo: unknown; allowlist: unknown; ativadoEm: Date | null };
};

/**
 * Rótulo observável da decisão. São EXATAMENTE os `action` que o atendente já devolvia,
 * para que registrar o roteador não mude o que aparece em `WaWebhookEvent` nem no log.
 */
export type CodigoDeRoteamento =
  | "handed_off_silent"
  | "new_agent_owner"
  /** Ninguem responde. Desde a G0.8 este e o estado normal: o legado foi APOSENTADO. */
  | "stored_no_owner"
  /** Nao deu para ler Settings — ninguem responde. */
  | "settings_unreadable";

export type Roteamento = {
  dono: DonoDaResposta;
  /**
   * O agente novo GERA sem entregar (modo SHADOW). Ortogonal a `dono` de propósito —
   * ver a nota sobre SHADOW abaixo.
   */
  sombra: boolean;
  codigo: CodigoDeRoteamento;
  /** Motivo legível — vai para auditoria. */
  motivo: string;
};


/**
 * Precedência: HUMAN > NEW_AGENT > NONE.
 *
 * SOBRE SHADOW — decisão de desenho que NÃO estava no GO e muda o resultado:
 *
 *   `decidir` devolve, no modo SHADOW, `gerar: true, entregar: false`. Sombra NUNCA é
 *   dono: ela gera para avaliação e não entrega. A regra nasceu para SHADOW não calar o
 *   atendente legado; com o legado aposentado ela continua valendo, agora para garantir
 *   que ligar o modo sombra não vire, sozinho, uma entrega ao cliente.
 *
 * Conversa assumida por humano não gera nem sombra: o texto não seria usado por ninguém,
 * custaria dinheiro e criaria candidato de IA pendurado numa conversa que é de uma pessoa.
 */
export function decidirDono(e: EntradaDeRoteamento): Roteamento {
  // 1. O humano sempre vence. Não há modo, allowlist ou marca d'água que reabra uma
  //    conversa assumida — quem assumiu está falando com o cliente AGORA.
  //
  //    DIFERENÇA DE RÓTULO, declarada de propósito: hoje o atendente avalia `handedOff`
  //    DEPOIS de `aiAttendantEnabled` e da lista de teste, então uma conversa assumida com
  //    o atendente desligado era registrada como `stored_disabled`. Aqui ela vira
  //    `handed_off_silent`. A RESPOSTA é a mesma nos dois casos — nenhuma — e o rótulo
  //    novo descreve melhor o que houve. É a única divergência do §8, e é de observação.
  if (e.conversaEntregueAHumano) {
    return {
      dono: "HUMAN",
      sombra: false,
      codigo: "handed_off_silent",
      motivo: "conversa assumida por humano",
    };
  }

  const d: Decisao = decidir({
    modo: e.rollout.modo,
    allowlist: e.rollout.allowlist,
    telefone: e.telefone,
    mensagemEm: e.mensagemEm,
    ativadoEm: e.rollout.ativadoEm,
  });

  // 2. Agente novo entrega só quando `decidir` autoriza as duas coisas. Fail-closed:
  //    qualquer dúvida em `decidir` já virou `gerar: false` lá dentro.
  if (d.gerar && d.entregar) {
    return {
      dono: "NEW_AGENT",
      sombra: false,
      codigo: "new_agent_owner",
      motivo: `agente novo — ${d.motivo}`,
    };
  }

  const sombra = d.gerar && !d.entregar;

  // 3. Ninguém. Desde a G0.8 este é o estado NORMAL, não uma exceção: o atendente legado
  //    foi aposentado e não existe mais um terceiro caminho para onde cair.
  //
  //    A mensagem continua sendo GRAVADA — isso não passa por aqui: este módulo decide
  //    resposta, nunca persistência.
  return { dono: "NONE", sombra, codigo: "stored_no_owner", motivo: `sem dono — ${d.motivo}` };
}

/** Todos os donos possíveis — usado pelo teste de exclusividade mútua. */
export const DONOS: readonly DonoDaResposta[] = ["HUMAN", "NEW_AGENT", "NONE"];

export { lerAllowlist };
