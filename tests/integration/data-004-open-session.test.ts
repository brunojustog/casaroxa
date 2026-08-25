import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";

// auth-helpers importa next-auth (ESM incompatível no vitest node). O cash.service
// só usa BusinessError dele — mockamos apenas essa classe (real), como os testes unitários.
vi.mock("@/server/auth-helpers", () => {
  class BusinessError extends Error {}
  return { BusinessError };
});

import { prisma } from "@/lib/prisma";
import { openSession } from "@/server/services/cash.service";
import { seedUsers } from "./fixtures";

/**
 * DATA-004 — Reprodução da corrida "abrir caixa".
 *
 * `openSession` faz read→check→write dentro de uma transação, MAS:
 *   findFirst(status=ABERTA)  →  if existing throw  →  create(ABERTA)
 * sem lock e sem constraint única. Sob READ COMMITTED, N transações concorrentes
 * leem "nenhum caixa aberto" antes de qualquer INSERT commitar → todas criam.
 *
 * ESTE TESTE DEVE FALHAR AGORA (prova do bug: >1 caixa ABERTA) e PASSAR após o fix
 * (índice único parcial WHERE status='ABERTA').
 */
describe("DATA-004 · abrir caixa é atômico?", () => {
  let adminId: string;

  beforeAll(async () => {
    ({ adminId } = await seedUsers());
  });

  beforeEach(async () => {
    // zera caixas (movimentos primeiro por FK)
    await prisma.cashMovement.deleteMany();
    await prisma.cashSession.deleteMany();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("aberturas concorrentes devem resultar em EXATAMENTE 1 caixa ABERTA (5 rodadas)", async () => {
    const N = 15;
    let maxAbertas = 0;

    // Várias rodadas → a corrida sem lock reproduz de forma confiável (não-flaky).
    for (let round = 0; round < 5; round++) {
      await prisma.cashMovement.deleteMany();
      await prisma.cashSession.deleteMany();

      const attempts = Array.from({ length: N }, (_, i) =>
        openSession({ openingFloat: 100 + i, notes: `r${round}-${i}` } as any, adminId),
      );
      await Promise.allSettled(attempts);

      const abertas = await prisma.cashSession.count({
        where: { status: "ABERTA" },
      });
      maxAbertas = Math.max(maxAbertas, abertas);
    }

    // Invariante de negócio: no máximo 1 caixa aberto por vez, em toda rodada.
    expect(maxAbertas).toBe(1);
  });
});
