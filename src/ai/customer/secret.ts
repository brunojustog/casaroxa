import { readFileSync } from "node:fs";

/**
 * Resolução da credencial da OpenAI.
 *
 * Precedência: arquivo de secret → variável de ambiente → indisponível.
 *
 * O arquivo vem primeiro de propósito. Hoje a infra da Casa Roxa guarda segredos como
 * variável de ambiente em texto claro dentro do compose, o que significa que qualquer
 * `docker inspect` os imprime — foi exatamente assim que uma chave VAPID acabou exposta
 * durante esta própria investigação. Secret em arquivo montado não aparece em `inspect`,
 * não entra na definição da stack e é trocável sem rebuild de imagem.
 *
 * Swarm está inativo neste host, mas o Compose puro monta secrets de arquivo em
 * `/run/secrets/<nome>` do mesmo jeito — então dá para usar o mecanismo melhor sem trocar
 * o modelo de deploy.
 *
 * REGRA ABSOLUTA: o valor nunca é logado, nunca é devolvido em erro, nunca aparece em
 * snapshot de teste, nem mesmo parcialmente. Prefixo de chave ainda é chave. O que se
 * pode observar é somente `configurada: true|false`.
 */

const CAMINHO_PADRAO = "/run/secrets/casaroxa_openai_api_key";

let cache: { valor: string | null; lidoEm: number } | null = null;
const TTL_MS = 60_000;

/**
 * Lê a credencial. Devolve `null` quando não há — nunca lança, porque o chamador precisa
 * poder decidir o fallback seguro em vez de receber uma exceção no meio do atendimento.
 */
export function lerCredencialOpenAI(): string | null {
  if (cache && Date.now() - cache.lidoEm < TTL_MS) return cache.valor;

  const valor = resolver();
  // TTL curto: rotação de secret deve valer sem reiniciar o container.
  cache = { valor, lidoEm: Date.now() };
  return valor;
}

function resolver(): string | null {
  const caminho = process.env.OPENAI_API_KEY_FILE ?? CAMINHO_PADRAO;
  try {
    const conteudo = readFileSync(caminho, "utf8").trim();
    if (conteudo.length > 0) return conteudo;
  } catch {
    // Arquivo ausente é o caso normal em desenvolvimento — não é erro.
  }

  const doAmbiente = process.env.OPENAI_API_KEY?.trim();
  return doAmbiente && doAmbiente.length > 0 ? doAmbiente : null;
}

/** Único observável seguro sobre a credencial. Não expõe tamanho nem prefixo. */
export function credencialConfigurada(): boolean {
  return lerCredencialOpenAI() !== null;
}

/** Para teste: força releitura. */
export function limparCacheDeCredencial() {
  cache = null;
}
