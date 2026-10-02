import Link from "next/link";
import { requireRole } from "@/server/auth-helpers";
import {
  listarProdutosSemReceita,
  progressoDaCozinha,
} from "@/server/services/cozinha.service";

export const dynamic = "force-dynamic";

/**
 * Lista do que falta cadastrar. Nome grande, foto, e nada mais.
 *
 * Sem preço, sem custo, sem CMV, sem status técnico: ela cadastra o que vai na panela.
 * O custo o sistema calcula sozinho depois.
 */
export default async function CozinhaReceitasPage() {
  await requireRole(["ADMIN", "OPERADOR", "COZINHA"]);

  const [produtos, progresso] = await Promise.all([
    listarProdutosSemReceita(),
    progressoDaCozinha(),
  ]);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5 pb-10">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold text-roxa-900">Receitas</h1>
        <p className="text-base text-slate-600">
          {produtos.length === 0
            ? "Tudo cadastrado. Obrigado!"
            : `Faltam ${produtos.length} ${produtos.length === 1 ? "receita" : "receitas"}. Toque num prato para cadastrar.`}
        </p>
        {progresso.prontos > 0 && (
          <p className="text-sm text-slate-500">
            {progresso.prontos} {progresso.prontos === 1 ? "já cadastrada" : "já cadastradas"}.
          </p>
        )}
      </header>

      {produtos.length === 0 ? (
        <div className="rounded-2xl border border-green-200 bg-green-50 p-8 text-center">
          <p className="text-lg font-semibold text-green-900">Nenhuma receita pendente.</p>
          <p className="mt-1 text-sm text-green-800">
            Quando entrar um prato novo, ele aparece aqui.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {produtos.map((p) => (
            <li key={p.id}>
              <Link
                href={`/cozinha/receitas/${p.id}`}
                className="flex min-h-[80px] items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 active:bg-slate-50"
              >
                {p.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={p.imageUrl}
                    alt=""
                    className="h-16 w-16 flex-none rounded-xl object-cover"
                  />
                ) : (
                  <span className="flex h-16 w-16 flex-none items-center justify-center rounded-xl bg-roxa-100 text-2xl">
                    🍽
                  </span>
                )}
                <span className="flex-1 text-xl font-semibold leading-tight text-slate-900">
                  {p.name}
                </span>
                <span aria-hidden className="text-2xl text-slate-300">
                  ›
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
