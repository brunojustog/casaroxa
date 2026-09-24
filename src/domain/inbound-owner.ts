/**
 * Quem responde esta mensagem — decisão determinística, ANTES de qualquer chamada paga.
 *
 * Hoje existem três candidatos a falar com o cliente no WhatsApp e NENHUM lugar onde
 * isso é decidido de uma vez: o humano (conversa assumida), o atendente legado
 * (`attendant.service`) e o agente novo (`src/ai/customer`, inerte). Enquanto o agente
 * novo não tem caminho de import em produção, a ausência de roteador não machuca — no dia
 * do wiring, ela vira duas respostas para a mesma mensagem.
 *
 * Este módulo existe para que esse dia seja uma decisão revisada e não um efeito colateral.
 *
 * INVARIANTE CENTRAL: `dono` é quem PODE ENTREGAR, e é exatamente um. Não há estado em que
 * dois caminhos entreguem, nem estado sem resposta definida — `NONE` é um dono legítimo.
 *
 * Domínio puro: sem Prisma, sem I/O, sem relógio implícito. O serviço lê Settings e a
 * conversa, e chama `decidirDonoDaResposta`.
 */
import { decidir, lerAllowlist, type Decisao } from "./ai-rollout";
import { elegibilidadeDoLegado } from "./legacy-eligibility";

export type DonoDaResposta = "HUMAN" | "NEW_AGENT" | "LEGACY" | "NONE";

export type EntradaDeRoteamento = {
  telefone: string;
  /** Quando a mensagem DO CLIENTE chegou — não "agora" (AI-SAFE-003). */
  mensagemEm: Date;
  /** `WaConversation.handedOff` — conversa assumida por humano. */
  conversaEntregueAHumano: boolean;
  rollout: { modo: unknown; allowlist: unknown; ativadoEm: Date | null };
  legado: { habilitado: boolean; telefonesDeTeste: unknown };
};

/**
 * Rótulo observável da decisão. São EXATAMENTE os `action` que o atendente já devolvia,
 * para que registrar o roteador não mude o que aparece em `WaWebhookEvent` nem no log.
 */
export type CodigoDeRoteamento =
  | "handed_off_silent"
  | "new_agent_owner"
  | "legacy_owner"
  | "stored_disabled"
  | "stored_not_in_test"
  /**
   * Habilitado, mas a lista de teste está vazia. ESTADO NOVO da G0.6: antes isto liberava
   * todo mundo (AI-SAFE-001). Tem rótulo próprio de propósito — se um dia aparecer no log
   * de produção, quem lê precisa saber que foi a regra nova agindo, não o atendente caindo.
   */
  | "stored_empty_test_list"
  /** Não deu para ler Settings — ninguém responde. Não existia antes: estado novo, nomeado. */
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
 * A elegibilidade do legado NÃO é decidida aqui.
 *
 * Na G0.5 este arquivo carregava uma réplica do gate, com o fail-open do AI-SAFE-001
 * preservado de propósito. Na G0.6 o Bruno autorizou fechar a falha, e ela foi fechada na
 * autoridade canônica (`src/domain/legacy-eligibility.ts`) — não aqui.
 *
 * A diferença importa: corrigir dentro do roteador dependeria de o roteador continuar
 * sendo o único caller para sempre. Corrigir na autoridade fecha para qualquer caller,
 * inclusive os que ainda não existem.
 */
function donoDoLegado(e: EntradaDeRoteamento): true | CodigoDeRoteamento {
  switch (
    elegibilidadeDoLegado({
      habilitado: e.legado.habilitado,
      telefonesDeTeste: e.legado.telefonesDeTeste,
      telefone: e.telefone,
    })
  ) {
    case "ELEGIVEL":
      return true;
    case "DESLIGADO":
      return "stored_disabled";
    case "LISTA_VAZIA":
      return "stored_empty_test_list";
    case "FORA_DA_LISTA":
      return "stored_not_in_test";
  }
}

/**
 * Precedência: HUMAN > NEW_AGENT > LEGACY > NONE.
 *
 * SOBRE SHADOW — decisão de desenho que NÃO estava no GO e muda o resultado:
 *
 *   `decidir` devolve, no modo SHADOW, `gerar: true, entregar: false`. Se SHADOW tomasse
 *   a posse da conversa, ligar o modo sombra CALARIA o atendente legado — ou seja, o modo
 *   feito para observar sem risco viraria, sozinho, uma queda silenciosa do atendimento.
 *
 *   Por isso sombra é ortogonal: em SHADOW o agente novo gera para avaliação e a posse da
 *   ENTREGA continua com quem já entregava. O invariante "exatamente um entregador" fica
 *   intacto, e ligar SHADOW não muda uma linha do que o cliente recebe.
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

  // 3. Legado, consultando a autoridade canônica (AI-SAFE-001 fechado lá).
  const legado = donoDoLegado(e);
  if (legado === true) {
    return { dono: "LEGACY", sombra, codigo: "legacy_owner", motivo: "atendente legado" };
  }

  // 4. Ninguém. Estado legítimo e nomeado — a mensagem continua sendo GRAVADA, o que não
  //    passa por aqui: este módulo decide resposta, nunca persistência.
  return { dono: "NONE", sombra, codigo: legado, motivo: `sem dono — ${d.motivo}` };
}

/** Todos os donos possíveis — usado pelo teste de exclusividade mútua. */
export const DONOS: readonly DonoDaResposta[] = ["HUMAN", "NEW_AGENT", "LEGACY", "NONE"];

export { lerAllowlist };
