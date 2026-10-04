"use client";

import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { Order } from "./tipos";

/**
 * O BOTÃO QUE MOVE O PEDIDO — um só, usado no card e na tela cheia.
 *
 * Isto é componente compartilhado por um motivo de segurança, não de estilo: "Marcar
 * pronto" enfileira o WhatsApp de "seu pedido está pronto", numa fila durável com trava de
 * duplicata por venda. Toque errado avisa o cliente cedo, desfazer não cancela, e marcar de
 * novo não manda outra. É a única ação da cozinha com efeito fora de casa, e por isso pede
 * dois toques.
 *
 * Se cada tela tivesse o seu botão, bastaria alguém esquecer a regra numa delas para
 * existir um caminho de um toque só — e seria justamente o caminho novo, menos testado.
 * Aqui a regra mora num lugar e vale nos dois.
 *
 * "Iniciar produção" segue em um toque: não fala com ninguém.
 */
export function BotaoDeAvancar({
  order,
  rotulo,
  aoAvancar,
  pendente,
  escala = "card",
}: {
  order: Order;
  rotulo: string;
  aoAvancar: () => void;
  pendente: boolean;
  escala?: "card" | "parede" | "cheia";
}) {
  const ehPronto = order.linked ? order.action === "MARK_READY" : order.nextProgress === "PRONTO";
  const [confirmando, setConfirmando] = useState(false);

  // A confirmação expira sozinha: botão que fica "armado" esperando é pior que nenhum —
  // alguém encosta cinco minutos depois e manda a mensagem sem saber o que confirmou.
  useEffect(() => {
    if (!confirmando) return;
    const t = setTimeout(() => setConfirmando(false), 3000);
    return () => clearTimeout(t);
  }, [confirmando]);

  const tamanho =
    escala === "cheia"
      ? "px-4 py-4 text-xl"
      : escala === "parede"
        ? "px-3 py-3 text-base"
        : "px-2 py-1 text-[11px]";
  const icone = escala === "card" ? "h-3 w-3" : escala === "parede" ? "h-5 w-5" : "h-6 w-6";

  return (
    <button
      type="button"
      onClick={(e) => {
        // O card inteiro abre o detalhe no clique; o botão não pode disparar as duas coisas.
        e.stopPropagation();
        if (ehPronto && !confirmando) {
          setConfirmando(true);
          return;
        }
        setConfirmando(false);
        aoAvancar();
      }}
      disabled={pendente}
      className={`inline-flex w-full items-center justify-center gap-1 rounded-md font-semibold text-white disabled:opacity-50 ${
        confirmando ? "bg-amber-600 hover:bg-amber-700" : "bg-roxa-700 hover:bg-roxa-800"
      } ${tamanho}`}
    >
      {confirmando ? "Confirmar pronto?" : rotulo}
      <ChevronRight className={icone} />
    </button>
  );
}
