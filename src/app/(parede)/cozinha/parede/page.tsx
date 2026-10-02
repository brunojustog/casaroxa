import Link from "next/link";
import { redirect } from "next/navigation";
import { KdsBoard } from "@/components/kds/KdsBoard";
import { auth } from "@/server/auth";
import type { KdsRole } from "@/domain/kds";

export const dynamic = "force-dynamic";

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
