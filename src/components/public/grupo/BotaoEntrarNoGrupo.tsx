"use client";

import { trackLead, trackUmamiEvent } from "@/lib/analytics-events";

/**
 * "Entrar no grupo" — avisa o Meta e segue para `/grupo/entrar`.
 *
 * É um link de verdade (`<a href>`), não um botão que navega por JavaScript: quem estiver
 * com script bloqueado, ou numa webview estranha do Instagram, ainda entra no grupo. O que
 * o JavaScript acrescenta é só o aviso ao Pixel — perder o aviso custa precisão de anúncio;
 * perder o link custaria a entrada no grupo, que é o ponto da página.
 *
 * A CONTAGEM DO RELATÓRIO NÃO DEPENDE DAQUI. Ela é feita no servidor, dentro de
 * `/grupo/entrar`, justamente porque bloqueador de anúncio derruba o Pixel e o Umami com
 * frequência — e seria o pior dos mundos pagar por um clique que o nosso próprio relatório
 * não enxerga.
 */
export function BotaoEntrarNoGrupo({
  origem,
  children,
  className,
}: {
  origem: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <a
      href={`/grupo/entrar?origem=${encodeURIComponent(origem)}`}
      onClick={() => {
        // Sem valor monetário: entrar no grupo não é venda. Mandar um valor inventado aqui
        // ensinaria o Meta a otimizar por um número que não existe.
        trackLead("grupo_whatsapp", 0);
        trackUmamiEvent("clique-whatsapp", { origem: `grupo-${origem}` });
      }}
      data-umami-event="clique-whatsapp"
      data-umami-event-origem={`grupo-${origem}`}
      className={className}
    >
      {children}
    </a>
  );
}
