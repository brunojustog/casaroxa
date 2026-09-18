/**
 * Para onde vai o botão "Encomendar" de um item público — PURO (sem React, sem Prisma).
 *
 * RC3-A.1 §6/§7. A regra é **casa comercial**, não status operacional:
 *
 *   `status = SOB_ENCOMENDA` diz *como* o item é produzido/comprado. NÃO diz onde ele
 *   mora comercialmente. Decidir destino só por status manda um queijo de Minas para o
 *   fluxo de assados — que é exatamente o que este módulo existe para impedir.
 *
 * O discriminador é o mesmo do merchandising do RC2: a categoria estrutural e o
 * `requiresKitchen`. Nunca o nome do produto.
 *
 * Os destinos possíveis são só os que já existem no sistema — nada foi inventado:
 *   `/encomenda/assados`  fluxo avançado da cozinha (carnes, assados, acompanhamentos)
 *   `/emporio/encomenda`  encomenda de Minas atrelada a uma viagem de compra
 *   `/emporio#…`          vitrine do Empório (pronta entrega)
 *   nenhum                quando não existe caminho honesto agora (ex.: Minas sem viagem)
 */

import { destinoDeMontador } from "./montadores";

/** Famílias que vivem no Empório mesmo sendo de prateleira (RC2). */
const ANCORA_NO_EMPORIO: Record<string, string> = {
  CONGELADOS: "/emporio#congelados",
  CASA_CHURRASCO: "/emporio#casa-churrasco",
};

export type DestinoPedidoPublico =
  | { tipo: "rota"; href: string; rotulo: string }
  /** Não há caminho agora — mostrar o fato, nunca um CTA morto. */
  | { tipo: "indisponivel"; aviso: string }
  /** O item NÃO é sob encomenda: quem manda é o fluxo normal de compra (carrinho). */
  | { tipo: "compra_normal" };

/**
 * Destino comercial de um item público — o CTA do card e da página de detalhe.
 *
 * Ordem das regras (RC3-B §13):
 *  1. o produto é resolvido por um MONTADOR → leva ao funil, não ao carrinho.
 *     Sem isso, a URL direta de um SKU de combo criaria uma segunda oferta comercial
 *     (compra avulsa) só porque a página técnica continua viva;
 *  2. é sob encomenda → regra de casa comercial (`destinoDeItemSobEncomenda`);
 *  3. o resto → compra normal.
 */
export function destinoComercialDoItem(
  item: { name: string; category: string; requiresKitchen: boolean; sobEncomenda: boolean },
  contexto: { viagemAberta: boolean } = { viagemAberta: false },
): DestinoPedidoPublico {
  const montador = destinoDeMontador(item.name);
  if (montador) return { tipo: "rota", href: montador.href, rotulo: montador.rotulo };
  return destinoDeItemSobEncomenda(item, contexto);
}

/**
 * Destino do CTA de um item **sob encomenda**.
 *
 * A precondição está no tipo, não num comentário (RC3-A.2 §15): a função recebe
 * `sobEncomenda` e devolve `compra_normal` para qualquer item de pronta entrega. Sem
 * isso, um queijo de Minas `ATIVO` — que está na prateleira e pode ser comprado agora —
 * apareceria como "abre quando a próxima viagem for marcada" só porque a categoria é
 * EMPORIO e não há viagem. A dependência de viagem vale para o universo que realmente
 * depende dela: o sob encomenda.
 */
export function destinoDeItemSobEncomenda(
  item: { category: string; requiresKitchen: boolean; sobEncomenda: boolean },
  contexto: { viagemAberta: boolean } = { viagemAberta: false },
): DestinoPedidoPublico {
  if (!item.sobEncomenda) return { tipo: "compra_normal" };
  const categoria = String(item.category);

  // Minas: só dá para encomendar quando existe viagem de compra aberta. Sem viagem,
  // o honesto é dizer isso — mandar o cliente para uma página que diz "não há viagem"
  // é um CTA morto com passo extra.
  if (categoria === "EMPORIO") {
    return contexto.viagemAberta
      ? { tipo: "rota", href: "/emporio/encomenda", rotulo: "Encomendar na próxima viagem" }
      : {
          tipo: "indisponivel",
          aviso: "Sob encomenda — abre quando a próxima viagem para Minas for marcada.",
        };
  }

  const ancora = ANCORA_NO_EMPORIO[categoria];
  if (ancora) return { tipo: "rota", href: ancora, rotulo: "Ver no Empório" };

  // Rede de segurança: qualquer item de prateleira que apareça numa família nova
  // pertence ao Empório, não ao fluxo de assados.
  if (!item.requiresKitchen) {
    return { tipo: "rota", href: "/emporio", rotulo: "Ver no Empório" };
  }

  return { tipo: "rota", href: "/encomenda/assados", rotulo: "Fazer encomenda" };
}

/**
 * O item entra na VITRINE do ponto parceiro?
 *
 * Regra histórica de exibição, provada contra o código anterior ao RC3-A: o catálogo do
 * modo PONTO era literalmente `catalog.filter((it) => it.category === "CONGELADOS")`.
 *
 * CORREÇÃO ao que o RC3-A.1 afirmou (RC3-A.2 §2): **o servidor TAMBÉM restringe** —
 * `order-request.service.ts` rejeita, para `pickupPoint && kind !== "EMPORIO"`, qualquer
 * combo e qualquer produto fora de `CONGELADOS`/`EMPORIO`. Ou seja, são duas regras
 * diferentes e ambas existem:
 *
 *   vitrine (aqui)  = CONGELADOS            — o que o cliente vê e escolhe
 *   servidor        = CONGELADOS + EMPORIO  — o que ele aceita gravar, sem combos
 *
 * A vitrine é a mais estreita de propósito; o servidor é a autoridade. Esta função é a
 * de exibição — não relaxar o servidor para casar com ela, nem o contrário.
 *
 * É daqui que sai a disponibilidade da modalidade: uma superfície cujo catálogo não tem
 * nenhum item elegível não deve OFERECER o PONTO (RC3-A.1 §3) — oferecer uma opção que
 * leva a uma lista vazia é pior do que não oferecer.
 */
export function elegivelParaPontoParceiro(item: { category: string }): boolean {
  return String(item.category) === "CONGELADOS";
}
