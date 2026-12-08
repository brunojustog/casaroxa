import { prisma } from "@/lib/prisma";
import { fimDoDiaSP, inicioDoDiaSP } from "@/domain/dia-sao-paulo";
import {
  MARCA_CARDAPIO_NATAL,
  diaLegivel,
  janelaDeNatal,
  prazosDeNatal,
  temporadaDeNatal,
  type EncomendaDeNatal,
  type ItemDeEncomenda,
} from "@/domain/natal";
import {
  CARDAPIO_DE_NATAL,
  produtosDoPanfleto,
  type PrazoChave,
} from "@/domain/natal-cardapio";

/**
 * Encomendas do Natal.
 *
 * Duas portas, de propósito — uma só deixaria buraco nos dois sentidos:
 *   • retirada DENTRO da janela de Natal (pega a costela comum encomendada pra ceia);
 *   • encomenda da temporada (de novembro em diante) que tem item do cardápio de Natal,
 *     em qualquer data de retirada (pega o pavê que o cliente pediu pra buscar no dia 12).
 *
 * Perder uma encomenda de Natal é exatamente o que este painel existe para evitar, então
 * o filtro erra para o lado de mostrar demais, nunca de esconder.
 */
export async function listarEncomendasDeNatal(ano: number): Promise<EncomendaDeNatal[]> {
  const { de, ate } = janelaDeNatal(ano);

  const encomendas = await prisma.orderRequest.findMany({
    where: {
      OR: [
        { requestedFor: { gte: inicioDoDiaSP(de), lte: fimDoDiaSP(ate) } },
        {
          // A segunda porta precisa do piso da temporada: um produto do cardápio de
          // Natal pode ser item do ano todo (o pudim é), e aí o histórico inteiro dele
          // voltaria aqui como encomenda de Natal.
          AND: [
            { createdAt: { gte: inicioDoDiaSP(temporadaDeNatal(ano)) } },
            { items: { some: { product: { notes: MARCA_CARDAPIO_NATAL } } } },
          ],
        },
      ],
    },
    orderBy: [{ requestedFor: "asc" }, { createdAt: "asc" }],
    include: {
      items: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: {
          product: { select: { name: true, portionLabel: true, notes: true } },
          combo: { select: { name: true } },
        },
      },
    },
  });

  return encomendas.map((e) => ({
    id: e.id,
    numero: e.number,
    cliente: e.customerName,
    telefone: e.customerPhone,
    pedidoEm: e.createdAt,
    retiradaEm: e.requestedFor,
    status: e.status,
    entrega: e.deliveryMode === "DELIVERY",
    itens: e.items.map<ItemDeEncomenda>((i) => ({
      nome: i.product?.name ?? i.combo?.name ?? "(item removido)",
      quantidade: i.quantity,
      precoUnitario: i.unitPriceSnapshot,
      // `portionLabel` é o que o cadastro usa para dizer que o preço é por quilo.
      porQuilo: (i.product?.portionLabel ?? "").trim().toLowerCase() === "por kg",
      deNatal: i.product?.notes === MARCA_CARDAPIO_NATAL,
    })),
  }));
}

/**
 * Os produtos do cardápio de Natal, para a tela de cadastro saber o que oferecer e para
 * o painel mostrar o que ainda não foi pedido nenhuma vez.
 */
export async function listarProdutosDeNatal() {
  return prisma.product.findMany({
    where: { notes: MARCA_CARDAPIO_NATAL, active: true },
    orderBy: [{ subcategory: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      subcategory: true,
      salePrice: true,
      portionLabel: true,
      showInMenu: true,
    },
  });
}

/* -------------------------------------------------------------------------- */
/* Cardápio público de Natal                                                  */
/* -------------------------------------------------------------------------- */

export type ItemPublicoDeNatal = {
  produtoId: string;
  rotulo: string;
  /** Nome completo do catálogo — o cliente vê no carrinho e na comanda. */
  nome: string;
  precoCentavos: number;
  porQuilo: boolean;
};

export type SecaoPublicaDeNatal = {
  chave: string;
  titulo: string;
  nota: string | null;
  prazo: PrazoChave;
  /** "15/12" — o prazo desta família, já legível. */
  prazoAte: string;
  itens: ItemPublicoDeNatal[];
};

/**
 * O panfleto resolvido contra o catálogo.
 *
 * O vínculo é por NOME (`Product.name`), que é o que o panfleto tem. Renomear um produto
 * no admin quebra o vínculo — por isso `faltando` sai junto: some da página do cliente,
 * mas aparece como aviso pro Bruno em vez de desaparecer calado.
 *
 * Preço e medida vêm do CATÁLOGO, nunca do panfleto em código: se o Bruno reajustar um
 * preço no sistema, a página acompanha no mesmo instante.
 */
export async function cardapioPublicoDeNatal(ano: number): Promise<{
  secoes: SecaoPublicaDeNatal[];
  faltando: string[];
}> {
  const nomes = produtosDoPanfleto();
  const produtos = await prisma.product.findMany({
    where: { name: { in: nomes }, active: true },
    select: { id: true, name: true, salePrice: true, portionLabel: true },
  });
  const porNome = new Map(produtos.map((p) => [p.name, p]));
  const faltando: string[] = [];

  const secoes = CARDAPIO_DE_NATAL.map((secao) => {
    const prazo = prazosDeNatal(ano).find((p) => p.chave === secao.prazo);
    const itens: ItemPublicoDeNatal[] = [];
    for (const item of secao.itens) {
      const p = porNome.get(item.produto);
      // Sem preço não se vende: oferecer item sem preço é convidar a encomenda que
      // ninguém sabe cobrar.
      if (!p || p.salePrice == null) {
        faltando.push(item.produto);
        continue;
      }
      itens.push({
        produtoId: p.id,
        rotulo: item.rotulo,
        nome: p.name,
        precoCentavos: Math.round(Number(p.salePrice) * 100),
        porQuilo: (p.portionLabel ?? "").trim().toLowerCase() === "por kg",
      });
    }
    return {
      chave: secao.chave,
      titulo: secao.titulo,
      nota: secao.nota,
      prazo: secao.prazo,
      prazoAte: diaLegivel(prazo!.ate),
      itens,
    };
  }).filter((s) => s.itens.length > 0);

  return { secoes, faltando };
}
