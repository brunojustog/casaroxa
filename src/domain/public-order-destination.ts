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

/** Famílias que vivem no Empório mesmo sendo de prateleira (RC2). */
const ANCORA_NO_EMPORIO: Record<string, string> = {
  CONGELADOS: "/emporio#congelados",
  CASA_CHURRASCO: "/emporio#casa-churrasco",
};

export type DestinoPedidoPublico =
  | { tipo: "rota"; href: string; rotulo: string }
  /** Não há caminho agora — mostrar o fato, nunca um CTA morto. */
  | { tipo: "indisponivel"; aviso: string };

export function publicOrderDestination(
  item: { category: string; requiresKitchen: boolean },
  contexto: { viagemAberta: boolean } = { viagemAberta: false },
): DestinoPedidoPublico {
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
 * O item pode ser comprado num PONTO parceiro?
 *
 * Regra histórica, provada contra o código anterior ao RC3-A (§2): o ponto parceiro não
 * tem cozinha, e o catálogo do modo PONTO era literalmente
 * `catalog.filter((it) => it.category === "CONGELADOS")`. O servidor nunca restringiu
 * categoria por ponto — o gate sempre foi este filtro do cliente.
 *
 * É daqui que sai a disponibilidade da modalidade: uma superfície cujo catálogo não tem
 * nenhum item elegível não deve OFERECER o PONTO (RC3-A.1 §3) — oferecer uma opção que
 * leva a uma lista vazia é pior do que não oferecer.
 */
export function elegivelParaPontoParceiro(item: { category: string }): boolean {
  return String(item.category) === "CONGELADOS";
}
