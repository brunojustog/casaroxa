import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole } from "@/server/auth-helpers";
import { ReceitaDaCozinhaForm } from "@/components/cozinha/ReceitaDaCozinhaForm";
import {
  getProdutoParaReceita,
  listarIngredientes,
} from "@/server/services/cozinha.service";

export const dynamic = "force-dynamic";

export default async function ReceitaDoProdutoPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireRole(["ADMIN", "OPERADOR", "COZINHA"]);

  const { id } = await params;
  const [produto, ingredientes] = await Promise.all([
    getProdutoParaReceita(id),
    listarIngredientes(),
  ]);

  if (!produto) notFound();

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5 pb-10">
      <Link
        href="/cozinha/receitas"
        className="inline-flex min-h-[44px] items-center text-base font-semibold text-roxa-700"
      >
        ← Voltar
      </Link>

      <header className="flex items-center gap-4">
        {produto.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={produto.imageUrl} alt="" className="h-20 w-20 flex-none rounded-2xl object-cover" />
        ) : (
          <span className="flex h-20 w-20 flex-none items-center justify-center rounded-2xl bg-roxa-100 text-3xl">
            🍽
          </span>
        )}
        <div>
          <h1 className="text-2xl font-bold leading-tight text-slate-900">{produto.name}</h1>
          <p className="mt-1 text-base text-slate-600">O que vai nesse prato?</p>
        </div>
      </header>

      <ReceitaDaCozinhaForm produto={produto} ingredientes={ingredientes} />
    </div>
  );
}
