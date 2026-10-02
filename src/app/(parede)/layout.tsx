import { AppToaster } from "@/components/providers/AppToaster";

/**
 * Layout de PAREDE — sem sidebar, sem header, sem padding de pagina.
 *
 * Existe como route group proprio (e nao como um `if` dentro do layout de `(app)`)
 * porque layout de servidor no App Router nao enxerga a rota atual: tentar decidir la
 * dentro exigiria passar o pathname por header no middleware so para esconder duas
 * divs. O grupo resolve isso do jeito que o framework ja prove.
 *
 * O tablet fica fixado na parede da cozinha o servico inteiro. Cada pixel de cromo e
 * um pedido a menos visivel, e cada link e um toque errado possivel a mais.
 */
export default function ParedeLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppToaster>
      <div className="min-h-dvh bg-slate-100">{children}</div>
    </AppToaster>
  );
}
