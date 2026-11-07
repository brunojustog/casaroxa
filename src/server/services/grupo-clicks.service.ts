import { prisma } from "@/lib/prisma";
import { rotuloDaOrigem } from "@/domain/grupo-whatsapp";

/**
 * Contagem de cliques em "Entrar no grupo", para medir o custo do anúncio no Meta.
 *
 * Leitura pura: nada aqui escreve. A tabela não guarda dado pessoal, então o relatório
 * também não tem como mostrar nenhum — ele conta linhas, agrupadas por de onde vieram.
 */

export type LinhaDeContagem = { chave: string; total: number };

export type RelatorioDeCliques = {
  total7: number;
  total30: number;
  porOrigem7: LinhaDeContagem[];
  porOrigem30: LinhaDeContagem[];
  porUtmSource7: LinhaDeContagem[];
  porUtmSource30: LinhaDeContagem[];
};

function desde(dias: number, agora: Date): Date {
  return new Date(agora.getTime() - dias * 24 * 60 * 60 * 1000);
}

/** Agrupa e ordena do maior para o menor; empate pelo nome, pra tabela não dançar. */
function contar(valores: (string | null)[], rotular: (v: string | null) => string): LinhaDeContagem[] {
  const mapa = new Map<string, number>();
  for (const v of valores) {
    const chave = rotular(v);
    mapa.set(chave, (mapa.get(chave) ?? 0) + 1);
  }
  return [...mapa.entries()]
    .map(([chave, total]) => ({ chave, total }))
    .sort((a, b) => b.total - a.total || a.chave.localeCompare(b.chave));
}

export async function lerRelatorioDeCliques(agora = new Date()): Promise<RelatorioDeCliques> {
  // Uma consulta só, para 30 dias, e os 7 dias saem por filtro em memória. O volume aqui é
  // de cliques de anúncio — centenas por mês, não milhões — e duas viagens ao banco para
  // recortes do mesmo conjunto não se pagariam.
  const inicio30 = desde(30, agora);
  const inicio7 = desde(7, agora);

  const cliques = await prisma.groupLinkClick.findMany({
    where: { createdAt: { gte: inicio30 } },
    select: { createdAt: true, origem: true, utmSource: true },
  });

  const ultimos7 = cliques.filter((c) => c.createdAt >= inicio7);
  const semMarca = (v: string | null) => v ?? "sem utm_source";

  return {
    total7: ultimos7.length,
    total30: cliques.length,
    porOrigem7: contar(ultimos7.map((c) => c.origem), rotuloDaOrigem),
    porOrigem30: contar(cliques.map((c) => c.origem), rotuloDaOrigem),
    porUtmSource7: contar(ultimos7.map((c) => c.utmSource), semMarca),
    porUtmSource30: contar(cliques.map((c) => c.utmSource), semMarca),
  };
}
