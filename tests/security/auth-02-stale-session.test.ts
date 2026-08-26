import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { authConfig } from "@/server/auth.config";
import bcrypt from "bcryptjs";

/**
 * AUTH-02 — Sessão obsoleta: usuário desativado / role rebaixada mantém
 * sessão (JWT) válida por até 30 dias.
 *
 * Superfície:
 *   - src/server/auth.config.ts:11  → session: { strategy: "jwt" } (sem maxAge curto)
 *   - src/server/auth.config.ts:15  → callback jwt(): só grava role/id quando existe `user`
 *                                     (ou seja, APENAS no login). Requisições subsequentes
 *                                     não têm `user`, então o token volta inalterado.
 *   - src/server/auth.config.ts:23  → callback session(): copia id/role DO TOKEN para a
 *                                     sessão sem NUNCA consultar o banco.
 *   - src/server/auth.ts:44         → `if (!user.active) return null` só roda no authorize()
 *                                     (login). Nunca mais é reavaliado.
 *
 * Invariante violado: `role` e `active` são "fotografados" no JWT assinado no login.
 * Desativar o usuário (active=false) ou rebaixar ADMIN→OPERADOR no banco NÃO invalida
 * nem rebaixa o token já emitido — ele continua sendo aceito até expirar (default NextAuth
 * = 30 dias). Não há revalidação por request nem tokenVersion.
 *
 * Estes testes DEVEM FALHAR primeiro (red): eles afirmam o comportamento DESEJADO
 * (revalidar contra o banco e negar/rebaixar). O código atual não faz isso.
 */

const PREFIX = "auth02-";
const EMAIL = `${PREFIX}victim@staging.local`;

let userId: string;

// Espião no acesso ao banco a partir dos callbacks de auth.
const findUniqueSpy = vi.spyOn(prisma.user, "findUnique");

beforeAll(async () => {
  // Usuário nasce ADMIN e ATIVO — foi assim que ele logou e recebeu o JWT.
  const passwordHash = await bcrypt.hash("qualquer-senha", 4);
  const u = await prisma.user.upsert({
    where: { email: EMAIL },
    update: { role: "ADMIN", active: true, passwordHash },
    create: {
      name: "AUTH-02 Victim",
      email: EMAIL,
      passwordHash,
      role: "ADMIN",
      active: true,
    },
    select: { id: true },
  });
  userId = u.id;
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
  findUniqueSpy.mockRestore();
  await prisma.$disconnect();
});

/** Token já emitido no login, como o NextAuth o assinou: id + role ADMIN. */
function issuedToken() {
  return { id: userId, role: "ADMIN" as const };
}

/** Chama o callback jwt como numa REQUISIÇÃO SUBSEQUENTE (sem `user`). */
async function callJwt(token: Record<string, unknown>) {
  const jwt = authConfig.callbacks!.jwt as (args: {
    token: Record<string, unknown>;
    user?: unknown;
  }) => Promise<Record<string, unknown>>;
  // Sem `user` — simula toda request que não é o login em si.
  return jwt({ token, user: undefined });
}

/** Chama o callback session como o NextAuth faz a cada getSession/auth(). */
async function callSession(token: Record<string, unknown>) {
  const session = authConfig.callbacks!.session as unknown as (args: {
    session: { user: Record<string, unknown> };
    token: Record<string, unknown>;
  }) => Promise<{ user: Record<string, unknown> }>;
  return session({ session: { user: {} }, token });
}

describe("AUTH-02 · sessão obsoleta sobrevive à desativação / rebaixamento", () => {
  it("PROVA DO MECANISMO: os callbacks não tocam o banco (role vem do JWT)", async () => {
    findUniqueSpy.mockClear();

    // Cenário: no banco o usuário JÁ foi DESATIVADO e REBAIXADO após o login.
    await prisma.user.update({
      where: { id: userId },
      data: { active: false, role: "OPERADOR" },
    });

    const token = await callJwt(issuedToken());
    const session = await callSession(token);

    // O token volta inalterado e a sessão continua ADMIN — sem nenhuma query.
    expect(token.role).toBe("ADMIN");
    expect(session.user.role).toBe("ADMIN");
    expect(findUniqueSpy).not.toHaveBeenCalled(); // nenhuma revalidação no banco
  });

  it("DESEJADO (red): usuário DESATIVADO não deve manter sessão ADMIN", async () => {
    await prisma.user.update({
      where: { id: userId },
      data: { active: false, role: "ADMIN" },
    });

    const token = await callJwt(issuedToken());
    const session = await callSession(token);

    // Comportamento correto: sessão de usuário inativo deve ser negada/esvaziada.
    // Hoje FALHA — a sessão segue ADMIN mesmo com active=false.
    const dbUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { active: true },
    });
    expect(dbUser!.active).toBe(false);
    expect(session.user.role).not.toBe("ADMIN"); // <- FALHA (red): continua "ADMIN"
  });

  it("DESEJADO (red): rebaixado ADMIN→OPERADOR deve refletir na sessão", async () => {
    await prisma.user.update({
      where: { id: userId },
      data: { active: true, role: "OPERADOR" },
    });

    const token = await callJwt(issuedToken());
    const session = await callSession(token);

    // Comportamento correto: sessão deve espelhar a role ATUAL do banco (OPERADOR).
    // Hoje FALHA — a role vem do JWT antigo (ADMIN).
    expect(session.user.role).toBe("OPERADOR"); // <- FALHA (red): retorna "ADMIN"
  });
});
