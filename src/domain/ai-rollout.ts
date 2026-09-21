/**
 * Elegibilidade de resposta da IA — quem pode receber, e quando.
 *
 * Este módulo existe por causa de dois defeitos reais encontrados no atendente legado
 * (ver docs/ai-service/SECURITY.md):
 *
 *  AI-SAFE-001 — o gate antigo é FAIL-OPEN:
 *      if (testPhones.length > 0 && !testPhones.some(...)) return;
 *    Lista vazia faz a condição inteira virar falsa, não há return, e a IA responde
 *    TODO MUNDO. "Limpar o campo pra desligar o teste" liga para todos.
 *
 *  AI-SAFE-003 — 1.640 mensagens de clientes estão represadas no banco com apenas 10
 *    respostas históricas. Ligar o agente não pode gerar resposta retroativa.
 *
 * Por isso aqui NÃO existe booleano de "ligado". Existe um MODO explícito, e toda
 * ambiguidade cai em OFF. Zero decisão de alcance é inferida de tamanho de array.
 *
 * Domínio puro: sem Prisma, sem I/O. A camada de serviço lê Settings e chama `decidir`.
 */

/** Modos de rollout, do mais fechado para o mais autônomo. */
export const MODOS = [
  "OFF",
  "TEST_ALLOWLIST",
  "SHADOW",
  "LOW_RISK_AUTO",
  "ORDER_ASSIST",
  "ORDER_AUTONOMY",
  "FOLLOWUP_AUTONOMY",
] as const;

export type ModoRollout = (typeof MODOS)[number];

/**
 * Qualquer coisa que não seja exatamente um modo conhecido vira OFF. Null, undefined,
 * string vazia, lixo, número, objeto, caixa trocada — tudo OFF. Nunca "na dúvida, envia".
 */
export function lerModo(bruto: unknown): ModoRollout {
  if (typeof bruto !== "string") return "OFF";
  const limpo = bruto.trim().toUpperCase();
  return (MODOS as readonly string[]).includes(limpo) ? (limpo as ModoRollout) : "OFF";
}

/** Só dígitos. */
function digitos(s: string): string {
  return s.replace(/\D/g, "");
}

/**
 * Telefone brasileiro normalizado para comparação: tira o DDI 55 quando presente,
 * deixando DDD + número (10 ou 11 dígitos).
 */
export function normalizarTelefone(bruto: string): string | null {
  let d = digitos(bruto);
  if (d.length > 11 && d.startsWith("55")) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return null;
  return d;
}

/**
 * Dois telefones são o mesmo se DDD e número batem, tolerando o nono dígito — "14 96632710"
 * e "14 996632710" são a mesma linha.
 *
 * Deliberadamente NÃO se usa `endsWith` solto (como o gate legado faz): "9999" casaria com
 * qualquer número terminado em 9999. Numa fronteira de segurança, comparação frouxa é falha.
 */
export function mesmoTelefone(a: string, b: string): boolean {
  const na = normalizarTelefone(a);
  const nb = normalizarTelefone(b);
  if (na === null || nb === null) return false;
  if (na === nb) return true;

  const [curto, longo] = na.length < nb.length ? [na, nb] : [nb, na];
  if (curto.length !== 10 || longo.length !== 11) return false;
  // longo = DDD + 9 + 8 dígitos · curto = DDD + os mesmos 8 dígitos
  return longo.slice(0, 2) === curto.slice(0, 2) && longo[2] === "9" && longo.slice(3) === curto.slice(2);
}

/** Entradas inválidas são descartadas, não viram curinga. */
export function lerAllowlist(bruto: unknown): string[] {
  if (typeof bruto !== "string") return [];
  return bruto
    .split(/[,;\s]+/)
    .map((p) => normalizarTelefone(p))
    .filter((p): p is string => p !== null);
}

export type Decisao = {
  /** Rodar o modelo e persistir a resposta. */
  gerar: boolean;
  /** Entregar a resposta ao cliente. SHADOW gera e não entrega. */
  entregar: boolean;
  /** Motivo legível — vai para auditoria e para o simulador. */
  motivo: string;
};

const NAO = (motivo: string): Decisao => ({ gerar: false, entregar: false, motivo });

export type Contexto = {
  modo: unknown;
  allowlist: unknown;
  telefone: string;
  /** Quando a mensagem do cliente chegou. */
  mensagemEm: Date;
  /**
   * Marca d'água de ativação. Só mensagem ESTRITAMENTE posterior é elegível.
   * `null` = nunca ativado → nada é elegível. Ausência de marca não libera o passado.
   */
  ativadoEm: Date | null;
};

/**
 * A única porta de decisão de alcance. Toda saída de mensagem da IA passa por aqui.
 *
 * A ordem importa: o modo é avaliado ANTES da allowlist, e a marca d'água ANTES de
 * qualquer permissão — uma mensagem histórica não é elegível nem no modo mais autônomo.
 */
export function decidir(ctx: Contexto): Decisao {
  const modo = lerModo(ctx.modo);
  if (modo === "OFF") return NAO("modo OFF (ou ausente/inválido)");

  // AI-SAFE-003: sem marca d'água, o passado inteiro seria elegível.
  if (ctx.ativadoEm === null) return NAO("sem marca d'água de ativação");
  if (ctx.mensagemEm.getTime() <= ctx.ativadoEm.getTime()) {
    return NAO("mensagem anterior à ativação (backlog histórico)");
  }

  // AI-SAFE-001: allowlist vazia é ZERO destinatários, nunca "todos".
  if (modo === "TEST_ALLOWLIST") {
    const lista = lerAllowlist(ctx.allowlist);
    if (lista.length === 0) return NAO("allowlist vazia — zero destinatários");
    if (!lista.some((p) => mesmoTelefone(p, ctx.telefone))) {
      return NAO("telefone fora da allowlist");
    }
    return { gerar: true, entregar: true, motivo: "allowlist: telefone autorizado" };
  }

  if (modo === "SHADOW") {
    return { gerar: true, entregar: false, motivo: "SHADOW — gera e não entrega" };
  }

  return { gerar: true, entregar: true, motivo: `modo ${modo}` };
}

/** O modo permite a capacidade pedida? Escada: cada modo contém os anteriores. */
export function permite(
  modoBruto: unknown,
  capacidade: "responder" | "rascunho" | "confirmar_pedido" | "followup",
): boolean {
  const modo = lerModo(modoBruto);
  const nivel = MODOS.indexOf(modo);
  const minimo: Record<typeof capacidade, ModoRollout> = {
    responder: "LOW_RISK_AUTO",
    rascunho: "ORDER_ASSIST",
    confirmar_pedido: "ORDER_AUTONOMY",
    followup: "FOLLOWUP_AUTONOMY",
  };
  return nivel >= MODOS.indexOf(minimo[capacidade]);
}
