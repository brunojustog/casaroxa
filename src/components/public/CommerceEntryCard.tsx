import Image from "next/image";
import Link from "next/link";
import { ArrowRight, UtensilsCrossed } from "lucide-react";

/**
 * Entrada comercial reutilizável (RC2 §19): o mesmo card que a Home usa para
 * "Combo Costela / Combo Frango" e que o Cardápio usa para os montadores.
 *
 * Um componente só — nada de `HomeComboCard` e `CardapioComboCard` quase iguais.
 * O evento de analytics é emitido AQUI (uma vez), com `familia` e `origem`, para
 * que Home e Cardápio sejam distinguíveis sem disparo duplicado (RC2 §38).
 */
export function CommerceEntryCard({
  href,
  titulo,
  descricao,
  preco,
  imagem,
  familia,
  origem,
  cta = "Montar meu combo",
  destaque = false,
  aviso = null,
}: {
  href: string;
  titulo: string;
  descricao: string;
  /** Texto de preço já formatado ("A partir de R$ 84,90"). null = sem preço. */
  preco: string | null;
  imagem: string | null;
  /** Família para o analytics: costela | frango | marmita | … */
  familia: string;
  origem: "home" | "cardapio";
  cta?: string;
  /** true = card grande (primeiro bloco comercial da Home). */
  destaque?: boolean;
  /** Aviso factual de disponibilidade, derivado dos dados (nunca escrito na mão). */
  aviso?: string | null;
}) {
  return (
    <Link
      href={href}
      data-umami-event="montador_click"
      data-umami-event-familia={familia}
      data-umami-event-origem={origem}
      className="group flex flex-col overflow-hidden rounded-2xl border-2 border-roxa-200 bg-white shadow-sm transition hover:border-roxa-400 hover:shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-roxa-700"
    >
      <div className={`relative w-full overflow-hidden bg-roxa-100 ${destaque ? "aspect-[4/3]" : "aspect-[16/10]"}`}>
        {imagem ? (
          <Image
            src={imagem}
            alt={titulo}
            fill
            sizes={destaque ? "(max-width: 768px) 100vw, 50vw" : "(max-width: 640px) 100vw, 33vw"}
            className="object-cover transition duration-300 group-hover:scale-105"
            unoptimized
          />
        ) : (
          <div className="grid h-full w-full place-items-center text-roxa-300">
            <UtensilsCrossed className="h-12 w-12" aria-hidden />
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-2 p-5">
        <h3 className={`font-serif font-bold text-roxa-900 ${destaque ? "text-2xl md:text-3xl" : "text-xl"}`}>
          {titulo}
        </h3>
        <p className="text-sm text-slate-600">{descricao}</p>
        {aviso && <p className="text-xs font-medium text-amber-800">{aviso}</p>}
        <div className="mt-auto flex items-center justify-between gap-3 pt-2">
          {preco ? (
            <span className={`font-semibold text-roxa-800 ${destaque ? "text-lg" : "text-base"}`}>{preco}</span>
          ) : (
            <span />
          )}
          <span className="inline-flex items-center gap-1.5 rounded-md bg-roxa-700 px-4 py-2.5 text-sm font-semibold text-white transition group-hover:bg-roxa-800">
            {cta}
            <ArrowRight className="h-4 w-4" aria-hidden />
          </span>
        </div>
      </div>
    </Link>
  );
}
