import { beforeEach } from "vitest";

/**
 * G0.8-PRE §A3 / G0.8 — segunda camada: nenhuma credencial REAL de provedor no ambiente
 * de teste.
 *
 * A primeira camada é o alias que torna o SDK real irresolvível (`tests/fakes/
 * provedor-proibido.ts`). Esta aqui existe porque credencial no ambiente também vaza por
 * outros caminhos: um `fetch` escrito à mão, um script chamado de dentro do teste, um log
 * que imprime `process.env`.
 *
 * DUAS CORREÇÕES, E A SEGUNDA VEIO DE UM TESTE PEGANDO A PRIMEIRA:
 *
 *   1. (G0.8-PRE) Limpar DEPOIS de o dotenv rodar, não antes. Limpar antes era o bug do
 *      ensaio da G0.7 — a chave real voltava e uma chamada de verdade foi aberta.
 *
 *   2. (G0.8) Importar o PACOTE `@prisma/client` não basta: o dotenv do Prisma roda na
 *      CONSTRUÇÃO do client, não no import. O setup limpava, o arquivo de teste importava
 *      `@/lib/prisma` (que constrói), o dotenv rodava e a chave real voltava — com a
 *      camada 2 ligada. Foi um teste novo que mostrou isso, medindo o comprimento: 108
 *      caracteres, ou seja, a chave de verdade, não o placeholder de staging.
 *
 * Por isso aqui se importa `@/lib/prisma`, que CONSTRÓI o singleton. E, como cinto e
 * suspensório, a limpeza é repetida antes de cada teste: se algo reabrir o dotenv no meio
 * da execução, o teste seguinte ainda começa limpo.
 */
import "@/lib/prisma";

/** Credenciais de provedor de IA que nunca devem existir dentro de uma suíte. */
const CREDENCIAIS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"] as const;

/**
 * Escotilha explícita e nomeada. Nenhum teste do projeto a usa hoje; ela existe para que,
 * se algum dia um teste autorizado precisar de chamada real, isso seja uma decisão escrita
 * e não um efeito colateral.
 */
const AUTORIZADO = process.env.AI_TEST_ALLOW_REAL_PROVIDER === "1";

/**
 * Credencial real de provedor tem mais de 100 caracteres; placeholder de teste tem
 * dezenas. O limiar existe porque a limpeza repetida quebrou o `ai-03`, que DEFINE de
 * propósito uma chave falsa curta ("sk-ant-teste-fake") para exercitar o caminho do
 * atendente com o SDK mockado.
 *
 * Apagar a chave falsa dele não aumentava segurança nenhuma — o SDK real já está fora do
 * grafo — e só destruía um teste legítimo. O que precisa sumir é credencial DE VERDADE.
 */
const PARECE_REAL = (v: string) => v.length >= 40;

function limpar() {
  if (AUTORIZADO) return;
  for (const nome of CREDENCIAIS) {
    const v = process.env[nome];
    if (v && PARECE_REAL(v)) delete process.env[nome];
  }
}

limpar();
beforeEach(limpar);
