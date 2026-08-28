/**
 * Seed de CONTEÚDO (catálogo demo) — ingredientes / produtos / fichas / combos.
 *
 * NÃO é boot-critical: em produção os dados reais já existem; num fresh install a
 * ausência do catálogo demo não impede o app de subir. O entrypoint roda este script
 * em best-effort (a falha é LOGADA e não aborta o boot).
 *
 * O exit code NÃO é mascarado aqui: em falha, sai com 1. A tolerância é uma decisão
 * EXPLÍCITA do entrypoint (que trata este exit separadamente do boot-critical),
 * não um `|| echo` que engole o erro do seed inteiro.
 *
 * Idempotente. Reusa as funções de `seed.ts` (fonte única da verdade).
 */
import {
  prisma,
  seedIngredients,
  seedProducts,
  seedRecipes,
  seedCombos,
} from "./seed";

async function main() {
  console.log("→ Seed de conteúdo (catálogo demo)");
  await seedIngredients();
  await seedProducts();
  await seedRecipes();
  await seedCombos();
  console.log("✔ Seed de conteúdo concluído");
}

main()
  .catch((e) => {
    console.error("✖ Seed de conteúdo falhou (NÃO boot-critical):", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
