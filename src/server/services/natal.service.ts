import { prisma } from "@/lib/prisma";
import { fimDoDiaSP, inicioDoDiaSP } from "@/domain/dia-sao-paulo";
import {
  MARCA_CARDAPIO_NATAL,
  janelaDeNatal,
  temporadaDeNatal,
  type EncomendaDeNatal,
  type ItemDeEncomenda,
} from "@/domain/natal";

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
