/**
 * Produtos que um MONTADOR guiado resolve — fonte única (RC3-B §7/§18). PURO.
 *
 * Quem está nesta lista sai da vitrine à-la-carte (Cardápio e `/encomenda/assados`) e
 * passa a ser vendido pelo funil correspondente. O produto continua existindo: URL de
 * detalhe, sitemap e dados ficam intactos — só não disputa a vitrine.
 *
 * O que NÃO está aqui continua sendo vendido normalmente. É esse o mecanismo que separa
 * a Coxa de 2 un (à-la-carte) das de 4 e 6 un (combo).
 */

import { MARMITA_PRODUTOS } from "./monte-sua-marmita";
import { COXA_BUILDER_PRODUTOS } from "./monte-seu-combo";

/** Para onde mandar quem clica no CTA de um produto resolvido por montador. */
export type DestinoDeMontador = { href: string; rotulo: string };

const DESTINO_POR_PRODUTO: Record<string, DestinoDeMontador> = {
  ...Object.fromEntries(
    COXA_BUILDER_PRODUTOS.map((nome) => [
      nome,
      { href: "/encomenda/combos?combo=coxa", rotulo: "Montar combo" },
    ]),
  ),
};

/**
 * Todos os produtos resolvidos por montador — o que vai para `nomesDeMontador` do
 * merchandising. Inclui as marmitas (RC2) e a Coxa de combo (RC3-B).
 */
export const PRODUTOS_DE_MONTADOR: readonly string[] = [
  ...MARMITA_PRODUTOS,
  ...COXA_BUILDER_PRODUTOS,
];

/**
 * O CTA da página de detalhe deste produto deve levar ao montador?
 *
 * Só responde para quem tem destino declarado. As marmitas ficam de fora **de propósito**
 * nesta fase: elas já saíam da vitrine desde o RC2 e continuam com compra normal na página
 * de detalhe. Mudar isso alteraria comportamento que está no ar sem GO — fica registrado
 * como assimetria conhecida, não como esquecimento.
 */
export function destinoDeMontador(nome: string): DestinoDeMontador | null {
  return DESTINO_POR_PRODUTO[nome] ?? null;
}
