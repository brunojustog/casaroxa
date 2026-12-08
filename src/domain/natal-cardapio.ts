/**
 * O PANFLETO DE NATAL, como ele está impresso e na rua.
 *
 * Este arquivo é a lista fechada do que a página pública de Natal oferece — decisão do
 * Bruno em 08/12: "só o que está no panfleto". O catálogo tem muito mais congelado, e
 * parte do que está no panfleto é item do ano todo; nenhum dos dois critérios sozinho
 * reproduz o papel que o cliente tem na mão.
 *
 * Aqui mora NOME e ORGANIZAÇÃO. Não mora preço nem medida: esses saem do catálogo, que
 * já foi acertado com os valores do panfleto. Dinheiro em dois lugares é dinheiro que
 * divergem — se o Bruno mudar um preço no sistema, a página acompanha.
 *
 * `produto` tem que casar EXATAMENTE com `Product.name`. Renomear produto no admin quebra
 * o vínculo, e é por isso que o serviço avisa em vez de esconder o item em silêncio.
 */

/** As duas datas-limite do panfleto. São DIFERENTES, e confundi-las custa produção. */
export type PrazoChave = "salgados" | "doces";

export type ItemDoPanfleto = {
  /** Nome exato em `Product.name`. */
  produto: string;
  /** Como o cliente lê, já dentro da seção (a seção não se repete no rótulo). */
  rotulo: string;
};

export type SecaoDoPanfleto = {
  chave: string;
  titulo: string;
  /** Linha curta de contexto, do próprio panfleto. */
  nota: string | null;
  prazo: PrazoChave;
  itens: readonly ItemDoPanfleto[];
};

export const CARDAPIO_DE_NATAL: readonly SecaoDoPanfleto[] = [
  {
    chave: "tortas-salgadas",
    titulo: "Tortas Salgadas Congeladas",
    nota: "Vendidas por quilo — você escolhe quantos quilos quer.",
    prazo: "salgados",
    itens: [
      { produto: "Torta de Frango com Requeijão (congelada)", rotulo: "Frango com requeijão" },
      { produto: "Torta de Frango com Palmito (congelada)", rotulo: "Frango com palmito" },
      { produto: "Torta de Frango com Milho (congelada)", rotulo: "Frango com milho" },
      { produto: "Torta de Presunto e Queijo (congelada)", rotulo: "Presunto e queijo" },
      { produto: "Torta de Calabresa com Requeijão (congelada)", rotulo: "Calabresa com requeijão" },
      { produto: "Torta de Calabresa com Mussarela (congelada)", rotulo: "Calabresa com mussarela" },
      { produto: "Torta de Palmito (congelada)", rotulo: "Palmito" },
      { produto: "Torta de Palmito com Milho (congelada)", rotulo: "Palmito com milho" },
    ],
  },
  {
    chave: "doces-travessa",
    titulo: "Doces na Travessa",
    nota: "Travessa de 1 kg.",
    prazo: "doces",
    itens: [
      { produto: "Pavê Ouro Branco (travessa 1 kg)", rotulo: "Pavê Ouro Branco" },
      { produto: "Banoffe (travessa 1 kg)", rotulo: "Banoffe" },
      { produto: "Uvanoffe (travessa 1 kg)", rotulo: "Uvanoffe" },
      { produto: "Bombom de Uva (travessa 1 kg)", rotulo: "Bombom de Uva" },
      { produto: "Torta Holandesa (travessa 1 kg)", rotulo: "Torta Holandesa" },
      { produto: "Mousse de Maracujá (travessa 1 kg)", rotulo: "Mousse de Maracujá" },
      { produto: "Mosaico de Gelatina (travessa 1 kg)", rotulo: "Mosaico de Gelatina" },
    ],
  },
  {
    chave: "tortas-pudim",
    titulo: "Tortas e Pudim",
    nota: null,
    prazo: "doces",
    itens: [
      { produto: "Torta de Limão", rotulo: "Torta de Limão" },
      { produto: "Torta de Maçã", rotulo: "Torta de Maçã" },
      { produto: "Pudim Grande", rotulo: "Pudim Grande" },
      { produto: "Pudim Pequeno", rotulo: "Pudim Pequeno" },
    ],
  },
  {
    chave: "frangos-desossados",
    titulo: "Frangos Desossados",
    nota: "Vendidos por quilo — você escolhe quantos quilos quer.",
    prazo: "salgados",
    itens: [
      { produto: "Frango Desossado Recheado com Farofa", rotulo: "Recheado com farofa" },
      { produto: "Frango Desossado Recheado com Presunto e Queijo", rotulo: "Recheado com presunto e queijo" },
      {
        produto: "Frango Desossado Recheado com Peito de Peru, Mussarela ou Provolone e Tomate Seco",
        rotulo: "Recheado com peito de peru, mussarela ou provolone e tomate seco",
      },
    ],
  },
  {
    chave: "rocamboles",
    titulo: "Rocamboles",
    nota: "Vendidos por quilo — você escolhe quantos quilos quer.",
    prazo: "salgados",
    itens: [
      { produto: "Rocambole de Carne Moída com Presunto e Queijo", rotulo: "Carne moída com presunto e queijo" },
      {
        produto: "Rocambole de Carne Moída com Peito de Peru, Mussarela ou Provolone e Tomate Seco",
        rotulo: "Carne moída com peito de peru, mussarela ou provolone e tomate seco",
      },
      { produto: "Rocambole de Carne Moída com Cenoura e Pimentão", rotulo: "Carne moída com cenoura e pimentão" },
      { produto: "Rocambole com Requeijão e Bacon", rotulo: "Com requeijão e bacon" },
    ],
  },
  {
    chave: "especial",
    titulo: "Especial da Casa",
    nota: "Vendida por quilo — você escolhe quantos quilos quer.",
    prazo: "salgados",
    itens: [{ produto: "Costela Assada por kg", rotulo: "Costela no bafo, no celofane" }],
  },
];

/** Todo nome de produto do panfleto, uma vez cada. */
export function produtosDoPanfleto(): string[] {
  return CARDAPIO_DE_NATAL.flatMap((s) => s.itens.map((i) => i.produto));
}

/** De que prazo é cada produto. Usado para barrar encomenda fora do prazo da família. */
export function prazoDoProduto(nome: string): PrazoChave | null {
  for (const secao of CARDAPIO_DE_NATAL) {
    if (secao.itens.some((i) => i.produto === nome)) return secao.prazo;
  }
  return null;
}
