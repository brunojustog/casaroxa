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
 * Réplica EXATA do gate do atendente legado (`attendant.service.ts`), incluindo o
 * defeito AI-SAFE-001.
 *
 * Isso é deliberado e vale explicar, porque parece errado à primeira vista: a lista de
 * teste VAZIA libera todo mundo, e comparar telefone com `endsWith` solto é frouxo. As
 * duas coisas são falhas conhecidas e documentadas em `docs/ai-service/SECURITY.md`.
 *
 * Corrigi-las aqui seria mudar o comportamento de produção de carona num roteador que
 * deveria ser neutro — e mudança de alcance do atendente precisa de GO próprio, não de
 * um efeito colateral de refatoração. O agente NOVO não herda nada disso: ele passa por
 * `decidir`, que é fail-closed por construção.
 *
 * O valor do roteador aqui é tornar o defeito VISÍVEL e TESTÁVEL num só lugar, em vez de
 * escondido no meio de um serviço de 400 linhas.
 */
function legadoResponderia(e: EntradaDeRoteamento): true | "stored_disabled" | "stored_not_in_test" {
  if (!e.legado.habilitado) return "stored_disabled";

  const bruto = typeof e.legado.telefonesDeTeste === "string" ? e.legado.telefonesDeTeste : "";
  const telefonesDeTeste = bruto
    .split(/[,;\s]+/)
    .map((p) => p.replace(/\D/g, ""))
    .filter((p) => p.length >= 10);

  const telefone = e.telefone.replace(/\D/g, "");

  // AI-SAFE-001 PRESERVADO: lista vazia => a condição inteira é falsa => responde a todos.
  if (
    telefonesDeTeste.length > 0 &&
    !telefonesDeTeste.some((p) => telefone.endsWith(p) || p.endsWith(telefone))
  ) {
    return "stored_not_in_test";
  }
  return true;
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

  // 3. Legado, com o gate dele preservado ao pé da letra.
  const legado = legadoResponderia(e);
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
