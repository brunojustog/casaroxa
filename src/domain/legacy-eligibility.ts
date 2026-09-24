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
 * G0.8-PRE §B — O CASAMENTO DE TELEFONE FOI ENDURECIDO.
 *
 * Até aqui a comparação era `endsWith` nos dois sentidos sobre dígitos crus. Isso é frouxo
 * de um jeito que importa num portão de alcance: um número curto na lista casava com
 * QUALQUER telefone terminado nele — "9999" pegaria a base inteira que termina em 9999.
 * Na G0.7 ficou registrado como dívida bloqueante (`PHONE-ELIGIBILITY-HARDENING`), porque
 * trocá-lo no meio do deploy inerte arriscaria o único caso que precisava continuar vivo.
 *
 * Agora ele usa a MESMA autoridade do rollout novo (`src/domain/ai-rollout.ts`):
 * `lerAllowlist` para interpretar a lista e `mesmoTelefone` para comparar — DDD + número
 * exatos, com a tolerância CONTROLADA do nono dígito (14 9 9663-2710 == 14 9663-2710) e
 * nada de sufixo arbitrário.
 *
 * Não há segundo algoritmo: a lista do legado e a allowlist do agente novo passam pelo
 * mesmo núcleo. Era essa duplicação que permitia as duas se comportarem diferente sem
 * ninguém notar.
 */

import { lerAllowlist, mesmoTelefone, normalizarTelefone } from "./ai-rollout";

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
  // Mesmo núcleo da allowlist do rollout: cada entrada vira DDD+número canônico ou é
  // descartada. Lista malformada não tem nenhuma entrada válida — e, desde a G0.6, isso
  // é NINGUÉM, não todos.
  return lerAllowlist(bruto);
}

export function elegibilidadeDoLegado(e: EntradaDeElegibilidade): ElegibilidadeLegado {
  if (!e.habilitado) return "DESLIGADO";

  const lista = lerTelefonesDeTeste(e.telefonesDeTeste);

  // AI-SAFE-001 FECHADO. Era aqui que a lista vazia liberava todo mundo.
  if (lista.length === 0) return "LISTA_VAZIA";

  const telefone = normalizarTelefone(e.telefone);
  if (telefone === null) return "FORA_DA_LISTA";

  // Comparação canônica: nunca `endsWith` solto.
  const casa = lista.some((p) => mesmoTelefone(p, telefone));
  return casa ? "ELEGIVEL" : "FORA_DA_LISTA";
}

/** Atalho booleano para quem só quer a resposta. */
export function legadoPodeResponder(e: EntradaDeElegibilidade): boolean {
  return elegibilidadeDoLegado(e) === "ELEGIVEL";
}
