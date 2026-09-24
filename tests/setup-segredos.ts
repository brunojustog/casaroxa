/**
 * G0.8-PRE §A3 — segunda camada: nenhuma credencial REAL de provedor no ambiente de teste.
 *
 * A primeira camada é o alias que torna o SDK real irresolvível (`tests/fakes/
 * provedor-proibido.ts`). Esta aqui existe porque credencial no ambiente também vaza por
 * outros caminhos: um `fetch` escrito à mão, um script chamado de dentro do teste, um log
 * que imprime `process.env`.
 *
 * A ORDEM importa e é o coração da correção. `@prisma/client`, ao ser importado, carrega o
 * `.env` do projeto e repovoa `process.env`. Limpar antes disso não adianta — foi assim
 * que a chave real voltou no ensaio da G0.7. Então este arquivo força o carregamento
 * PRIMEIRO e limpa DEPOIS.
 */
import "@prisma/client";

/** Credenciais de provedor de IA que nunca devem existir dentro de uma suíte. */
const CREDENCIAIS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"] as const;

/**
 * Escotilha explícita e nomeada. Nenhum teste do projeto a usa hoje; ela existe para que,
 * se algum dia um teste autorizado precisar de chamada real, isso seja uma decisão escrita
 * e não um efeito colateral.
 */
const AUTORIZADO = process.env.AI_TEST_ALLOW_REAL_PROVIDER === "1";

if (!AUTORIZADO) {
  for (const nome of CREDENCIAIS) delete process.env[nome];
}
