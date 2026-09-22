/**
 * Respostas de contingência. Determinísticas, uma por disposição.
 *
 * O texto anterior era único para tudo e dizia:
 *
 *     "Não consegui confirmar essa informação no sistema agora.
 *      Posso chamar alguém da equipe pra te ajudar?"
 *
 * Duas coisas erradas nele. A segunda frase oferece um handoff que **não existe** —
 * nenhuma tool chama ninguém —, então a pergunta cria uma expectativa que ninguém vai
 * cumprir. E a primeira serve igual para "bloqueei porque você citou um preço que não
 * confirmei" e para "estourei o orçamento de ferramentas", que são problemas diferentes.
 *
 * Regras que todo texto daqui respeita:
 *
 *   - não repete a afirmação bloqueada
 *   - não inventa fato
 *   - não afirma nem promete que um humano foi avisado
 *   - não oferece ação que o sistema não executa
 *
 * A última é a que mais custa lembrar: enquanto não houver tool de handoff, "vou chamar
 * alguém" e "posso chamar alguém" são ambas promessas vazias. A saída honesta é dizer de
 * quem é a confirmação, sem dizer que alguém já foi acionado.
 *
 * `fallback.test.ts` prova que cada um destes textos passa pelo próprio guardião com
 * evidência vazia. Uma contingência que o guardião bloquearia seria um laço.
 */

export const FALLBACK_POR_DISPOSICAO = {
  /** Guardião barrou o candidato. O cliente merece saber que a resposta não saiu. */
  BLOQUEADO:
    "Não consigo confirmar isso por aqui. Essa parte precisa ser confirmada pela equipe da Casa Roxa.",

  /**
   * O turno não se resolveu sozinho (orçamento de ferramentas, ambiguidade).
   * Não diz que alguém foi avisado, porque ninguém foi.
   */
  HANDOFF:
    "Não consegui resolver isso por aqui. Essa parte precisa ser confirmada pela equipe da Casa Roxa.",
} as const;

/**
 * `NAO_ELEGIVEL` não tem texto de propósito: rollout desligado ou mensagem de backlog
 * significa que a IA não deveria ter falado. Responder "não posso te atender" seria
 * justamente falar.
 */
export function fallbackDe(disposicao: "BLOQUEADO" | "HANDOFF"): string {
  return FALLBACK_POR_DISPOSICAO[disposicao];
}
