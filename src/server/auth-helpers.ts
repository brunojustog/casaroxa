import { auth } from "./auth";
import { prisma } from "@/lib/prisma";
import type { UserRole } from "@prisma/client";

export class UnauthorizedError extends Error {
  constructor(message = "Não autorizado") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends Error {
  constructor(message = "Acesso negado para este perfil de usuário") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export class BusinessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BusinessError";
  }
}

/**
 * Garante que o usuário está logado para operações em server actions.
 *
 * AUTH-02: a autorização usa o **estado atual do usuário no banco**, não o que
 * está gravado no JWT. Toda action privilegiada revalida centralmente aqui:
 *   - a sessão existe (JWT válido);
 *   - o usuário ainda existe;
 *   - `active === true`;
 *   - o `role` retornado é o ATUAL do banco (rebaixamento reflete na hora).
 * Assim, desativar ou rebaixar um usuário tem efeito imediato na próxima action,
 * sem esperar o JWT expirar. Custo: 1 query por action privilegiada (aceitável).
 * Lança UnauthorizedError se não logado / usuário inexistente / inativo.
 */
export async function requireAuth() {
  const session = await auth();
  const sessionUserId = session?.user?.id;
  if (!sessionUserId) throw new UnauthorizedError();

  const user = await prisma.user.findUnique({
    where: { id: sessionUserId },
    select: { id: true, name: true, email: true, role: true, active: true },
  });
  if (!user || !user.active) throw new UnauthorizedError();
  return user;
}

/**
 * Garante que o usuário logado tem um dos roles permitidos.
 * Lança UnauthorizedError se não logado, ForbiddenError se logado mas sem role.
 *
 * Uso:
 *   await requireRole('ADMIN');
 *   await requireRole(['ADMIN', 'OPERADOR']);
 */
export async function requireRole(allowed: UserRole | UserRole[]) {
  const user = await requireAuth();
  const list = Array.isArray(allowed) ? allowed : [allowed];
  if (!user.role || !list.includes(user.role)) {
    throw new ForbiddenError();
  }
  return user;
}

export type ActionResult<T = void> =
  | { ok: true; data?: T }
  | { ok: false; error: string };

/** Helper para padronizar tratamento de erro em server actions. */
export async function runAction<T>(
  fn: () => Promise<T>,
): Promise<ActionResult<T>> {
  try {
    const data = await fn();
    return { ok: true, data };
  } catch (e) {
    if (
      e instanceof UnauthorizedError ||
      e instanceof ForbiddenError ||
      e instanceof BusinessError
    ) {
      return { ok: false, error: e.message };
    }
    console.error("[action]", e);
    return { ok: false, error: "Erro inesperado. Tente novamente." };
  }
}
