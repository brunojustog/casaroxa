/**
 * Motor dos funis guiados (Monte seu Combo / Monte a sua Marmita) — SLICE A do UX-RC1.
 *
 * A máquina de passos é DADO, não código: cada funil declara seus passos numa
 * `BuilderConfig` em TypeScript (sem banco, sem migration) e o `BuilderShell`
 * cuida de URL (`?etapa=`), voltar do navegador, rascunho em localStorage,
 * progresso e guardas. Uma terceira família (ex.: Coxa e Sobrecoxa) é uma
 * config nova — não um terceiro componente de ~900 linhas.
 *
 * Este arquivo é PURO (sem React, sem Prisma) pra poder ser testado direto.
 */

/** O que cada passo é, do ponto de vista do motor. */
export type BuilderStepKind =
  /** Vitrine/entrada do funil (ainda não há item em montagem). */
  | "vitrine"
  /** Uma decisão do cliente (entra na trilha "Etapa X de Y"). */
  | "escolha"
  /** Conferência do item montado. */
  | "revisao"
  /** Item pronto + extras/upsell (já é pedido). */
  | "resumo"
  /** Dia e horário da cozinha. */
  | "agenda"
  /** Dados do cliente + envio. */
  | "dados";

export type BuilderStepDef = {
  /** Valor de `?etapa=`. O primeiro passo da config mora na URL limpa. */
  id: string;
  kind: BuilderStepKind;
};

export type BuilderConfig = {
  /** Identidade do funil: entra na chave do rascunho e nos eventos. */
  id: string;
  /** Título da topbar (o combo troca pelo nome do combo escolhido). */
  titulo: string;
  /** Versão do formato do rascunho: subir invalida rascunhos antigos. */
  storageVersion: number;
  passos: BuilderStepDef[];
};

/** Chave do rascunho no aparelho do cliente — uma por funil e por versão. */
export function builderStorageKey(config: BuilderConfig): string {
  return `casaroxa_monte_${config.id}_v${config.storageVersion}`;
}

export function passosDeEscolha(config: BuilderConfig): BuilderStepDef[] {
  return config.passos.filter((p) => p.kind === "escolha");
}

/** "Etapa X de Y": Y = escolhas + a revisão. */
export function totalEtapas(config: BuilderConfig): number {
  return passosDeEscolha(config).length + (config.passos.some((p) => p.kind === "revisao") ? 1 : 0);
}

export function passoDe(config: BuilderConfig, id: string | null | undefined): BuilderStepDef | undefined {
  return config.passos.find((p) => p.id === id);
}

/** Etapa da URL → id de passo conhecido (qualquer lixo cai no primeiro passo). */
export function etapaValida(config: BuilderConfig, bruta: string | null | undefined): string {
  return passoDe(config, bruta)?.id ?? config.passos[0].id;
}

/** Posição na trilha de progresso (1-based); 0 = passo que não conta. */
export function indiceProgresso(config: BuilderConfig, etapa: string): number {
  const i = passosDeEscolha(config).findIndex((p) => p.id === etapa);
  return i < 0 ? 0 : i + 1;
}

/**
 * Até onde o cliente chegou (o resumo parcial só lista o que já foi perguntado):
 * numa escolha, a própria posição; depois da revisão, tudo; na vitrine, nada.
 */
export function etapaAlcancada(config: BuilderConfig, etapa: string): number {
  const passo = passoDe(config, etapa);
  if (!passo || passo.kind === "vitrine") return 0;
  if (passo.kind === "escolha") return indiceProgresso(config, etapa);
  return passosDeEscolha(config).length;
}

/** Próxima escolha depois desta; null = acabou (vai pra revisão). */
export function proximaEscolha(config: BuilderConfig, etapa: string): string | null {
  const escolhas = passosDeEscolha(config);
  const i = escolhas.findIndex((p) => p.id === etapa);
  return i >= 0 && i < escolhas.length - 1 ? escolhas[i + 1].id : null;
}

/** Escolha anterior; null = é a primeira. */
export function escolhaAnterior(config: BuilderConfig, etapa: string): string | null {
  const escolhas = passosDeEscolha(config);
  const i = escolhas.findIndex((p) => p.id === etapa);
  return i > 0 ? escolhas[i - 1].id : null;
}

/**
 * Guarda de navegação: alguém colou a URL de uma etapa avançada (ou o rascunho
 * sumiu). Devolve a etapa pra onde redirecionar, ou null se pode ficar.
 */
export function redirecionamentoDeEtapa(
  config: BuilderConfig,
  etapa: string,
  estado: { temAtual: boolean; temPedido: boolean },
): string | null {
  const passo = passoDe(config, etapa);
  if (!passo) return config.passos[0].id;
  const precisaAtual = passo.kind === "escolha" || passo.kind === "revisao";
  const precisaPedido = passo.kind === "resumo" || passo.kind === "agenda" || passo.kind === "dados";
  if (precisaAtual && !estado.temAtual) return config.passos[0].id;
  if (precisaPedido && !estado.temPedido) return config.passos[0].id;
  return null;
}
