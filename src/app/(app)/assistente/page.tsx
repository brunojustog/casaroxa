import { Sparkles } from "lucide-react";

/**
 * `/assistente` — APOSENTADO na G0.8 (arquitetura OpenAI-only).
 *
 * A página continua existindo, em vez de virar 404, porque o link pode estar salvo,
 * favoritado ou em alguma anotação antiga. Um 404 diria "você errou o endereço"; esta
 * página diz o que de fato aconteceu.
 *
 * Por que foi aposentado, e não migrado:
 *
 *   · em produção ele NUNCA funcionou — 2 mensagens enviadas, nenhuma resposta do modelo,
 *     nenhum registro de uso;
 *   · era a única superfície de IA com ferramentas de ESCRITA (cancelar venda, alterar
 *     preço, movimentar estoque, enviar WhatsApp, sortear rifa).
 *
 * Aposentar não foi limpeza: foi remover a maior superfície de risco do sistema, que nunca
 * entregou valor. Migrar as ~33 tools administrativas para OpenAI seria outro projeto, e
 * só se ainda houver valor nele.
 */
export default function AssistenteAposentadoPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <div className="rounded-xl border-2 border-slate-200 bg-slate-50 p-6">
        <div className="mb-3 flex items-center gap-3">
          <Sparkles className="h-8 w-8 text-slate-400" />
          <h1 className="text-xl font-semibold text-slate-900">Assistente IA — desativado</h1>
        </div>
        <p className="text-sm text-slate-700">
          Este assistente interno foi <strong>desativado</strong>. Ele rodava na API da
          Anthropic, que não é mais usada no sistema.
        </p>
        <p className="mt-3 text-sm text-slate-700">
          Ele nunca chegou a responder nada em produção, e era a única parte da IA com
          permissão para <strong>alterar dados</strong> — cancelar venda, mudar preço, mexer
          em estoque. Desligar foi uma decisão de segurança, não uma falha.
        </p>
        <p className="mt-3 text-sm text-slate-600">
          O histórico de conversas antigas continua guardado no banco. Nada foi apagado.
        </p>
      </div>
    </div>
  );
}
