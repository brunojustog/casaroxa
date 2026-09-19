/**
 * Alinha a credencial do admin/operador de STAGING com o que está no `.env.staging`.
 *
 * Por que existe
 * -------------
 * `seedAdmin()` (prisma/seed.ts) faz upsert com `update: { name, role }` — o
 * `passwordHash` fica **de fora de propósito**: rodar o seed de novo nunca sobrescreve a
 * senha de um usuário que já existe. Essa política é boa e NÃO é alterada aqui.
 *
 * O efeito colateral é que um banco de staging antigo fica com a senha de quando o usuário
 * nasceu, e o `.env.staging` de hoje deixa de abrir a sessão — foi o que aconteceu no deploy
 * review do RC3-B, e a saída na hora foi um reset manual com senha lembrada. Isso não é
 * reproduzível.
 *
 * Este script é o caminho explícito e idempotente para isso: pega a credencial da mesma
 * fonte segura que o resto do projeto usa (`SEED_ADMIN_*` no `.env.staging`) e garante que
 * o usuário existe com aquela senha. Rodar duas vezes dá o mesmo resultado.
 *
 * Segurança
 * ---------
 *  - Só roda se o `DATABASE_URL` for o banco isolado de staging (porta 5544), a mesma
 *    guarda que `vitest.integration.config.ts` já aplica. Em produção ele aborta.
 *  - Nunca imprime a senha.
 *
 * Uso:
 *   node scripts/staging-bootstrap-admin.mjs
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const envPath = path.resolve(process.cwd(), ".env.staging");
let env;
try {
  env = readFileSync(envPath, "utf8");
} catch {
  console.error("Não achei .env.staging. Este script é só para o banco de staging.");
  process.exit(1);
}
for (const line of env.split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/);
  if (m) process.env[m[1]] = m[2];
}

const url = process.env.DATABASE_URL ?? "";
if (!url.includes("5544")) {
  console.error(
    "DATABASE_URL não aponta para o banco isolado de staging (porta 5544). Abortado por segurança.",
  );
  process.exit(1);
}

const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
const name = process.env.SEED_ADMIN_NAME ?? "Admin Staging";
if (!email || !password) {
  console.error("SEED_ADMIN_EMAIL e SEED_ADMIN_PASSWORD precisam estar no .env.staging.");
  process.exit(1);
}

const prisma = new PrismaClient();
try {
  const passwordHash = await bcrypt.hash(password, 10);
  const antes = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  const user = await prisma.user.upsert({
    where: { email },
    // Aqui — e SÓ aqui, em staging — a senha é realinhada de propósito.
    update: { name, role: "ADMIN", active: true, passwordHash },
    create: { email, name, role: "ADMIN", active: true, passwordHash },
    select: { id: true, email: true, role: true },
  });
  console.log(
    `✓ staging admin ${antes ? "atualizado" : "criado"}: ${user.email} (${user.role}) — senha alinhada ao .env.staging`,
  );
} finally {
  await prisma.$disconnect();
}
