import { prisma } from "@/lib/prisma";

/**
 * Fixtures mínimas e determinísticas para os testes de integração (staging).
 * Idempotente: upsert por chave natural. NÃO usa dados pessoais reais.
 */
export async function seedUsers() {
  const admin = await prisma.user.upsert({
    where: { email: "admin@staging.local" },
    update: {},
    create: {
      name: "Admin Staging",
      email: "admin@staging.local",
      passwordHash: "x", // login não é exercido nestes testes de serviço
      role: "ADMIN",
    },
    select: { id: true },
  });
  const operador = await prisma.user.upsert({
    where: { email: "op@staging.local" },
    update: {},
    create: {
      name: "Operador Staging",
      email: "op@staging.local",
      passwordHash: "x",
      role: "OPERADOR",
    },
    select: { id: true },
  });
  return { adminId: admin.id, operadorId: operador.id };
}
