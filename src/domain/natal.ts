/**
 * Cardápio de Natal — regras puras (sem Prisma, sem I/O).
 *
 * O Natal não é um fim de semana comum: os prazos de encomenda fecham ANTES da data de
 * retirada (o panfleto de 2026 diz 15/12 para salgados e 20/12 para doces), a retirada se
 * concentra em dois ou três dias, e boa parte do que se vende é por quilo. Este módulo
 * guarda só o que decide isso; quem fala com o banco é `natal.service.ts`.
 */
import Decimal from "decimal.js";
import { roundMoney, toDecimal, type DecimalLike } from "@/lib/decimal";
import { formatQuantidadeItem } from "@/lib/format";
import { prazoDoProduto, type PrazoChave } from "@/domain/natal-cardapio";
import { chaveDoDiaSP, horaDoDiaSP } from "@/domain/dia-sao-paulo";

/** Marca gravada em `Product.notes` quando o item entrou pelo cardápio de Natal. */
export const MARCA_CARDAPIO_NATAL = "Cardapio de Natal 2026";

/**
 * Prazos do panfleto. São DUAS datas diferentes, e confundi-las custa caro nos dois
 * sentidos: recusar um doce no dia 18 (que ainda dava) ou aceitar um rocambole no dia 18
 * (que já não dá). Por isso o prazo é por família, nunca um só para tudo.
 */
export type PrazoDeNatal = {
  chave: "salgados" | "doces";
  titulo: string;
  oQueCobre: string;
  /** Último dia em que a encomenda é aceita, "YYYY-MM-DD" em São Paulo. */
  ate: string;
};

export function prazosDeNatal(ano: number): PrazoDeNatal[] {
  return [
    {
      chave: "salgados",
      titulo: "Salgados",
      oQueCobre: "Tortas salgadas, frangos desossados, rocamboles e costela",
      ate: `${ano}-12-15`,
    },
    {
      chave: "doces",
      titulo: "Doces",
      oQueCobre: "Doces na travessa, tortas doces e pudim",
      ate: `${ano}-12-20`,
    },
  ];
}

/**
 * A janela de retirada que conta como "Natal". Começa no dia 18 porque é quando as
 * retiradas de ceia começam a aparecer, e vai até o fim do ano para pegar também o
 * Ano Novo, que na prática é a mesma operação.
 */
export function janelaDeNatal(ano: number): { de: string; ate: string } {
  return { de: `${ano}-12-18`, ate: `${ano}-12-31` };
}

/**
 * Desde quando uma encomenda PODE ser de Natal.
 *
 * A segunda porta da busca olha o item encomendado, e um produto do cardápio de Natal
 * pode muito bem ser item do ano todo que também está no panfleto — o pudim pequeno é o
 * caso real: 42 vendas e 5 encomendas de histórico. Sem este piso, marcar um produto
 * desses traz TODA a venda antiga dele de volta como encomenda de Natal, e as que estão
 * ENTREGUE entram no total previsto. Ou seja: inflava a previsão em silêncio.
 *
 * Novembro é folgado de propósito — os prazos são 15 e 20/12, e o cliente encomenda com
 * semanas de antecedência. O piso existe para barrar histórico, não para apertar o prazo.
 */
export function temporadaDeNatal(ano: number): string {
  return `${ano}-11-01`;
}

/**
 * OS DIAS EM QUE A CASA NÃO ATENDE no fim do ano. Regra do Bruno (08/12):
 * "estaremos fechados dia 25 e dia 01, o resto dos dias entregaremos".
 */
export function fechadoNoFimDeAno(dia: string): boolean {
  const mesDia = dia.slice(5);
  return mesDia === "12-25" || mesDia === "01-01";
}

/**
 * 24/12 a casa fecha às 17h — a única hora de fechamento que o Bruno informou (08/12).
 * Marcar retirada na hora exata de fechar é combinar de chegar com a porta baixando, então
 * o último horário OFERECIDO é 16h.
 */
export const VESPERA_FECHA_AS = 17;

/**
 * Faixa oferecida nos demais dias. Deliberadamente IGUAL ao teto da véspera: o horário de
 * funcionamento dos dias de semana do Natal não foi informado, e oferecer uma hora que a
 * casa talvez não cumpra é prometer pelo cliente. Quando o Bruno disser as horas reais,
 * é aqui que muda — e o teto da véspera continua valendo sozinho, porque sai de
 * `VESPERA_FECHA_AS`, não deste número.
 */
const PRIMEIRA_HORA = 9;
const ULTIMA_HORA_OFERECIDA = 16;

/**
 * Horários de preferência oferecidos para um dia. Vazio = dia fechado.
 *
 * É PREFERÊNCIA, não promessa: toda encomenda passa pela aprovação do Bruno, que confirma
 * o horário com o cliente. A página diz isso em voz alta.
 */
export function horariosDeRetirada(dia: string): number[] {
  if (fechadoNoFimDeAno(dia)) return [];
  const teto =
    dia.slice(5) === "12-24"
      ? Math.min(ULTIMA_HORA_OFERECIDA, VESPERA_FECHA_AS - 1)
      : ULTIMA_HORA_OFERECIDA;
  const horas: number[] = [];
  for (let h = PRIMEIRA_HORA; h <= teto; h++) horas.push(h);
  return horas;
}

/**
 * Os dias de retirada que a página oferece: do primeiro dia que respeita a antecedência
 * mínima até 31/12, tirando os dias fechados.
 *
 * `antecedenciaHoras` vem de `Settings.orderLeadTimeHours` — a página não pode oferecer
 * um dia que o servidor vai recusar depois; o cliente preencheria tudo pra levar erro.
 */
export function diasDeRetiradaDeNatal(
  ano: number,
  agora: Date,
  antecedenciaHoras: number,
): string[] {
  const primeiro = chaveDoDiaSP(new Date(agora.getTime() + antecedenciaHoras * 3_600_000));
  const dias: string[] = [];
  for (let d = Date.parse(`${ano}-12-01T12:00:00Z`); d <= Date.parse(`${ano}-12-31T12:00:00Z`); d += 86_400_000) {
    const dia = new Date(d).toISOString().slice(0, 10);
    if (dia < primeiro) continue;
    if (fechadoNoFimDeAno(dia)) continue;
    dias.push(dia);
  }
  return dias;
}

/**
 * O prazo de ENCOMENDA já fechou para esta família?
 *
 * Salgados 15/12, doces 20/12 — datas diferentes de propósito, porque a produção é
 * diferente. Aceitar fora do prazo é prometer o que a cozinha não vai conseguir fazer,
 * e o cliente só descobre no dia em que ia buscar a ceia.
 */
export function prazoFechado(prazo: PrazoChave, agora: Date, ano: number): boolean {
  const limite = prazosDeNatal(ano).find((p) => p.chave === prazo);
  if (!limite) return false;
  return chaveDoDiaSP(agora) > limite.ate;
}

export type ProblemaDeNatal = { campo: "itens" | "retirada"; mensagem: string };

/**
 * Tudo que impede esta encomenda de Natal de existir. Lista, não booleano: se o cliente
 * errou duas coisas, ele merece ver as duas de uma vez.
 *
 * Função pura — o mesmo julgamento roda na página (pra avisar antes) e no servidor (pra
 * valer). Só na página seria decoração: o pedido entraria pelo endpoint do mesmo jeito.
 */
export function problemasDaEncomendaDeNatal(entrada: {
  produtos: readonly string[];
  agora: Date;
  retirada: Date;
  /**
   * false quando a data NÃO é escolha do cliente — a encomenda do empório segue a data da
   * viagem de compra, marcada pelo Bruno. Recusar a data dele por "a casa está fechada"
   * seria o sistema discutindo com quem define o calendário.
   */
  conferirDia?: boolean;
}): ProblemaDeNatal[] {
  const { produtos, agora, retirada, conferirDia = true } = entrada;
  const problemas: ProblemaDeNatal[] = [];
  const ano = Number(chaveDoDiaSP(retirada).slice(0, 4));

  // Prazo por família, só para os itens que são do panfleto.
  const prazosVistos = new Set<PrazoChave>();
  for (const nome of produtos) {
    const prazo = prazoDoProduto(nome);
    if (prazo) prazosVistos.add(prazo);
  }
  for (const prazo of prazosVistos) {
    if (prazoFechado(prazo, agora, ano)) {
      const limite = prazosDeNatal(ano).find((p) => p.chave === prazo);
      problemas.push({
        campo: "itens",
        mensagem: `As encomendas de ${limite?.titulo.toLowerCase()} fecharam em ${diaLegivel(limite!.ate)}.`,
      });
    }
  }

  // Dia de retirada.
  if (!conferirDia) return problemas;
  const dia = chaveDoDiaSP(retirada);
  if (fechadoNoFimDeAno(dia)) {
    problemas.push({
      campo: "retirada",
      mensagem: `Dia ${diaLegivel(dia)} a casa está fechada. Escolha outro dia.`,
    });
  } else if (dia.slice(5) === "12-24" && horaDoDiaSP(retirada) >= VESPERA_FECHA_AS) {
    problemas.push({
      campo: "retirada",
      mensagem: `No dia 24 atendemos até as ${VESPERA_FECHA_AS}h. Escolha um horário antes disso.`,
    });
  }

  return problemas;
}

/** "2026-12-15" -> "15/12". */
export function diaLegivel(dia: string): string {
  const [, mes, d] = dia.split("-");
  return `${d}/${mes}`;
}

/**
 * Quantos dias faltam, contados em dias de São Paulo — não em horas. Se hoje é dia 8 e o
 * prazo é dia 15, faltam 7, independentemente de serem 9h ou 23h. Negativo = já passou.
 */
export function diasAte(hoje: Date, diaAlvo: string): number {
  const d0 = Date.parse(`${chaveDoDiaSP(hoje)}T12:00:00Z`);
  const d1 = Date.parse(`${diaAlvo}T12:00:00Z`);
  return Math.round((d1 - d0) / 86_400_000);
}

export type ItemDeEncomenda = {
  nome: string;
  /** Unidades, ou QUILOS quando `porQuilo` — a mesma coluna guarda os dois. */
  quantidade: DecimalLike;
  precoUnitario: DecimalLike;
  /** O preço é por quilo (`Product.portionLabel === "por kg"`). */
  porQuilo: boolean;
  /** Item veio do cardápio de Natal (e não do cardápio normal). */
  deNatal: boolean;
};

export type EncomendaDeNatal = {
  id: string;
  numero: number;
  cliente: string;
  telefone: string;
  pedidoEm: Date;
  retiradaEm: Date;
  status: string;
  /** PICKUP | DELIVERY — muda o que a equipe precisa fazer no dia. */
  entrega: boolean;
  itens: ItemDeEncomenda[];
};

/**
 * Status que ainda vão passar pela cozinha. Uma encomenda recusada ou cancelada NÃO pode
 * entrar no total de produção: produzir por engano no Natal é prejuízo que não se revende
 * no dia seguinte. Já ENTREGUE também sai — o trabalho dela acabou.
 */
const STATUS_QUE_AINDA_PRODUZ = new Set([
  "PENDENTE",
  "APROVADA",
  "EM_PRODUCAO",
]);

export function aindaVaiProduzir(status: string): boolean {
  return STATUS_QUE_AINDA_PRODUZ.has(status);
}

/** Σ (quantidade × preço unitário). Para item por quilo, quantidade é o peso. */
export function totalDaEncomenda(itens: readonly ItemDeEncomenda[]): Decimal {
  return roundMoney(
    itens.reduce(
      (soma, i) => soma.plus(toDecimal(i.quantidade).times(toDecimal(i.precoUnitario))),
      new Decimal(0),
    ),
  );
}

export type LinhaDeProducao = {
  nome: string;
  porQuilo: boolean;
  quantidade: Decimal;
  /** Em quantas encomendas diferentes esse item aparece naquele dia. */
  encomendas: number;
};

export type DiaDeProducao = {
  /** "YYYY-MM-DD" em São Paulo. */
  dia: string;
  linhas: LinhaDeProducao[];
};

/**
 * O que a cozinha precisa fazer, por dia de retirada. É a pergunta que o painel existe
 * para responder: "quantos quilos de rocambole eu preciso ter pronto no dia 24?".
 *
 * Só entram encomendas que ainda vão produzir (ver `aindaVaiProduzir`).
 */
export function producaoPorDia(encomendas: readonly EncomendaDeNatal[]): DiaDeProducao[] {
  const porDia = new Map<string, Map<string, LinhaDeProducao>>();

  for (const e of encomendas) {
    if (!aindaVaiProduzir(e.status)) continue;
    const dia = chaveDoDiaSP(e.retiradaEm);
    let linhas = porDia.get(dia);
    if (!linhas) {
      linhas = new Map();
      porDia.set(dia, linhas);
    }
    for (const item of e.itens) {
      const chave = `${item.nome}|${item.porQuilo ? "kg" : "un"}`;
      const atual = linhas.get(chave);
      if (atual) {
        atual.quantidade = atual.quantidade.plus(toDecimal(item.quantidade));
        atual.encomendas += 1;
      } else {
        linhas.set(chave, {
          nome: item.nome,
          porQuilo: item.porQuilo,
          quantidade: toDecimal(item.quantidade),
          encomendas: 1,
        });
      }
    }
  }

  return [...porDia.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dia, linhas]) => ({
      dia,
      linhas: [...linhas.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    }));
}

/** Soma dos totais — só das encomendas que não foram recusadas nem canceladas. */
export function totalPrevisto(encomendas: readonly EncomendaDeNatal[]): Decimal {
  return roundMoney(
    encomendas
      .filter((e) => e.status !== "RECUSADA" && e.status !== "CANCELADA")
      .reduce((soma, e) => soma.plus(totalDaEncomenda(e.itens)), new Decimal(0)),
  );
}

/**
 * Formata quantidade para leitura humana: "3" para unidades, "2,5 kg" para peso. Peso
 * sai com no máximo três casas e sem zeros à toa — "2 kg", não "2,000 kg".
 */
export function quantidadeLegivel(quantidade: DecimalLike, porQuilo: boolean): string {
  return formatQuantidadeItem(quantidade, porQuilo);
}
