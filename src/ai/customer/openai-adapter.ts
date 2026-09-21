import { zodResponsesFunction } from "openai/helpers/zod";
import { CUSTOMER_AGENT_TOOLS } from "./registry";
import type { QualquerAgentTool } from "./registry";

/**
 * Traduz a definição de domínio de uma tool para o formato de function tool da
 * Responses API da OpenAI.
 *
 * Fica separado do registro de propósito: o domínio não conhece o provedor. Se a Casa
 * Roxa trocar de modelo, ou expuser as mesmas tools por MCP, muda só este arquivo — as
 * tools, o executor e os testes continuam iguais.
 *
 * Usa o helper do próprio SDK (`zodResponsesFunction`) em vez de um conversor próprio ou
 * de mais uma dependência: o schema estrito que a OpenAI aceita é definido por ela, e
 * reimplementar isso à mão só criaria divergência silenciosa a cada atualização.
 *
 * Função PURA. Não abre cliente, não lê chave, não chama a API. Nesta fase o objetivo é
 * provar que os contratos das tools geram schema válido — não conversar com modelo.
 */

export function paraFunctionTool(tool: QualquerAgentTool) {
  return zodResponsesFunction({
    name: tool.name,
    parameters: tool.input,
    description: tool.description,
    function: () => {
      // O SDK pede um executor nesta forma, mas nós NÃO deixamos ele executar nada:
      // toda chamada passa pelo nosso executor, que valida schema, normaliza erro e
      // monta o envelope de auditoria. Deixar o SDK chamar direto contornaria isso.
      throw new Error(
        `[cx-openai-adapter] ${tool.name} não executa pelo SDK — use executarToolDeCliente.`,
      );
    },
  });
}

export function toolsDeClienteParaOpenAI() {
  return CUSTOMER_AGENT_TOOLS.map(paraFunctionTool);
}
