/**
 * Nome curto do produto na COMANDA da cozinha — PURO (sem React, sem Prisma).
 *
 * Por que existe (RC3-B §17/§18): no papel de 58 mm o primeiro segmento em letra dobrada
 * tem **14 caracteres**. "Coxa e Sobrecoxa — 4 un." e "Coxa e Sobrecoxa Recheada Assada"
 * começam iguais — `Coxa e Sobreco` —, então a cozinha não consegue distinguir família,
 * variante e tamanho no pedaço que ela realmente lê.
 *
 * Contrato: o **nome comercial no banco não muda**. O que muda é só o que sai impresso,
 * por um mapa declarado aqui. Uma fonte de verdade — nada de `if (name.includes("Coxa"))`
 * espalhado pelas rotas de impressão.
 *
 * Quem não está no mapa imprime o próprio nome, como sempre.
 */

const ROTULO_DE_COMANDA: Record<string, string> = {
  // Coxa tradicional (RC3-B). O 2 un não entra no montador, mas é público e chega à
  // cozinha pelo fluxo de assados — então precisa do mesmo contrato térmico.
  "Coxa e Sobrecoxa — 2 un.": "COXA TRAD 2UN",
  "Coxa e Sobrecoxa — 4 un.": "COXA TRAD 4UN",
  "Coxa e Sobrecoxa — 6 un.": "COXA TRAD 6UN",
};

/** Nome que vai para a térmica. Sem entrada no mapa, é o próprio nome comercial. */
export function rotuloDeComanda(nome: string): string {
  return ROTULO_DE_COMANDA[nome] ?? nome;
}

/** Só para teste/telemetria: os produtos que têm rótulo curto declarado. */
export function produtosComRotuloDeComanda(): string[] {
  return Object.keys(ROTULO_DE_COMANDA);
}
