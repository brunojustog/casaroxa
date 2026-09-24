/**
 * G0.8-PRE §A3 — o provedor REAL não existe durante testes.
 *
 * Este módulo substitui `@anthropic-ai/sdk` e `openai` em TODAS as suítes, por alias nos
 * quatro `vitest.*.config.ts`. Quem tentar instanciar o cliente de verdade recebe um erro
 * imediato, antes de qualquer rede.
 *
 * POR QUE ISTO, E NÃO `delete process.env.CHAVE`:
 *
 *   Era assim que o ensaio da G0.7 se protegia, e não bastou. `@prisma/client`, ao ser
 *   importado, carrega o `.env` do projeto e REPOVOA `process.env` — devolvendo a chave
 *   real da Anthropic depois da limpeza. Uma chamada de verdade chegou a ser aberta.
 *
 *   Apagar variável é uma defesa que depende da ORDEM em que os módulos carregam. Não
 *   resolver o módulo é uma defesa que não depende de nada: não há credencial que faça o
 *   SDK real aparecer, porque o SDK real não está no grafo.
 *
 * Teste que PRECISE do cliente usa `vi.mock` no próprio arquivo (como `ai-03` já faz) —
 * isso continua funcionando e é explícito, que é o ponto.
 */

const MENSAGEM = [
  "PROVEDOR DE MODELO BLOQUEADO EM TESTE.",
  "",
  "Algum código tentou instanciar o cliente REAL de um provedor de IA dentro da suíte.",
  "Isso abriria uma chamada de rede com credencial de verdade — foi exatamente o que",
  "aconteceu no ensaio da G0.7.",
  "",
  "Se este teste precisa de um cliente, declare o mock no próprio arquivo:",
  '    vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create: vi.fn() } } }))',
].join("\n");

export class ProvedorProibido {
  constructor() {
    throw new Error(MENSAGEM);
  }
}

export default ProvedorProibido;

/** Alguns SDKs expõem erros nomeados; manter o shape evita quebra de import. */
export class APIError extends Error {}
export class AuthenticationError extends Error {}
