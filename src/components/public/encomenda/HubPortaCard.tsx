import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * Porta do Hub `/encomenda` (RC3-A §5). Um componente só para as quatro intenções —
 * o que distingue cada porta é o ÍCONE, o título e a frase de propósito, não o estilo:
 * quatro cards idênticos sem contexto não ajudam ninguém a escolher.
 *
 * Analytics (§27): o evento é emitido AQUI, uma vez por clique, com `destino`. Não
 * reusamos `montador_click` de propósito — só duas das quatro portas são montadores, e
 * misturar as outras duas tornaria aquela métrica (e o seu `origem`) ambígua.
 */
export function HubPortaCard({
  href,
  icone: Icone,
  titulo,
  descricao,
  destino,
  cta = "Começar",
  aviso = null,
}: {
  href: string;
  icone: LucideIcon;
  titulo: string;
  /** Uma frase: para que serve esta porta, em oposição às outras três. */
  descricao: string;
  /** Analytics: combo | marmita | assados | evento. */
  destino: string;
  cta?: string;
  /** Aviso factual derivado dos dados (ex.: dias da cozinha). Nunca escrito na mão. */
  aviso?: string | null;
}) {
  return (
    <Link
      href={href}
      data-umami-event="encomenda_hub_click"
      data-umami-event-destino={destino}
      className="group flex items-start gap-4 rounded-2xl border-2 border-roxa-200 bg-white p-5 shadow-sm transition hover:border-roxa-400 hover:shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-roxa-700"
    >
      <span
        className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-roxa-100 text-roxa-700 transition group-hover:bg-roxa-200"
        aria-hidden
      >
        <Icone className="h-6 w-6" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="font-serif text-xl font-bold text-roxa-900">{titulo}</span>
        <span className="text-sm text-slate-600">{descricao}</span>
        {aviso && <span className="text-xs font-medium text-amber-800">{aviso}</span>}
        <span className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-roxa-700 transition group-hover:text-roxa-900">
          {cta}
          <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
        </span>
      </span>
    </Link>
  );
}
