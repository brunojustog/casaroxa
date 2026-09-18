/**
 * MERCHANDISING da vitrine pública (RC2 — Slices B/D/C). PURO: zero Prisma, zero consulta.
 *
 * Reorganiza o catálogo que os serviços já carregam (`getPublicMenu()` + `getEmporioMenu()`)
 * em duas perguntas de cliente:
 *
 *   /cardapio → "como eu resolvo minha refeição?"   (o que sai da cozinha)
 *   /emporio  → "o que eu levo para casa?"          (o que é de prateleira)
 *
 * INVARIANTE (GO §11): **lugar comercial ≠ tipo operacional**. Nada aqui muda `kind`,
 * `requiresKitchen`, data, parceiro ou semântica de pedido — só decide ONDE o item aparece.
 * O discriminador usado é o `requiresKitchen` que já existe no produto:
 *
 *   requiresKitchen = true  → refeição (cardápio)
 *   requiresKitchen = false → levar para casa (empório)
 *
 * e a categoria estrutural (enum), nunca o nome do produto.
 */

import type { PublicMenuCategory, PublicMenuItem } from "@/server/services/public-menu.service";
import { elegivelParaPontoParceiro } from "./public-order-destination";

/** Categorias que formam a seção "Encomende seu assado". */
const CATEGORIAS_ASSADOS = new Set(["FRANGO", "COSTELA", "SUINOS"]);
/** Categorias da seção "Acompanhamentos e bebidas" (EXTRAS entra aqui pra ninguém sumir). */
const CATEGORIAS_ACOMPANHAMENTOS = new Set(["ACOMPANHAMENTOS", "BEBIDAS", "EXTRAS"]);

export type CardapioMerchandising = {
  /** Combos vendidos como SKU pronto (entidade Combo) — complementam os montadores. */
  combosProntos: PublicMenuItem[];
  /** Assados à la carte (frango, costela, suínos) — sem as marmitas, que têm montador. */
  assados: PublicMenuItem[];
  /** Acompanhamentos, bebidas e extras da cozinha. */
  acompanhamentos: PublicMenuItem[];
  /** Produtos que existem no catálogo mas saíram da vitrine do cardápio (viraram Empório
   *  ou são resolvidos por um montador). Só para conferência/telemetria — não é exibido. */
  movidosParaEmporio: PublicMenuItem[];
  resolvidosPorMontador: PublicMenuItem[];
};

export type EmporioMerchandising = {
  congelados: PublicMenuItem[];
  /** Empório de pronta entrega (os "sabores de Minas" que já estão na loja). */
  minasProntaEntrega: PublicMenuItem[];
  casaChurrasco: PublicMenuItem[];
  /** Pronta entrega que não é congelado, Minas nem Casa & Churrasco (ex.: bebida de prateleira). */
  outrosProntaEntrega: PublicMenuItem[];
  /** Empório sob encomenda — só faz sentido com viagem aberta (o chamador decide exibir). */
  minasSobEncomenda: PublicMenuItem[];
};

function itensDaCategoria(menu: PublicMenuCategory[], categoria: string): PublicMenuItem[] {
  return menu.filter((c) => String(c.category) === categoria).flatMap((c) => c.items);
}

/**
 * Vitrine do CARDÁPIO: refeição.
 *
 * @param menu            saída de `getPublicMenu()` (já exclui EMPORIO)
 * @param nomesDeMontador produtos que um montador guiado resolve melhor (ex.: as marmitas).
 *                        Eles continuam existindo, com URL e dados — só não disputam a vitrine.
 */
export function cardapioMerchandising(
  menu: PublicMenuCategory[],
  nomesDeMontador: readonly string[] = [],
): CardapioMerchandising {
  const montador = new Set(nomesDeMontador);
  const resolvidosPorMontador: PublicMenuItem[] = [];
  const movidosParaEmporio: PublicMenuItem[] = [];
  const assados: PublicMenuItem[] = [];
  const acompanhamentos: PublicMenuItem[] = [];

  for (const cat of menu) {
    const categoria = String(cat.category);
    for (const item of cat.items) {
      if (categoria === "COMBOS") continue; // tratados à parte
      // Prateleira (não depende da cozinha) foi para o Empório.
      if (!item.requiresKitchen) {
        movidosParaEmporio.push(item);
        continue;
      }
      if (montador.has(item.name)) {
        resolvidosPorMontador.push(item);
        continue;
      }
      if (CATEGORIAS_ASSADOS.has(categoria)) assados.push(item);
      else if (CATEGORIAS_ACOMPANHAMENTOS.has(categoria)) acompanhamentos.push(item);
      else movidosParaEmporio.push(item);
    }
  }

  return {
    combosProntos: itensDaCategoria(menu, "COMBOS"),
    assados,
    acompanhamentos,
    movidosParaEmporio,
    resolvidosPorMontador,
  };
}

/**
 * Vitrine do EMPÓRIO: levar para casa.
 *
 * @param menu    saída de `getPublicMenu()` (congelados, Casa & Churrasco e demais)
 * @param emporio saída de `getEmporioMenu()` (categoria EMPORIO)
 */
export function emporioMerchandising(
  menu: PublicMenuCategory[],
  emporio: PublicMenuItem[],
): EmporioMerchandising {
  const congelados = itensDaCategoria(menu, "CONGELADOS");
  const casaChurrasco = itensDaCategoria(menu, "CASA_CHURRASCO");
  const jaListados = new Set([...congelados, ...casaChurrasco].map((i) => i.id));

  const outrosProntaEntrega = menu
    .filter((c) => String(c.category) !== "COMBOS")
    .flatMap((c) => c.items)
    .filter((i) => !i.requiresKitchen && !jaListados.has(i.id));

  return {
    congelados,
    minasProntaEntrega: emporio.filter((i) => !i.sobEncomenda),
    casaChurrasco,
    outrosProntaEntrega,
    minasSobEncomenda: emporio.filter((i) => i.sobEncomenda),
  };
}

export type EncomendaAssadosCatalogo = {
  /** O que o fluxo avançado oferece, na ordem: assados primeiro, acompanhamentos depois. */
  itens: PublicMenuItem[];
  assados: PublicMenuItem[];
  acompanhamentos: PublicMenuItem[];
  /** Fora do fluxo, por decisão comercial — só para conferência/telemetria. */
  foraDoFluxo: {
    /** Prateleira: mora no Empório (RC2 §6 — uma casa comercial por família). */
    prateleira: PublicMenuItem[];
    /** Tem montador guiado próprio (marmitas) — não duplicar descoberta. */
    montador: PublicMenuItem[];
    /** Combos prontos: têm entrada própria no Hub (`/encomenda/combos`). */
    combos: PublicMenuItem[];
  };
};

/**
 * Catálogo do fluxo avançado `/encomenda/assados` — "vários itens para outro dia".
 *
 * Deriva do MESMO merchandising do cardápio (RC3-A §8/§9): a regra é estrutural
 * (`requiresKitchen` + categoria do enum), nunca o nome do produto, e a decisão de
 * ONDE cada família mora fica num lugar só. O que entra é o que sai da cozinha —
 * assados e os acompanhamentos que compõem o pedido.
 *
 * Fica de fora, de propósito:
 *  - congelados / empório / Casa & Churrasco → viraram Empório no RC2 (`!requiresKitchen`);
 *  - marmitas → `/encomenda/marmitas` resolve melhor (vem em `nomesDeMontador`);
 *  - combos prontos → `/encomenda/combos` é a porta deles no Hub.
 */
export function encomendaAssadosCatalog(
  menu: PublicMenuCategory[],
  nomesDeMontador: readonly string[] = [],
): EncomendaAssadosCatalogo {
  const m = cardapioMerchandising(menu, nomesDeMontador);
  return {
    itens: [...m.assados, ...m.acompanhamentos],
    assados: m.assados,
    acompanhamentos: m.acompanhamentos,
    foraDoFluxo: {
      prateleira: m.movidosParaEmporio,
      montador: m.resolvidosPorMontador,
      combos: m.combosProntos,
    },
  };
}

/**
 * Catálogo do PONTO PARCEIRO (RC3-A.2 §9) — o que o cliente pode encomendar para
 * retirar num ponto, como sempre pôde: congelados.
 *
 * Esta vitrine **não** foi ampliada porque os congelados mudaram de casa comercial no
 * RC2. Mudança de IA não autoriza ampliar fulfillment: Minas sob encomenda depende de
 * viagem de compra, Casa & Churrasco nunca saiu por ponto, e o servidor continua sendo
 * a autoridade (ver `elegivelParaPontoParceiro`).
 */
export function pontoParceiroCatalog(menu: PublicMenuCategory[]): PublicMenuItem[] {
  return menu
    .filter((c) => String(c.category) !== "COMBOS")
    .flatMap((c) => c.items)
    .filter((i) => i.kind === "PRODUTO" && elegivelParaPontoParceiro(i));
}

/** Título honesto da seção 4 do cardápio: só cita bebidas se houver bebida. */
export function tituloAcompanhamentos(itens: PublicMenuItem[]): string {
  const temBebida = itens.some((i) => String(i.category) === "BEBIDAS");
  return temBebida ? "Acompanhamentos e bebidas" : "Acompanhamentos";
}
