import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BusinessError } from "@/server/auth-helpers";
import { normalizeEmail } from "@/server/auth-credentials";
import {
  checkRateLimit,
  clearRateLimit,
} from "@/server/services/rate-limit.service";
import type {
  OwnProfileData,
  UserCreateData,
  UserListFilters,
  UserUpdateData,
} from "@/schemas/user.schema";

const SAFE_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  active: true,
  createdAt: true,
  updatedAt: true,
} as const;

export async function listUsers(filters: UserListFilters) {
  const where: Prisma.UserWhereInput = {};
  if (filters.active === "active") where.active = true;
  else if (filters.active === "inactive") where.active = false;

  if (filters.search && filters.search.trim().length > 0) {
    where.OR = [
      { name: { contains: filters.search, mode: "insensitive" } },
      { email: { contains: filters.search, mode: "insensitive" } },
    ];
  }

  return prisma.user.findMany({
    where,
    orderBy: { name: "asc" },
    select: SAFE_SELECT,
  });
}

export function getUserById(id: string) {
  return prisma.user.findUnique({ where: { id }, select: SAFE_SELECT });
}

export async function createUser(input: UserCreateData) {
  const dup = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });
  if (dup) throw new BusinessError(`Já existe um usuário com o e-mail ${input.email}.`);

  const passwordHash = await bcrypt.hash(input.password, 10);

  return prisma.user.create({
    data: {
      name: input.name,
      email: input.email,
      role: input.role,
      active: input.active,
      passwordHash,
    },
    select: SAFE_SELECT,
  });
}

/* ------------------------------------------------------------------------ */
/* SEC-01 — prova da senha ATUAL para alteração sensível do PRÓPRIO usuário  */
/* ------------------------------------------------------------------------ */

/** Campos cuja alteração exige reautenticação: e-mail e senha (credenciais). */
function isSensitiveChange(
  currentEmail: string,
  input: { email: string; password: string | null },
): boolean {
  return (
    normalizeEmail(currentEmail) !== normalizeEmail(input.email) ||
    input.password !== null
  );
}

// Reuso mínimo da primitive AUTH-01 (RateLimitHit): chave = userId autenticado.
// Não há alvo externo a proteger de DoS cruzado — só quem TEM a sessão consegue
// tentar, e o bloqueio afeta apenas esta operação (não o login). Sucesso zera.
const CURRENT_PASSWORD_SCOPE = "current-password";
const CURRENT_PASSWORD_LIMIT = 5;
const CURRENT_PASSWORD_WINDOW_SECONDS = 15 * 60;

type LockedUser = { id: string; email: string; passwordHash: string };

/**
 * Trava a linha do usuário (FOR UPDATE) dentro da transação: serializa duas
 * alterações sensíveis simultâneas — a segunda só lê o hash DEPOIS da primeira
 * commitar, então uma senha atual já substituída não confirma mais nada.
 */
async function lockUser(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<LockedUser | null> {
  const rows = await tx.$queryRaw<LockedUser[]>`
    SELECT "id", "email", "passwordHash" FROM "User" WHERE "id" = ${id} FOR UPDATE
  `;
  return rows[0] ?? null;
}

/**
 * Verifica a senha atual contra o hash do usuário AUTENTICADO (linha travada),
 * nunca contra e-mail/userId vindos do payload. Lança antes de qualquer mutação.
 * A mensagem é humana (o usuário já está logado) mas não distingue hash/algoritmo.
 */
async function assertCurrentPassword(
  locked: LockedUser,
  currentPassword: string | null | undefined,
): Promise<void> {
  if (!currentPassword) {
    throw new BusinessError(
      "Informe a senha atual para alterar seu e-mail ou sua senha.",
    );
  }
  const ok = await bcrypt.compare(currentPassword, locked.passwordHash);
  if (!ok) throw new BusinessError("A senha atual está incorreta.");
}

/** Anti-abuso: só conta tentativas em que uma senha atual foi de fato enviada. */
async function checkCurrentPasswordAttempts(userId: string): Promise<void> {
  const rl = await checkRateLimit({
    scope: CURRENT_PASSWORD_SCOPE,
    key: userId,
    limit: CURRENT_PASSWORD_LIMIT,
    windowSeconds: CURRENT_PASSWORD_WINDOW_SECONDS,
  });
  if (!rl.allowed) {
    const min = Math.max(1, Math.ceil(rl.retryAfterSeconds / 60));
    throw new BusinessError(
      `Muitas tentativas de confirmação da senha atual. Tente novamente em ${min} min.`,
    );
  }
}

/**
 * Núcleo compartilhado de atualização com (opcional) reautenticação:
 *  1. pré-leitura para decidir se a mudança é sensível;
 *  2. se sensível E exigida reauth E senha enviada → rate-limit (fora da tx,
 *     para o hit persistir mesmo quando a tx falha);
 *  3. transação: trava a linha, redecide sensibilidade no estado AUTORITATIVO,
 *     verifica a senha atual, checa unicidade de e-mail, aplica a mutação;
 *  4. sucesso → zera o contador.
 */
async function updateUserGuarded(
  id: string,
  input: { name: string; email: string; password: string | null; currentPassword?: string | null },
  opts: { requireCurrentPassword: boolean; extra?: Pick<Prisma.UserUpdateInput, "role" | "active"> },
) {
  const pre = await prisma.user.findUnique({ where: { id }, select: { email: true } });
  if (!pre) throw new BusinessError("Usuário não encontrado.");

  const reauth = opts.requireCurrentPassword && isSensitiveChange(pre.email, input);
  if (reauth && input.currentPassword) await checkCurrentPasswordAttempts(id);

  const result = await prisma.$transaction(async (tx) => {
    const locked = await lockUser(tx, id);
    if (!locked) throw new BusinessError("Usuário não encontrado.");

    if (opts.requireCurrentPassword && isSensitiveChange(locked.email, input)) {
      await assertCurrentPassword(locked, input.currentPassword);
    }

    if (locked.email !== input.email) {
      const dup = await tx.user.findUnique({
        where: { email: input.email },
        select: { id: true },
      });
      if (dup && dup.id !== id) {
        throw new BusinessError(`Já existe um usuário com o e-mail ${input.email}.`);
      }
    }

    const data: Prisma.UserUpdateInput = {
      name: input.name,
      email: input.email,
      ...opts.extra,
    };
    if (input.password) data.passwordHash = await bcrypt.hash(input.password, 10);

    return tx.user.update({ where: { id }, data, select: SAFE_SELECT });
  });

  if (reauth) await clearRateLimit(CURRENT_PASSWORD_SCOPE, id);
  return result;
}

/**
 * Edição administrativa. `selfReauth` é passado pela action quando o ator edita
 * a SI MESMO: aí e-mail/senha exigem a senha atual (SEC-01). Editar OUTRO
 * usuário é operação semântica distinta (reset administrativo) e não exige a
 * senha do alvo.
 */
export async function updateUser(
  id: string,
  input: UserUpdateData,
  opts?: { selfReauth: boolean },
) {
  return updateUserGuarded(id, input, {
    requireCurrentPassword: opts?.selfReauth === true,
    extra: { role: input.role, active: input.active },
  });
}

/**
 * Trava: o último ADMIN ativo não pode ser desativado nem virar OPERADOR
 * — sempre tem que sobrar pelo menos um ADMIN ativo no sistema.
 */
async function ensureNotLastActiveAdmin(
  id: string,
  current: { role: string; active: boolean },
) {
  if (current.role !== "ADMIN" || !current.active) return;
  const others = await prisma.user.count({
    where: { role: "ADMIN", active: true, NOT: { id } },
  });
  if (others === 0) {
    throw new BusinessError(
      "Este é o último administrador ativo. Promova outro usuário a ADMIN antes de alterar.",
    );
  }
}

export async function setUserActive(id: string, active: boolean) {
  const current = await prisma.user.findUnique({
    where: { id },
    select: { id: true, role: true, active: true },
  });
  if (!current) throw new BusinessError("Usuário não encontrado.");
  if (!active) await ensureNotLastActiveAdmin(id, current);
  return prisma.user.update({ where: { id }, data: { active }, select: SAFE_SELECT });
}

export async function deleteUser(id: string) {
  const current = await prisma.user.findUnique({
    where: { id },
    select: { id: true, role: true, active: true },
  });
  if (!current) throw new BusinessError("Usuário não encontrado.");
  await ensureNotLastActiveAdmin(id, current);
  // Hard delete: só seguro se não houver FKs apontando. Caso contrário,
  // a ação no UI deve oferecer "desativar" em vez de "excluir".
  try {
    await prisma.user.delete({ where: { id } });
  } catch (e) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2003"
    ) {
      throw new BusinessError(
        "Este usuário tem registros vinculados (vendas/movimentos). Inative-o em vez de excluir.",
      );
    }
    throw e;
  }
}

/**
 * Versão restrita pro próprio usuário editar a si mesmo (ex.: trocar senha).
 * NÃO mexe em role/active — esses só ADMIN via updateUser.
 * SEC-01: e-mail/senha só mudam com `currentPassword` válida (sempre — aqui o
 * `id` É o usuário autenticado por contrato do caller).
 */
export async function updateOwnProfile(
  id: string,
  input: Omit<OwnProfileData, "currentPassword"> & {
    currentPassword?: string | null;
  },
) {
  return updateUserGuarded(id, input, { requireCurrentPassword: true });
}
