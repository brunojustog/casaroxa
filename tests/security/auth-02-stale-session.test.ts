/**
 * AUTH-02 — Autorização deve usar o ESTADO ATUAL do usuário (não o JWT).
 *
 * Superfície central: src/server/auth-helpers.ts (`requireAuth`/`requireRole`),
 * usados por todas as server actions privilegiadas. Antes, liam `role`/identidade
 * do JWT (session.user) sem revalidar o banco → desativar/rebaixar não tinha
 * efeito por até 30 dias. Depois, `requireAuth` revalida no banco: usuário existe,
 * `active===true`, e o `role` retornado é o ATUAL do banco.
 *
 * Teste contra o banco real de staging (5544). A sessão (JWT já emitido) é
 * simulada mockando `@/server/auth` → `auth()`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Simula o JWT já emitido: auth() devolve o que colocarmos em authMock.current.
const authMock = vi.hoisted(() => ({
  current: null as { user?: { id?: string; role?: string } } | null,
}));
vi.mock("@/server/auth", () => ({
  auth: vi.fn(async () => authMock.current),
}));

import { prisma } from "@/lib/prisma";
import {
  requireAuth,
  requireRole,
  UnauthorizedError,
  ForbiddenError,
} from "@/server/auth-helpers";

const PREFIX = "auth02-";
const EMAIL = `${PREFIX}victim@staging.local`;
let userId: string;

async function cleanup() {
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
}

describe("AUTH-02 · autorização usa estado atual do usuário (revalidação central)", () => {
  beforeAll(async () => {
    await cleanup();
    const u = await prisma.user.create({
      data: {
        name: "auth02-Victim",
        email: EMAIL,
        passwordHash: "x", // irrelevante — o login não é exercitado aqui
        role: "ADMIN",
        active: true,
      },
      select: { id: true },
    });
    userId = u.id;
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("baseline: ADMIN ativo passa em requireRole('ADMIN')", async () => {
    await prisma.user.update({
      where: { id: userId },
      data: { active: true, role: "ADMIN" },
    });
    authMock.current = { user: { id: userId, role: "ADMIN" } };
    const user = await requireRole("ADMIN");
    expect(user.role).toBe("ADMIN");
    expect(user.id).toBe(userId);
  });

  it("1) login ADMIN → desativado no banco → próxima action privilegiada NEGADA", async () => {
    // JWT ainda diz ADMIN (sessão emitida antes da desativação).
    authMock.current = { user: { id: userId, role: "ADMIN" } };
    await prisma.user.update({
      where: { id: userId },
      data: { active: false },
    });
    await expect(requireAuth()).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(requireRole("ADMIN")).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it("2) login ADMIN → role alterado p/ OPERADOR → action ADMIN NEGADA imediatamente", async () => {
    // Reativa mas rebaixa; o JWT ainda diz ADMIN.
    await prisma.user.update({
      where: { id: userId },
      data: { active: true, role: "OPERADOR" },
    });
    authMock.current = { user: { id: userId, role: "ADMIN" } };

    await expect(requireRole("ADMIN")).rejects.toBeInstanceOf(ForbiddenError);
    // E o role atual (OPERADOR) é aceito onde é permitido:
    const user = await requireRole("OPERADOR");
    expect(user.role).toBe("OPERADOR");
  });
});
