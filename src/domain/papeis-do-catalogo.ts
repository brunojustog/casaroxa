/**
 * QUEM MEXE NO CATÁLOGO — produtos, combos e fichas técnicas.
 *
 * Decisão do Bruno em 22/10/2026: o operador passa a ver E editar o catálogo, igual ao
 * admin. Ele sabe o que isso implica — preço errado entra no ar sem ninguém revisar, e
 * custo/CMV ficam visíveis para quem está no balcão. Foi escolha informada, não omissão.
 *
 * Isto existe como UMA constante porque a mesma decisão aparecia em 17 lugares: cada ação
 * de escrita repetia `requireRole("ADMIN")`. Dezessete cópias da mesma regra é como uma
 * delas fica para trás na próxima mudança — e aí sobra o pior tipo de defeito, o botão que
 * aparece e o servidor nega. Agora mudar de ideia é uma linha, e há teste afirmando que
 * nenhuma ação de catálogo decide isso por conta própria.
 *
 * O QUE NÃO ENTRA AQUI, de propósito:
 *
 *   `/produtos/exigem-receita` — decide QUAIS produtos exigem ficha técnica. É política de
 *   gestão, não operação de balcão; o Bruno citou três telas e esta é uma quarta. Segue
 *   ADMIN no menu, na rota e na ação.
 *
 *   `/ingredientes` — mexer no custo de um ingrediente dispara a cascata de recálculo por
 *   todas as fichas, produtos e combos. Não foi pedido e não vai junto de carona.
 */

import type { UserRole } from "@prisma/client";

export const PAPEIS_DO_CATALOGO: Extract<UserRole, "ADMIN" | "OPERADOR">[] = [
  "ADMIN",
  "OPERADOR",
];

/** Telas de catálogo que o operador passa a abrir. Usada pelo menu e pela rota. */
export const TELAS_DO_CATALOGO = ["/produtos", "/combos", "/fichas-tecnicas"] as const;

/**
 * Exceções que vencem a liberação acima.
 *
 * A allowlist de rota é por PREFIXO: soltar `/produtos` solta junto tudo que vem embaixo.
 * Sem esta lista, `/produtos/exigem-receita` ficaria alcançável e a página — que segue
 * ADMIN — responderia com tela de erro em vez de barrar. Já vimos esse filme em 02/10 com
 * `/cozinha/receitas`.
 */
export const TELAS_DO_CATALOGO_SO_ADMIN = ["/produtos/exigem-receita"] as const;
