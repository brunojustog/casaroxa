/**
 * Geração de descrições comerciais — DESATIVADA na G0.8.
 *
 * Rodava na API da Anthropic, que saiu da arquitetura (agora OpenAI-only). O GO §6 foi
 * explícito sobre o que NÃO fazer aqui, e cada proibição tem um motivo:
 *
 *   · não REMOVER em silêncio    — o botão sumiria sem explicação
 *   · não MIGRAR em silêncio     — trocar de fornecedor muda o texto gerado, e isso é
 *                                  decisão de produto, não de refatoração
 *   · não DEIXAR QUEBRADO        — erro genérico faria parecer defeito, não decisão
 *
 * Então o estado é EXPLÍCITO: a função continua existindo, com a mesma assinatura, e
 * recusa com uma mensagem que diz a verdade. Quem chamar sabe por quê.
 *
 * Esta é a única das três features Anthropic cujo uso real eu NÃO consegui medir — ela
 * nunca gravou telemetria. Por isso ela virou aviso em vez de remoção: se você usava, vai
 * ver o aviso e poder pedir a migração; se não usava, nada muda.
 *
 * Migração para OpenAI, se a feature ainda fizer sentido, tem GO próprio.
 */
import { BusinessError } from "@/server/auth-helpers";

export const MOTIVO_DESATIVADO =
  "Geração de descrição por IA está temporariamente indisponível: o serviço rodava na API da Anthropic, que foi desativada. A migração para OpenAI ainda não foi feita.";

export type GenerateDescriptionInput = {
  kind: "PRODUTO" | "COMBO";
  id: string;
};

/**
 * Mesma assinatura de antes, de propósito: quem chama não precisa mudar, e o motivo chega
 * à UI pelo caminho normal de erro de negócio.
 */
export async function generateDescription(
  _input: GenerateDescriptionInput,
): Promise<string> {
  throw new BusinessError(MOTIVO_DESATIVADO);
}
