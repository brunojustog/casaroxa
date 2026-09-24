"use client";

import { Sparkles } from "lucide-react";

/**
 * Botão "gerar descrição com IA" — DESATIVADO na G0.8.
 *
 * Ele chamava a API da Anthropic, que saiu da arquitetura. O GO §6 pediu estado
 * EXPLÍCITO, e é por isso que o botão continua na tela, desabilitado, com o motivo do
 * lado — em vez de sumir ou de virar um erro depois do clique.
 *
 * A diferença importa: um botão que some parece bug; um botão que falha ao clicar parece
 * defeito; um botão desabilitado com motivo é uma decisão que se explica sozinha.
 *
 * O contrato do componente não mudou (mesmas props), então nenhum formulário precisou ser
 * alterado. `onResult` fica sem uso enquanto a feature estiver parada.
 */
export function AiDescriptionButton({
  id,
}: {
  kind: "PRODUTO" | "COMBO";
  /** ID do produto/combo. Mantido na assinatura para não mexer nos formulários. */
  id: string | null;
  onResult: (description: string) => void;
  disabled?: boolean;
}) {
  void id;
  return (
    <div className="space-y-1">
      <button
        type="button"
        disabled
        title="Geração por IA desativada — migração para OpenAI pendente"
        className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-400"
      >
        <Sparkles className="h-3 w-3" />
        Gerar com IA
      </button>
      <p className="text-[11px] text-slate-500">
        Desativado: rodava na Anthropic, que saiu do sistema. Migração para OpenAI pendente.
      </p>
    </div>
  );
}
