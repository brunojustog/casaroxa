import { lerMontagemMarmita } from "@/domain/monte-sua-marmita";
import type { Order } from "./tipos";

/**
 * O QUE A PESSOA PEDIU — a parte do card que não pode passar batido.
 *
 * Existe separado porque o quadro e a tela cheia mostram exatamente a mesma coisa, só que
 * em escalas diferentes. Se cada um montasse a sua versão, um dia o "sem farofa" apareceria
 * num e não no outro, e ninguém notaria até sair o pedido errado.
 *
 * A hierarquia aqui é deliberada, do mais perigoso de errar para o menos:
 *
 *   1. MONTAGEM  — o que foi TIRADO ("SEM FAROFA"). A comanda impressa já destacava isso em
 *                  letra dobrada; a tela mostrava a observação crua, onde "sem farofa" ficava
 *                  do mesmo tamanho que o resto. Agora é bloco próprio, em destaque.
 *   2. ITENS     — quantidade grande e grudada no nome, porque "2x" lido como "1x" é o erro
 *                  mais caro que esta tela permite.
 *   3. OBSERVAÇÃO — o resto do que o cliente escreveu, inteiro, sem cortar.
 */
export function ResumoDoPedido({
  order,
  escala = "card",
}: {
  order: Order;
  escala?: "card" | "cheia";
}) {
  const cheia = escala === "cheia";
  const { montagem, resto } = lerMontagemMarmita(order.notes);

  return (
    <div className={cheia ? "space-y-4" : "space-y-2"}>
      {montagem.length > 0 && (
        <div
          className={`rounded-md border-2 border-amber-400 bg-amber-50 ${cheia ? "p-4" : "p-2"}`}
        >
          <p
            className={`font-bold uppercase tracking-wide text-amber-900 ${
              cheia ? "text-base" : "text-[10px]"
            }`}
          >
            Montagem
          </p>
          <ul className={cheia ? "mt-2 space-y-2" : "mt-1 space-y-1"}>
            {montagem.map((m) => (
              <li key={m.titulo}>
                <p className={`font-semibold text-slate-900 ${cheia ? "text-xl" : "text-xs"}`}>
                  {m.titulo}
                </p>
                <div className={`flex flex-wrap gap-1 ${cheia ? "mt-1" : "mt-0.5"}`}>
                  {m.detalhes.map((d) => (
                    <span
                      key={d}
                      className={`rounded bg-amber-200 font-bold text-amber-950 ${
                        cheia ? "px-2 py-1 text-lg" : "px-1 py-0.5 text-[11px]"
                      }`}
                    >
                      {d}
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ul className={cheia ? "space-y-3" : "space-y-1"}>
        {order.items.map((it) => (
          <li key={it.id} className={cheia ? "flex items-baseline gap-3" : "flex items-baseline gap-1.5"}>
            <span
              className={`shrink-0 rounded bg-slate-900 font-bold tabular-nums text-white ${
                cheia ? "px-2.5 py-1 text-2xl" : "px-1.5 text-sm"
              }`}
            >
              {it.quantity % 1 === 0 ? it.quantity : it.quantity.toFixed(2)}×
            </span>
            <div className="min-w-0">
              <p className={`font-semibold text-slate-900 ${cheia ? "text-2xl" : "text-sm"}`}>
                {it.name}
              </p>
              {it.notes && (
                <p
                  className={`font-medium text-amber-800 ${cheia ? "text-lg" : "text-xs"}`}
                >
                  ↳ {it.notes}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>

      {resto && (
        <div
          className={`rounded-md border border-slate-300 bg-slate-50 ${cheia ? "p-4" : "p-2"}`}
        >
          <p
            className={`font-bold uppercase tracking-wide text-slate-500 ${
              cheia ? "text-sm" : "text-[10px]"
            }`}
          >
            Observação
          </p>
          {/* `whitespace-pre-wrap`: observação do cliente pode ter quebra de linha, e cortar
              o texto aqui é exatamente como um pedido sai errado. */}
          <p
            className={`whitespace-pre-wrap text-slate-800 ${cheia ? "mt-1 text-xl" : "mt-0.5 text-xs"}`}
          >
            {resto}
          </p>
        </div>
      )}
    </div>
  );
}
