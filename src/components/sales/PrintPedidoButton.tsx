"use client";

import { useState } from "react";
import { ChefHat } from "lucide-react";

import {
  AGENTE_CAIXA,
  AGENTE_COZINHA,
  COLUNAS_COZINHA,
  agenteVivo,
  enviarParaAgente,
  textoDaRota,
} from "@/lib/print-agents";

/**
 * Imprime o PAR do pedido, cada via na sua impressora:
 *   comanda da cozinha (letra grande, sem preços) → térmica Bluetooth da COZINHA (58 mm);
 *   cupom do entregador (endereço + cobrança)     → térmica do CAIXA (80 mm).
 * Se a impressora da cozinha não responder (desligada, sem bateria, fora do
 * alcance), a comanda sai no caixa e o aviso diz isso — comanda não se perde.
 * Só funciona no computador do caixa (agentes locais); sem o do caixa, avisa.
 */
export function PrintPedidoButton({ saleId }: { saleId: string }) {
  const [state, setState] = useState<"idle" | "printing" | "ok" | "err">("idle");
  const [msg, setMsg] = useState<string | null>(null);

  async function imprimir() {
    setState("printing");
    setMsg(null);
    if (!(await agenteVivo(AGENTE_CAIXA))) {
      setState("err");
      setMsg("Impressora do caixa não encontrada — imprima pelo computador do caixa.");
      return;
    }
    const cozinhaViva = await agenteVivo(AGENTE_COZINHA);
    try {
      // Comanda: cozinha (58 mm) e, se ela não responder, sai no caixa (80 mm).
      await enviarParaAgente(
        cozinhaViva ? AGENTE_COZINHA : AGENTE_CAIXA,
        await textoDaRota("comanda-texto", saleId, cozinhaViva ? COLUNAS_COZINHA : undefined),
      );
      // Cupom do entregador: sempre no caixa.
      await enviarParaAgente(AGENTE_CAIXA, await textoDaRota("cupom-texto", saleId));
      setState("ok");
      setMsg(
        cozinhaViva
          ? "✓ Comanda na cozinha + cupom no caixa!"
          : "✓ Impressos — mas a impressora da cozinha não respondeu, a comanda saiu no caixa.",
      );
      setTimeout(() => setState("idle"), 5000);
    } catch (e) {
      setState("err");
      setMsg(`✗ ${e instanceof Error ? e.message : "erro ao imprimir"}`);
    }
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={imprimir}
        disabled={state === "printing"}
        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:border-roxa-400 hover:text-roxa-700 disabled:opacity-60"
      >
        <ChefHat className="h-4 w-4" />
        {state === "printing" ? "Imprimindo..." : "Imprimir pedido (2 vias)"}
      </button>
      {msg && (
        <span className={`text-xs ${state === "ok" ? "text-green-700" : "text-red-600"}`}>
          {msg}
        </span>
      )}
    </span>
  );
}
