/**
 * Registro de tools do AGENTE DE CLIENTE.
 *
 * Existe separado por um motivo concreto (AI-SAFE-004): o sistema já tem 33 tools de IA
 * em `src/server/ai/tools.ts` e `tools.write.ts` — mas são tools de ADMIN, do chat interno
 * do Bruno. Elas expõem custo, CMV, lista de clientes, `update_product_price`,
 * `cancel_sale`, `register_stock_movement`, `draw_raffle`.
 *
 * Nenhuma delas pode ser alcançável por um cliente conversando no WhatsApp, mesmo que ele
 * peça pelo nome exato da tool. A separação é por REGISTRO, não por instrução de prompt:
 * o agente de cliente só enxerga o que está aqui dentro, e `tests/security` prova que a
 * interseção entre os dois registros é vazia.
 *
 * Convenção de nome: tools de cliente usam o prefixo `cx_`. As de admin não usam prefixo.
 * Isso torna um vazamento visível a olho nu numa revisão de diff.
 */
import type { ZodType } from "zod";

export type NivelDeRisco = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type AgentTool<I = unknown, O = unknown> = {
  /** Sempre prefixado `cx_`. Validado em `registrarTools`. */
  name: string;
  /** O que o modelo lê para decidir usar. */
  description: string;
  input: ZodType<I>;
  output: ZodType<O>;
  readOnly: boolean;
  risco: NivelDeRisco;
  /**
   * Quem é a autoridade do fato que esta tool devolve. Documenta a cadeia de
   * proveniência exigida pela auditoria — "por que a IA falou R$ 54,90?".
   */
  autoridade: string;
  /** Write que exige confirmação explícita do cliente antes de executar. */
  exigeConfirmacao?: boolean;
  executar: (input: I, ctx: ContextoDaTool) => Promise<O>;
};

/**
 * Tipo apagado para o registro. Um registro de tools e heterogeneo por natureza — cada
 * tool tem input/output proprios —, entao o elemento precisa de um tipo que aceite
 * qualquer par. `never` nao serve: torna toda atribuicao impossivel.
 */
export type QualquerAgentTool = AgentTool<any, any>;

export type ContextoDaTool = {
  conversationId: string;
  /** Só preenchido quando a identidade do cliente está comprovada. */
  customerId: string | null;
  telefone: string;
  agora: Date;
};

const PREFIXO = "cx_";

/**
 * Monta o registro e falha cedo — no boot, não em produção com cliente esperando.
 * Um nome sem prefixo, duplicado, ou um write marcado `readOnly` derruba o build.
 */
export function registrarTools(tools: QualquerAgentTool[]): Map<string, QualquerAgentTool> {
  const mapa = new Map<string, QualquerAgentTool>();
  for (const t of tools) {
    if (!t.name.startsWith(PREFIXO)) {
      throw new Error(`[cx-registry] tool "${t.name}" sem o prefixo ${PREFIXO} — recusada.`);
    }
    if (mapa.has(t.name)) {
      throw new Error(`[cx-registry] tool "${t.name}" registrada duas vezes.`);
    }
    if (!t.readOnly && t.risco === "LOW") {
      throw new Error(`[cx-registry] tool "${t.name}" escreve e se declara LOW — recusada.`);
    }
    mapa.set(t.name, t);
  }
  return mapa;
}

/**
 * Tools do agente de cliente. Vazio por enquanto: a primeira tranche (read-only sobre
 * `getPublicMenu`) entra na Fase C. O registro já existe para que a fronteira e o teste
 * de interseção existam ANTES de qualquer tool ser escrita — é mais fácil manter uma
 * fronteira que nasceu vazia do que separar depois.
 */
export const CUSTOMER_AGENT_TOOLS: QualquerAgentTool[] = [];

export const CUSTOMER_TOOLS_BY_NAME = registrarTools(CUSTOMER_AGENT_TOOLS);

export function nomesDasToolsDeCliente(): string[] {
  return [...CUSTOMER_TOOLS_BY_NAME.keys()];
}
