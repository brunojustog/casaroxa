/**
 * Seed BOOT-CRITICAL — admin + Settings.
 *
 * Rodado pelo entrypoint com FAIL-FAST: se qualquer um destes falhar, o processo
 * sai com código != 0 e o container NÃO deve subir o Next. Isto elimina o cenário
 * OPS/SEED-01 (health falso: app "Ready" sem admin/Settings).
 *
 * Idempotente (upsert). Reusa as funções de `seed.ts` (fonte única da verdade).
 */
import { prisma, seedAdmin, seedSettings } from "./seed";

async function main() {
  console.log("→ Seed BOOT-CRITICAL (admin + Settings)");
  await seedAdmin();
  await seedSettings();
  console.log("✔ Seed boot-critical concluído");
}

main()
  .catch((e) => {
    console.error("✖ Seed BOOT-CRITICAL FALHOU (admin/Settings) — abortando boot:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
