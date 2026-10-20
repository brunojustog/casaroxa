/**
 * Executa uma ação do servidor sem deixar que uma falha derrube a tela inteira.
 *
 * INCIDENTE DE 04/10: depois de um deploy, o tablet da cozinha ficou com a página carregada
 * da versão anterior. Os botões que gravam no servidor carregam um identificador próprio de
 * cada versão; o antigo deixou de existir, e a chamada passou a falhar ANTES de chegar ao
 * nosso código. Sem ninguém segurando esse erro, o React derrubou a página e a cozinheira
 * viu "Application error" no meio do serviço, com o pedido parado.
 *
 * O que muda aqui: a falha vira uma mensagem, não uma tela branca. E quando ela é desse tipo
 * — versão velha falando com servidor novo — a página se recarrega sozinha, que é a única
 * coisa que de fato resolve. Recarregar é seguro: este painel é leitura, não há rascunho
 * para perder.
 *
 * O texto do erro vem do Next e pode mudar de versão para versão, então a detecção é por
 * pedaços estáveis e, no pior caso, degrada para "mensagem em vez de tela branca" — que já
 * é melhor do que era.
 */

type Resultado = { ok: true; data?: unknown } | { ok: false; error: string };

const SINAIS_DE_VERSAO_VELHA = [
  "failed to find server action",
  "server action",
  "deployment",
];

export function ehVersaoVelha(e: unknown): boolean {
  const texto = (e instanceof Error ? e.message : String(e)).toLowerCase();
  return SINAIS_DE_VERSAO_VELHA.some((s) => texto.includes(s));
}

/**
 * Sem genérico de propósito: as ações do painel devolvem tipos de `data` diferentes, e
 * quem chama aqui só olha `ok` e `error`. Tentar preservar o `data` exato obrigaria o
 * chamador a amarrar os dois ramos num tipo só, sem ganho nenhum.
 */
export async function executar(acao: () => Promise<Resultado>): Promise<Resultado> {
  try {
    return await acao();
  } catch (e) {
    if (ehVersaoVelha(e)) {
      if (typeof window !== "undefined") window.location.reload();
      return { ok: false, error: "Atualizando a tela — toque de novo em seguida." };
    }
    console.error("[kds] ação falhou:", e);
    return {
      ok: false,
      error: "Não deu para registrar agora. Confira a internet e tente de novo.",
    };
  }
}
