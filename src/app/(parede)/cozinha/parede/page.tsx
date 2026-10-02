import Link from "next/link";
import { redirect } from "next/navigation";
import { KdsBoard } from "@/components/kds/KdsBoard";
import { auth } from "@/server/auth";
import type { KdsRole } from "@/domain/kds";
import { RegistraSW } from "@/components/kds/RegistraSW";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

/**
 * Manifest PROPRIO da parede — e por isto que o tablet pode abrir sem o navegador.
 *
 * O manifest do app do cliente (`/manifest.webmanifest`) so e linkado nas paginas
 * publicas, e aponta `start_url` para a loja, em retrato. Instalar a partir daqui com
 * aquele manifest abriria a loja, nao o painel. Este tem `id`/`start_url` proprios,
 * `display: fullscreen` (some ate a barra do Android) e `orientation: landscape`.
 *
 * Os dois nunca brigam: a loja vive em casaroxa.com.br e o painel em
 * gestao.casaroxa.com.br — origens diferentes, escopos de PWA separados.
 */
export const metadata: Metadata = {
  title: "Cozinha — Casa Roxa",
  manifest: "/parede.webmanifest",
};

/**
 * Painel de parede da cozinha.
 *
 * Mesma tela da /cozinha, mesma fonte de dados, mesmas regras de papel — so na escala de
 * quem olha de longe e toca com a mao ocupada. Nao e uma segunda versao do painel: e o
 * mesmo componente com `modo="parede"`.
 *
 * Sem menu, mas com UMA saida discreta no rodape: tablet preso na parede nao pode virar
 * beco sem saida se ela precisar das Receitas ou se alguem precisar sair da conta.
 */
export default async function CozinhaParedePage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const role = session.user.role as KdsRole;

  return (
    <>
      <RegistraSW />
      <KdsBoard role={role} modo="parede" />
      <div className="fixed bottom-1 right-2 flex gap-3 text-[11px] text-slate-400">
        <Link href="/cozinha/receitas" className="hover:text-slate-600">
          Receitas
        </Link>
        <Link href="/cozinha" className="hover:text-slate-600">
          sair do modo parede
        </Link>
      </div>
    </>
  );
}
