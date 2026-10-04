"use client";

import { useEffect } from "react";
import { X } from "lucide-react";
import { fmtTime } from "@/lib/pedido-format";
import { DESCRICAO_DA_FONTE, ehSuposicao, minutosParaEntrega } from "@/domain/entrega-prevista";
import { ResumoDoPedido } from "./ResumoDoPedido";
import { BotaoDeAvancar } from "./BotaoDeAvancar";
import type { Order } from "./tipos";

/**
 * O pedido em tela cheia, para a cozinha conferir sem apertar os olhos.
 *
 * É SOBREPOSIÇÃO, não página nova, e isso é decisão: o tablet da parede roda em tela cheia
 * (às vezes como app instalado), e navegar para outra rota custaria a volta — sem barra de
 * endereço, sem botão de voltar à vista, a cozinheira ficaria presa. Sobreposição fecha com
 * um toque e o quadro continua exatamente onde estava, inclusive o polling de 5s.
 *
 * O botão de avançar vem junto porque conferir e agir são o mesmo gesto: ela abre para ler
 * o "sem farofa", monta, e marca. Obrigar a fechar antes de tocar seria um toque a mais com
 * a mão ocupada.
 */
export function DetalheDoPedido({
  order,
  agora,
  rotuloAcao,
  temAcao,
  aoAvancar,
  aoFechar,
  pendente,
}: {
  order: Order;
  agora: number;
  rotuloAcao: string;
  temAcao: boolean;
  aoAvancar: () => void;
  aoFechar: () => void;
  pendente: boolean;
}) {
  // Esc fecha. Teclado é raro na cozinha, mas a mesma tela é usada no computador do balcão.
  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === "Escape") aoFechar();
    };
    document.addEventListener("keydown", aoTeclar);
    return () => document.removeEventListener("keydown", aoTeclar);
  }, [aoFechar]);

  const entrega = new Date(order.entregaEm);
  const faltam = minutosParaEntrega(entrega, new Date(agora));
  const atrasado = faltam < 0;
  const suposicao = ehSuposicao(order.entregaFonte);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-white"
      role="dialog"
      aria-modal="true"
      aria-label={`Pedido ${order.number}`}
    >
      <header className="flex shrink-0 items-center gap-4 border-b-2 border-slate-200 bg-slate-50 px-5 py-4">
        <span className="font-mono text-3xl font-bold text-roxa-900">#{order.number}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-2xl font-semibold text-slate-900">{order.customerName}</p>
          <p className={`text-lg font-medium ${atrasado ? "text-red-700" : "text-slate-600"}`}>
            {suposicao ? "~" : ""}
            {fmtTime(entrega)}
            {" · "}
            {atrasado ? `atrasado ${Math.abs(faltam)} min` : `faltam ${faltam} min`}
          </p>
          {/* A origem da hora por extenso: na tela cheia há espaço, e é onde a cozinheira
              decide se corre ou se pode esperar. */}
          <p className="text-base text-slate-500">
            {DESCRICAO_DA_FONTE[order.entregaFonte]}
          </p>
        </div>
        <button
          type="button"
          onClick={aoFechar}
          className="inline-flex shrink-0 items-center gap-2 rounded-md border-2 border-slate-300 px-4 py-3 text-lg font-semibold text-slate-700 hover:bg-slate-100"
        >
          <X className="h-6 w-6" /> Fechar
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        <ResumoDoPedido order={order} escala="cheia" />

        <div className="mt-6 flex flex-wrap gap-3 text-base">
          {order.linked && (
            <span className="rounded-full bg-roxa-100 px-3 py-1 font-semibold text-roxa-800">
              📦 Encomenda
            </span>
          )}
          {!order.paid && (
            <span className="rounded-full bg-amber-100 px-3 py-1 font-semibold text-amber-800">
              ⚠ Aguardando pagamento
            </span>
          )}
          {order.review && (
            <span className="rounded-full bg-amber-100 px-3 py-1 font-semibold text-amber-900">
              ⚠ Em revisão — sem ação automática
            </span>
          )}
        </div>
      </div>

      {temAcao && (
        <footer className="shrink-0 border-t-2 border-slate-200 p-4">
          {/* Mesmo botão do card: os dois toques do "Marcar pronto" valem aqui também. */}
          <BotaoDeAvancar
            order={order}
            rotulo={rotuloAcao}
            aoAvancar={aoAvancar}
            pendente={pendente}
            escala="cheia"
          />
        </footer>
      )}
    </div>
  );
}
