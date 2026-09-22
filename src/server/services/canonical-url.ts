/**
 * Origem canônica pública da Casa Roxa — uma autoridade, um lugar.
 *
 * D2-01. O eval ao vivo mostrou por que isto precisa existir: `linkCanonico` devolvia
 * caminho RELATIVO quando `NEXT_PUBLIC_SITE_URL` não estava definido, e o modelo
 * completou o domínio sozinho — num dos casos com `casaroxaassados.com.br`, que não
 * existe.
 *
 * A lição generalizável: **tool que entrega meio fato convida o modelo a inventar a outra
 * metade.** Se a tool se declara autoridade sobre um fato dinâmico, o fato tem que sair
 * completo e utilizável, ou não sair.
 *
 * A autoridade reusada é `PUBLIC_DOMAIN`, que o projeto já usa em `sitemap.xml` e
 * `robots.txt` — não `NEXT_PUBLIC_SITE_URL`, que é variável de build do cliente e não
 * devia governar uma operação de servidor.
 */

/** Hosts que contam como a Casa Roxa pública. Lista fechada, não padrão. */
const HOSTS_PERMITIDOS = new Set(["casaroxa.com.br", "www.casaroxa.com.br"]);

/**
 * Origem canônica, ou `null` quando não configurada.
 *
 * `null` é deliberado e a camada de cima trata como indisponibilidade: melhor a tool
 * dizer que não conseguiu do que devolver meia URL.
 */
export function origemPublica(): string | null {
  const bruto = (process.env.PUBLIC_DOMAIN ?? "").trim();
  if (!bruto) return null;

  // Detecta localhost ANTES de prefixar: `new URL("localhost:3000")` parseia "localhost:"
  // como protocolo, entao a deteccao precisa ser no texto cru.
  const ehLocalCru = /^(https?:\/\/)?(localhost|127\.0\.0\.1)([:/]|$)/i.test(bruto);
  const esquemaPadrao = ehLocalCru ? "http://" : "https://";
  const comEsquema = /^https?:\/\//i.test(bruto) ? bruto : `${esquemaPadrao}${bruto}`;
  try {
    const u = new URL(comEsquema);
    // localhost é o único caso em que http é aceitável (desenvolvimento).
    const ehLocal = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (!ehLocal && u.protocol !== "https:") return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Monta e VALIDA uma URL pública. `null` significa "não entregue nada". */
export function urlPublica(caminho: string): string | null {
  const origem = origemPublica();
  if (!origem) return null;

  try {
    const u = new URL(caminho, origem);
    if (u.origin !== origem) return null; // caminho absoluto tentando escapar
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Duas URLs apontam para o mesmo recurso?
 *
 * Comparação SEMÂNTICA, por URL parseada. Nada de sufixo, substring ou "hostname contém"
 * — foi exatamente `candidato.endsWith(caminho)` que deixou
 * `https://casaroxaassados.com.br/cardapio/combo/x` passar pelo guardião.
 *
 * Normalizações permitidas, explicitamente: barra final e caixa do host.
 */
export function mesmaUrl(a: string, b: string): boolean {
  const pa = analisar(a);
  const pb = analisar(b);
  if (!pa || !pb) return false;
  return pa.protocol === pb.protocol && pa.host === pb.host && pa.caminho === pb.caminho;
}

function analisar(u: string): { protocol: string; host: string; caminho: string } | null {
  try {
    const p = new URL(u);
    return {
      protocol: p.protocol,
      host: p.host.toLowerCase(),
      caminho: p.pathname.replace(/\/+$/, "") || "/",
    };
  } catch {
    return null;
  }
}

/**
 * A URL é uma URL pública LEGÍTIMA da Casa Roxa?
 *
 * Recusa: protocolo que não seja https, host fora da lista, e principalmente host que
 * apenas *contém* o nome — `casaroxa.com.br.evil.com` tem o nosso domínio como prefixo e
 * não é nosso. Comparação de host é por igualdade, nunca por conter.
 */
export function ehUrlPublicaDaCasa(u: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(u);
  } catch {
    return false; // relativa, malformada, javascript:, data:
  }
  if (parsed.protocol !== "https:") return false;
  return HOSTS_PERMITIDOS.has(parsed.host.toLowerCase());
}
