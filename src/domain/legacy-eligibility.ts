/**
 * AI-SAFE-001 — autoridade canônica da elegibilidade do atendente legado.
 *
 * O defeito que este módulo fecha, em produção desde que o atendente existe:
 *
 *     if (testPhones.length > 0 && !testPhones.some(...)) return;
 *
 * Lista de teste VAZIA faz a condição inteira virar falsa, não há `return`, e a IA
 * responde TODO MUNDO. Ou seja: o gesto mais natural para desligar o modo teste —
 * apagar os números do campo — era exatamente o gesto que liberava a IA para a base
 * inteira de clientes. Alcance inferido de tamanho de array, com o sinal invertido.
 *
 * A regra correta, autorizada pelo Bruno na G0.6:
 *
 *     habilitado + lista vazia  →  NINGUÉM
 *
 * POR QUE ISTO É UM MÓDULO PRÓPRIO, e não uma linha dentro do roteador:
 *
 *   Fechar a falha dentro de `decidirDono` funcionaria hoje, porque hoje o roteador é o
 *   único caller. Mas "é o único caller" é um fato sobre o presente, não uma garantia — e
 *   uma vulnerabilidade conhecida não deve depender de ninguém escrever um segundo caller
 *   distraído. Quem quiser saber se o legado pode responder pergunta AQUI.
 *
 * O QUE **NÃO** MUDA (§4: "preservar matching controlado de telefone já estabelecido"):
 *
 *   A comparação de telefone continua sendo a mesma (`endsWith` nos dois sentidos, sobre
 *   dígitos). Ela é frouxa — "9999" casaria com qualquer número terminado em 9999 — e isso
 *   segue registrado como fraqueza conhecida. Mas é o casamento que o telefone de teste do
 *   Bruno usa hoje em produção, e trocá-lo de carona nesta correção arriscaria justamente
 *   o caso que precisa continuar funcionando. Endurecer o casamento é outro GO.
 */

export type ElegibilidadeLegado =
  /** Pode responder. */
  | "ELEGIVEL"
  /** `aiAttendantEnabled = false`. */
  | "DESLIGADO"
  /** Habilitado, mas sem nenhum telefone válido na lista — AI-SAFE-001 fechado. */
  | "LISTA_VAZIA"
  /** Habilitado, lista válida, telefone não está nela. */
  | "FORA_DA_LISTA";

export type EntradaDeElegibilidade = {
  habilitado: boolean;
  /** `Settings.aiAttendantTestPhones` — cru, de qualquer tipo. */
  telefonesDeTeste: unknown;
  telefone: string;
};

/**
 * Entradas inválidas são DESCARTADAS, nunca viram curinga.
 *
 * Lista malformada ("abc", ";;;", "123") não tem nenhum número válido, então cai em
 * `LISTA_VAZIA` — e com a regra nova isso é ninguém, não todos.
 */
export function lerTelefonesDeTeste(bruto: unknown): string[] {
  if (typeof bruto !== "string") return [];
  return bruto
    .split(/[,;\s]+/)
    .map((p) => p.replace(/\D/g, ""))
    .filter((p) => p.length >= 10);
}

export function elegibilidadeDoLegado(e: EntradaDeElegibilidade): ElegibilidadeLegado {
  if (!e.habilitado) return "DESLIGADO";

  const lista = lerTelefonesDeTeste(e.telefonesDeTeste);

  // AI-SAFE-001 FECHADO. Era aqui que a lista vazia liberava todo mundo.
  if (lista.length === 0) return "LISTA_VAZIA";

  const telefone = e.telefone.replace(/\D/g, "");
  if (!telefone) return "FORA_DA_LISTA";

  const casa = lista.some((p) => telefone.endsWith(p) || p.endsWith(telefone));
  return casa ? "ELEGIVEL" : "FORA_DA_LISTA";
}

/** Atalho booleano para quem só quer a resposta. */
export function legadoPodeResponder(e: EntradaDeElegibilidade): boolean {
  return elegibilidadeDoLegado(e) === "ELEGIVEL";
}
