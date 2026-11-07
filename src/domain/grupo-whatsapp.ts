/**
 * Entrada no grupo de sorteios e promoções (`/grupo` e `/grupo/entrar`).
 *
 * Regras puras, longe da rota, porque são elas que decidem se o anúncio do Meta leva alguém
 * ao grupo ou a lugar nenhum — e isso precisa ser testável sem subir servidor.
 */

/** O que a querystring pode trazer. Tudo opcional: o Meta nem sempre manda tudo. */
export type ParametrosDoClique = {
  origem?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
};

/** Teto por campo — querystring é entrada de fora e não pode virar texto gigante no banco. */
const LIMITE_POR_CAMPO = 120;

/**
 * Limpa um valor vindo da URL.
 *
 * Corta, limita o tamanho e devolve `null` quando não sobra nada. Não tenta validar contra
 * uma lista fechada: `utm_source` é texto livre que o Meta monta, e recusar o que não
 * conhecemos faria a contagem perder justamente a campanha nova.
 */
export function limparParametro(valor: string | null | undefined): string | null {
  if (typeof valor !== "string") return null;
  const limpo = valor.trim().slice(0, LIMITE_POR_CAMPO);
  return limpo.length > 0 ? limpo : null;
}

/** Lê os parâmetros de clique de uma URL, já limpos. */
export function lerParametrosDoClique(url: URL): ParametrosDoClique {
  const q = url.searchParams;
  return {
    origem: limparParametro(q.get("origem")),
    utmSource: limparParametro(q.get("utm_source")),
    utmMedium: limparParametro(q.get("utm_medium")),
    utmCampaign: limparParametro(q.get("utm_campaign")),
  };
}

/**
 * O link do grupo serve para redirecionar?
 *
 * Só `https://chat.whatsapp.com/...`. A checagem é estreita de propósito: este valor vem de
 * um campo de texto do admin e vira um `Location:` que o navegador segue sem perguntar. Um
 * endereço digitado errado — ou colado de outro lugar — mandaria quem clicou no anúncio para
 * fora do nosso controle. Vazio ou inválido não é erro: a página mostra o aviso de
 * manutenção e não exibe botão.
 */
export function ehLinkDeGrupoValido(url: string | null | undefined): boolean {
  if (typeof url !== "string") return false;
  const limpo = url.trim();
  if (limpo.length === 0 || limpo.length > 300) return false;
  let u: URL;
  try {
    u = new URL(limpo);
  } catch {
    return false;
  }
  return u.protocol === "https:" && u.hostname.toLowerCase() === "chat.whatsapp.com";
}

/** O destino do redirecionamento, ou `null` quando não há link utilizável. */
export function destinoDoGrupo(url: string | null | undefined): string | null {
  return ehLinkDeGrupoValido(url) ? url!.trim() : null;
}

/**
 * De onde o clique veio, para o relatório.
 *
 * `origem` é querystring, então qualquer um pode inventar valor. A lista existe para o
 * relatório agrupar o que NÓS colocamos no site; o que não estiver nela aparece como
 * "outra", em vez de virar uma linha nova por chute de robô.
 */
export const ORIGENS_CONHECIDAS = ["topo", "final", "sorteio", "rodape"] as const;
export type OrigemConhecida = (typeof ORIGENS_CONHECIDAS)[number];

export function rotuloDaOrigem(origem: string | null | undefined): string {
  if (!origem) return "sem origem";
  return (ORIGENS_CONHECIDAS as readonly string[]).includes(origem) ? origem : "outra";
}
