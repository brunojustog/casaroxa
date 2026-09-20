import Link from "next/link";
import { PageHeader } from "@/components/layout/PageHeader";
import { requireRole } from "@/server/auth-helpers";
import { MarcarExigeReceita } from "@/components/cozinha/MarcarExigeReceita";
import { listarProdutosParaMarcar } from "@/server/services/cozinha.service";

export const dynamic = "force-dynamic";

export default async function ExigemReceitaPage() {
  await requireRole("ADMIN");
  const produtos = await listarProdutosParaMarcar();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Quem exige receita"
        description="Revenda não tem ficha — o custo vem da compra. Desmarcar tira o produto da lista da cozinha."
      />

      <p className="text-sm">
        <Link href="/cozinha/receitas" className="font-semibold text-roxa-700 underline">
          ver a lista da cozinha →
        </Link>
      </p>

      <MarcarExigeReceita
        produtos={produtos.map((p) => ({
          id: p.id,
          name: p.name,
          category: String(p.category),
          requiresRecipe: p.requiresRecipe,
          temReceita: (p.recipe?._count.items ?? 0) > 0,
        }))}
      />
    </div>
  );
}
