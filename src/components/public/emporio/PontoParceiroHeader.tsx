import Link from "next/link";
import { ArrowLeft, Clock, MapPin } from "lucide-react";
import { leadTimeMinimumText } from "@/domain/lead-time";

/**
 * Cabeçalho do fluxo do PONTO PARCEIRO (RC3-A.2 §7).
 *
 * A mesma rota `/emporio/encomenda` atende duas intenções, e o cliente precisa saber em
 * qual delas está: com `?ponto=` é retirada de congelados num ponto (sem viagem a Minas);
 * sem `?ponto=` é a encomenda de Minas, atrelada à viagem de compra.
 */
export function PontoParceiroHeader({
  ponto,
  leadHours = 0,
}: {
  ponto: { name: string; schedule: string | null } | null;
  leadHours?: number;
}) {
  const antecedencia = leadTimeMinimumText(leadHours);
  return (
    <header className="space-y-3 rounded-xl border-2 border-amber-200 bg-amber-50/60 p-5">
      <Link
        href="/emporio"
        className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 hover:text-amber-900"
      >
        <ArrowLeft className="h-3 w-3" aria-hidden />
        Voltar ao empório
      </Link>
      <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-600 px-3 py-0.5 text-xs font-bold uppercase tracking-wider text-white">
        <MapPin className="h-3 w-3" />
        Ponto de retirada
      </div>
      <h1 className="font-serif text-2xl font-bold text-roxa-900">
        {ponto ? `Encomendar para o ${ponto.name}` : "Ponto de retirada"}
      </h1>
      {ponto && (
        <p className="text-sm text-slate-700">
          Congelados para retirar no ponto parceiro
          {ponto.schedule ? ` — ${ponto.schedule}` : ""}. A cozinha quente (assados e
          acompanhamentos) sai só com retirada ou entrega em Jaú.
        </p>
      )}
      {ponto && antecedencia && (
        <p className="inline-flex items-center gap-1 text-xs text-amber-900">
          <Clock className="h-3 w-3" />
          Pedido com <strong>{antecedencia}</strong> de antecedência.
        </p>
      )}
    </header>
  );
}
